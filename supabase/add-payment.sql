-- ⚠️ 歷史遷移檔：現行資料庫勿單獨執行，會覆蓋較新的函數/規則；請只跑 upgrade-all.sql。
-- L咖啡廳惜食平台：付款方式（行動支付示範 / 現場支付）
-- 執行順序：add-blindbag.sql → add-points.sql → 本檔（可重複執行）。
-- 注意：行動支付僅為課堂示範標示，未串接真實金流，不會扣款。

-- 1) orders 新增付款欄位（舊訂單預設現場支付）
alter table public.orders add column if not exists payment_method text not null default 'pay_at_store';
alter table public.orders add column if not exists payment_status text not null default 'pay_at_store';

-- 2) RPC：下單（折價券 + 付款方式）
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
begin
  select * into v_customer from public.profiles where id = auth.uid() and role = 'customer';
  if not found then raise exception '請先以消費者帳號登入再下單'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception '購物車是空的'; end if;
  if p_payment_method is null or p_payment_method not in ('line_pay', 'pxpay_plus', 'jkopay', 'pay_at_store') then
    p_payment_method := 'pay_at_store';
  end if;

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

    insert into public.order_items (order_id, product_id, name_snapshot, category_snapshot, price, qty)
    values (v_order.id, v_product.id, v_product.name, v_product.category, v_product.rescue_price, v_qty);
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

  update public.orders
     set total = v_total - v_discount, discount_amount = v_discount, coupon_id = p_coupon_id
   where id = v_order.id returning * into v_order;
  return jsonb_build_object('id', v_order.id, 'order_no', v_order.order_no,
                            'pickup_code', v_order.pickup_code, 'total', v_order.total,
                            'discount_amount', v_discount, 'payment_method', v_order.payment_method,
                            'payment_status', v_order.payment_status);
end $$;
