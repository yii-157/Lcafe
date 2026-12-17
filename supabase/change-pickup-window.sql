-- ⚠️ 歷史遷移檔：現行資料庫勿單獨執行，會覆蓋較新的函數/規則；請只跑 upgrade-all.sql。
-- ============================================================
-- 剩食時段改版＋沒賣出去向記錄（可重複執行；upgrade-all.sql 第 17 段已含本檔）
-- 1) 剩食時段：各店打烊前 5 小時到打烊前 1 小時
--    （21:00 打烊=16:00–20:00；17:30 打烊=12:30–16:30），
--    消費者自選取餐時間且不得超過保存期限；時段結束前端直接下架。
-- 2) products 新增報廢欄位：時段結束沒賣掉，店家直接報廢，
--    報表依此計算報廢份數、報廢率與真正浪費 kg/碳排。
-- ============================================================

alter table public.products add column if not exists disposal_status text;
alter table public.products add column if not exists disposal_qty int;
alter table public.products add column if not exists disposed_at timestamptz;
-- 舊版其他去向紀錄統一改為報廢，限制收緊為只接受 scrap
alter table public.products
  drop constraint if exists products_disposal_status_check;
update public.products
   set disposal_status = 'scrap'
 where disposal_status is not null and disposal_status <> 'scrap';
alter table public.products
  add constraint products_disposal_status_check
  check (disposal_status is null or disposal_status = 'scrap');

-- place_order 後端驗證同步新時段（其餘下單/折價券/保存期限邏輯不變）
drop function if exists public.place_order(uuid, jsonb);
drop function if exists public.place_order(uuid, jsonb, uuid);
drop function if exists public.place_order(uuid, jsonb, uuid, text);
drop function if exists public.place_order(uuid, jsonb, uuid, text, timestamptz);
create or replace function public.place_order(
  p_store_id uuid, p_items jsonb, p_coupon_id uuid default null,
  p_payment_method text default 'pay_at_store', p_pickup_at timestamptz default null,
  p_note text default '')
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
  v_pickup_local timestamp;
  v_effective_expiry timestamptz;
  v_earliest_expiry timestamptz;
begin
  select * into v_customer from public.profiles where id = auth.uid() and role = 'customer';
  if not found then raise exception '請先以消費者帳號登入再下單'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception '購物車是空的'; end if;
  if p_payment_method is null or p_payment_method not in ('line_pay', 'pxpay_plus', 'jkopay', 'pay_at_store') then
    p_payment_method := 'pay_at_store';
  end if;
  select closing_time into v_closing from public.stores where id = p_store_id;
  if not found then raise exception '找不到門市'; end if;

  -- 取餐時間驗證：打烊前 5 小時–打烊前 1 小時、每 30 分鐘、不能選已過的時間
  if p_pickup_at is null then raise exception '請選擇取餐時間'; end if;
  v_pickup_local := p_pickup_at at time zone 'Asia/Taipei';
  if extract(minute from v_pickup_local) not in (0, 30)
     or extract(second from v_pickup_local) <> 0 then
    raise exception '取餐時間請以每 30 分鐘為單位選擇';
  end if;
  if v_pickup_local::time < (v_closing - interval '5 hours')
     or v_pickup_local::time > (v_closing - interval '1 hour') then
    raise exception '剩食取餐時間為打烊前 5 小時到打烊前 1 小時，請重新選擇';
  end if;
  if p_pickup_at < now() - interval '1 minute' then
    raise exception '選的取餐時間已經過了，請重新選擇';
  end if;
  if v_pickup_local::date <> (now() at time zone 'Asia/Taipei')::date then
    raise exception '惜食只賣當天，取餐時間只能選今日，不能預約明日';
  end if;
  if length(coalesce(p_note, '')) > 100 then
    raise exception '備註請在 100 字以內';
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

  insert into public.orders (
    order_no, customer_id, customer_name, store_id, status, total, pickup_code,
    payment_method, payment_status, pickup_at, pickup_start_at, pickup_end_at, note)
  values ('L-' || to_char(now(), 'YYMMDD') || '-' || lpad((floor(random()*9000)+1000)::text, 4, '0'),
          v_customer.id, v_customer.name, p_store_id, 'pending', 0,
          lpad((floor(random()*900000)+100000)::text, 6, '0'),
          p_payment_method,
          case when p_payment_method = 'pay_at_store' then 'pay_at_store' else 'demo_paid' end,
          p_pickup_at, p_pickup_at, p_pickup_at, coalesce(trim(p_note), ''))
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

    -- 保存期限驗證：取餐時間不得晚於任一商品保存期限（null 視為今日打烊）
    v_effective_expiry := coalesce(v_product.expires_at,
      (((now() at time zone 'Asia/Taipei')::date + v_closing) at time zone 'Asia/Taipei'));
    if (v_effective_expiry at time zone 'Asia/Taipei')::date
       <> (now() at time zone 'Asia/Taipei')::date then
      raise exception '「%」不是今日惜食，不能預約明日', v_product.name;
    end if;
    if p_pickup_at > v_effective_expiry then
      raise exception '取餐時間超過「%」的保存期限（%），請選較早的取餐時間',
        v_product.name,
        to_char(v_effective_expiry at time zone 'Asia/Taipei', 'HH24:MI');
    end if;
    v_earliest_expiry := least(coalesce(v_earliest_expiry, v_effective_expiry), v_effective_expiry);

    insert into public.order_items (
      order_id, product_id, name_snapshot, category_snapshot, price, qty,
      expires_at_snapshot, pickup_start_at, pickup_end_at)
    values (v_order.id, v_product.id, v_product.name, v_product.category, v_product.rescue_price, v_qty,
            v_product.expires_at, p_pickup_at, p_pickup_at);
    v_total := v_total + v_product.rescue_price * v_qty;

    insert into public.daily_listings (store_id, listing_date, listed_count, sold_count)
    values (p_store_id, current_date, 0, v_qty)
    on conflict (store_id, listing_date)
    do update set sold_count = public.daily_listings.sold_count + v_qty;
  end loop;

  -- 取餐日與保存期限都必須是今日（惜食只賣當天，不能預約明日）
  if (v_earliest_expiry at time zone 'Asia/Taipei')::date <> v_pickup_local::date then
    raise exception '惜食只賣當天，取餐日期只能選今日';
  end if;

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
                            'payment_status', v_order.payment_status,
                            'pickup_at', v_order.pickup_at, 'note', v_order.note,
                            'pickup_start_at', v_order.pickup_start_at,
                            'pickup_end_at', v_order.pickup_end_at);
end $$;
