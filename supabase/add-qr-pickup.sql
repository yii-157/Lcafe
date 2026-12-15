-- ============================================================
-- 升級：純 QR 取貨＋依保存期限分段取餐（已被 add-pickup-time.sql 取代，請改跑 upgrade-all.sql 或 add-pickup-time.sql）
-- 已上線資料庫執行這一份即可（可重複執行）；upgrade-all.sql 尾端已含本段。
-- 執行順序：add-blindbag → add-points → add-payment → add-rewards → add-qr-pickup（本檔最後）。
-- 規則：取餐窗結束 = 保存期限與保存期限當日打烊取較早者；開始 = 結束前 1 小時。
-- 前端結帳依取餐窗拆成多筆訂單，每筆各自 QR；pickup_code 只編進 QR，不顯示數字。
-- ============================================================

-- 1) 訂單與明細保存取餐窗快照（商品保存期限之後被改，已下訂單時段不跟著變）
alter table public.orders add column if not exists pickup_start_at timestamptz;
alter table public.orders add column if not exists pickup_end_at timestamptz;
alter table public.order_items add column if not exists expires_at_snapshot timestamptz;
alter table public.order_items add column if not exists pickup_start_at timestamptz;
alter table public.order_items add column if not exists pickup_end_at timestamptz;

-- 2) 舊訂單回填：以明細商品保存期限（沒有就用訂單當日打烊）推算，只補空值
update public.orders o
   set pickup_end_at = sub.pickup_end,
       pickup_start_at = sub.pickup_end - interval '1 hour'
  from (
    select o2.id,
           min(least(
             coalesce(p.expires_at,
               (((o2.created_at at time zone 'Asia/Taipei')::date + s.closing_time)
                 at time zone 'Asia/Taipei')),
             (((coalesce(p.expires_at, o2.created_at) at time zone 'Asia/Taipei')::date + s.closing_time)
               at time zone 'Asia/Taipei'))) as pickup_end
      from public.orders o2
      join public.stores s on s.id = o2.store_id
      left join public.order_items i on i.order_id = o2.id
      left join public.products p on p.id = i.product_id
     group by o2.id
  ) sub
 where sub.id = o.id
   and (o.pickup_start_at is null or o.pickup_end_at is null);

-- 3) 下單 RPC 最終版：寫入取餐窗快照（其餘庫存/折價券/付款邏輯不變）
drop function if exists public.place_order(uuid, jsonb);
drop function if exists public.place_order(uuid, jsonb, uuid);
create or replace function public.place_order(p_store_id uuid, p_items jsonb, p_coupon_id uuid default null, p_payment_method text default 'pay_at_store')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_customer public.profiles;
  v_order public.orders;
  v_item jsonb;
  v_product public.products;
  v_coupon public.coupons;
  v_total int := 0;
  v_discount int := 0;
  v_qty int;
  v_closing time;
  v_product_end timestamptz;
  v_pickup_end timestamptz;
  v_pickup_start timestamptz;
begin
  select * into v_customer from public.profiles where id = auth.uid() and role = 'customer';
  if not found then raise exception '請先以消費者帳號登入再下單'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception '購物車是空的'; end if;
  if p_payment_method is null or p_payment_method not in ('line_pay', 'pxpay_plus', 'jkopay', 'pay_at_store') then
    p_payment_method := 'pay_at_store';
  end if;
  select closing_time into v_closing from public.stores where id = p_store_id;
  if not found then raise exception '找不到門市'; end if;

  if p_coupon_id is not null then
    select * into v_coupon from public.coupons where id = p_coupon_id for update;
    if not found or v_coupon.customer_id <> v_customer.id then
      raise exception '找不到這張折價券';
    end if;
    if v_coupon.status <> 'available' then raise exception '這張折價券已使用或已過期'; end if;
    if v_coupon.expires_at is not null and v_coupon.expires_at <= now() then
      raise exception '這張折價券已過期';
    end if;
  end if;

  insert into public.orders (order_no, customer_id, customer_name, store_id, status, total, pickup_code, payment_method, payment_status)
  values ('L-' || to_char(now(), 'YYMMDD') || '-' || lpad((floor(random()*9000)+1000)::text, 4, '0'),
          v_customer.id, v_customer.name, p_store_id, 'pending', 0,
          lpad((floor(random()*900000)+100000)::text, 6, '0'),
          p_payment_method,
          case when p_payment_method = 'pay_at_store' then 'pay_at_store' else 'demo_paid' end)
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'qty')::int;
    if v_qty is null or v_qty <= 0 then raise exception '數量不正確'; end if;
    update public.products
       set stock = stock - v_qty, sold_count = sold_count + v_qty
     where id = (v_item->>'product_id')::uuid
       and store_id = p_store_id and is_on_shelf and stock >= v_qty
       and (expires_at is null or expires_at > now())
    returning * into v_product;
    if not found then raise exception '商品庫存不足或已下架，請重新整理後再試'; end if;

    -- 取餐窗結束 = 保存期限與保存期限當日打烊取較早者；開始 = 結束前 1 小時。
    -- null 保存期限視為今日打烊。整批以最早到期商品為準，確保在保存期限內取完。
    v_product_end := least(
      coalesce(v_product.expires_at,
        (((now() at time zone 'Asia/Taipei')::date + v_closing) at time zone 'Asia/Taipei')),
      (((coalesce(v_product.expires_at, now()) at time zone 'Asia/Taipei')::date + v_closing)
        at time zone 'Asia/Taipei'));
    v_pickup_end := least(coalesce(v_pickup_end, v_product_end), v_product_end);
    insert into public.order_items (
      order_id, product_id, name_snapshot, category_snapshot, price, qty,
      expires_at_snapshot, pickup_start_at, pickup_end_at)
    values (v_order.id, v_product.id, v_product.name, v_product.category, v_product.rescue_price, v_qty,
            v_product.expires_at, v_product_end - interval '1 hour', v_product_end);
    v_total := v_total + v_product.rescue_price * v_qty;

    insert into public.daily_listings (store_id, listing_date, listed_count, sold_count)
    values (p_store_id, current_date, 0, v_qty)
    on conflict (store_id, listing_date)
    do update set sold_count = public.daily_listings.sold_count + v_qty;
  end loop;

  if p_coupon_id is not null then
    v_discount := least(v_coupon.amount, v_total);
    update public.coupons
       set status = 'used', used_at = now(), used_order_id = v_order.id
     where id = v_coupon.id and status = 'available';
    if not found then raise exception '這張折價券已使用或已過期'; end if;
  end if;

  v_pickup_start := v_pickup_end - interval '1 hour';
  update public.orders
     set total = v_total - v_discount, discount_amount = v_discount, coupon_id = p_coupon_id,
         pickup_start_at = v_pickup_start, pickup_end_at = v_pickup_end
   where id = v_order.id returning * into v_order;
  return jsonb_build_object('id', v_order.id, 'order_no', v_order.order_no,
                            'pickup_code', v_order.pickup_code, 'total', v_order.total,
                            'discount_amount', v_discount, 'payment_method', v_order.payment_method,
                            'payment_status', v_order.payment_status,
                            'pickup_start_at', v_order.pickup_start_at,
                            'pickup_end_at', v_order.pickup_end_at);
end $$;

-- 4) 示範分段效果：三明治保存到下一個 16:00、麵包保存到下一個打烊。
-- 只動固定 id 示範商品；若現在已過 16:00，三明治改明日 16:00，避免一上線就過期。
update public.products p
   set expires_at = case
     when p.category = '輕食三明治' then
       case
         when (now() at time zone 'Asia/Taipei')::time < time '16:00'
           then (((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei')
         else (((now() at time zone 'Asia/Taipei')::date + 1 + time '16:00') at time zone 'Asia/Taipei')
       end
     else
       case
         when (now() at time zone 'Asia/Taipei')::time < s.closing_time
           then (((now() at time zone 'Asia/Taipei')::date + s.closing_time) at time zone 'Asia/Taipei')
         else (((now() at time zone 'Asia/Taipei')::date + 1 + s.closing_time) at time zone 'Asia/Taipei')
       end
   end
  from public.stores s
 where s.id = p.store_id
   and p.id in (
     'a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002',
     'a0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000006',
     'a0000000-0000-4000-8000-000000000009','a0000000-0000-4000-8000-000000000010',
     'a0000000-0000-4000-8000-000000000011'
   );
