-- ============================================================
-- 第 23 段：同時下單搶最後一份（原子鎖列＋明確售罄提示）
-- 可重複執行。既有資料庫請跑完整 upgrade-all.sql，或只跑本檔。
-- ============================================================

-- ---------- RPC：下單（原子扣庫存＋折價券＋自選取餐時間驗證） ----------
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
  v_request record;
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
  if p_pickup_at < now() then
    raise exception '選的取餐時間已經過了，請重新選擇';
  end if;
  if v_pickup_local::date <> (now() at time zone 'Asia/Taipei')::date then
    raise exception '惜食只賣當天，取餐時間只能選今日，不能預約明日';
  end if;
  if (now() at time zone 'Asia/Taipei')::time < (v_closing - interval '5 hours') then
    raise exception '剩食時段還沒開始，現在不能下單';
  end if;
  if length(coalesce(p_note, '')) > 100 then
    raise exception '備註請在 100 字以內';
  end if;

  -- 同時下單搶最後一份：先把同商品數量合併，依 product_id 固定順序鎖列，
  -- 再檢查庫存。較晚的交易會等先到者提交，醒來後看到最新庫存；
  -- 任一項不足就整筆 rollback，不成立訂單、不扣庫存、不使用折價券。
  for v_request in
    select (item->>'product_id')::uuid as product_id,
           sum((item->>'qty')::int) as qty
      from jsonb_array_elements(p_items) as item
     group by (item->>'product_id')::uuid
     order by (item->>'product_id')::uuid
  loop
    if v_request.qty is null or v_request.qty <= 0 then
      raise exception '數量不正確';
    end if;
    select * into v_product
      from public.products
     where id = v_request.product_id
     for update;
    if not found or v_product.store_id <> p_store_id then
      raise exception 'STOCK_CONFLICT:%',
        jsonb_build_object(
          'kind', 'unavailable', 'product_id', v_request.product_id,
          'name', coalesce(v_product.name, '商品'), 'remaining', 0,
          'requested', v_request.qty)::text;
    end if;
    if v_product.stock <= 0 then
      raise exception 'STOCK_CONFLICT:%',
        jsonb_build_object(
          'kind', 'sold_out', 'product_id', v_product.id,
          'name', v_product.name, 'remaining', 0,
          'requested', v_request.qty)::text;
    end if;
    if v_product.stock < v_request.qty then
      raise exception 'STOCK_CONFLICT:%',
        jsonb_build_object(
          'kind', 'not_enough', 'product_id', v_product.id,
          'name', v_product.name, 'remaining', v_product.stock,
          'requested', v_request.qty)::text;
    end if;
    if not v_product.is_on_shelf
       or v_product.category not in ('麵包糕點', '輕食三明治', '甜點蛋糕', '盲包')
       or v_product.disposal_status is not null
       or v_product.expires_at is null or v_product.expires_at <= now() then
      raise exception 'STOCK_CONFLICT:%',
        jsonb_build_object(
          'kind', 'unavailable', 'product_id', v_product.id,
          'name', v_product.name, 'remaining', v_product.stock,
          'requested', v_request.qty)::text;
    end if;
  end loop;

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
  values ('L-' || to_char(now() at time zone 'Asia/Taipei', 'YYMMDD') || '-' || lpad((floor(random()*9000)+1000)::text, 4, '0'),
          v_customer.id, v_customer.name, p_store_id, 'pending', 0,
          lpad((floor(random()*900000)+100000)::text, 6, '0'),
          p_payment_method,
          case when p_payment_method = 'pay_at_store' then 'pay_at_store' else 'demo_paid' end,
          p_pickup_at, p_pickup_at, p_pickup_at, coalesce(trim(p_note), ''))
  returning * into v_order;

  for v_request in
    select (item->>'product_id')::uuid as product_id,
           sum((item->>'qty')::int) as qty
      from jsonb_array_elements(p_items) as item
     group by (item->>'product_id')::uuid
     order by (item->>'product_id')::uuid
  loop
    v_qty := v_request.qty;
    -- 已鎖列仍保留條件式扣庫存，作為最後一道原子檢查。
    update public.products
       set stock = stock - v_qty, sold_count = sold_count + v_qty
     where id = v_request.product_id
       and store_id = p_store_id and is_on_shelf and stock >= v_qty
       and expires_at is not null and expires_at > now()
    returning * into v_product;
    if not found then
      select * into v_product from public.products where id = v_request.product_id;
      raise exception 'STOCK_CONFLICT:%',
        jsonb_build_object(
          'kind', case when coalesce(v_product.stock, 0) <= 0
                       then 'sold_out' else 'not_enough' end,
          'product_id', v_request.product_id,
          'name', coalesce(v_product.name, '商品'),
          'remaining', greatest(coalesce(v_product.stock, 0), 0),
          'requested', v_qty)::text;
    end if;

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
    values (p_store_id, (now() at time zone 'Asia/Taipei')::date, 0, v_qty)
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

grant execute on function public.place_order(uuid, jsonb, uuid, text, timestamptz, text) to authenticated;
