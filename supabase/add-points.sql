-- ============================================================
-- 升級：集點獎勵＋折價券＋商品成分/過敏原
-- 已上線的資料庫執行這一份即可（可重複執行）。
-- 執行順序：先在 Supabase SQL Editor 跑這份，再上傳新版程式碼
-- （src + public）部署；或同一時間進行。
-- 集點規則：完成取貨每 1 份得 10 點，50 點兌換 NT$20 折價券。
-- ============================================================

-- 1) 商品成分/過敏原/份量/熱量欄位
alter table public.products add column if not exists ingredients text not null default '';
alter table public.products add column if not exists allergens text not null default '';
alter table public.products add column if not exists serving text not null default '';
alter table public.products add column if not exists calories int;

-- 示範商品補成分（只補還沒填的，不覆蓋店家已填內容）
update public.products p set
  ingredients = v.ingredients, allergens = v.allergens,
  serving = v.serving, calories = v.calories
from (values
  ('a0000000-0000-4000-8000-000000000001'::uuid, '麵粉、奶油、雞蛋、牛奶、糖、酵母', '麩質、蛋、奶', '2 個・約 120g', 380),
  ('a0000000-0000-4000-8000-000000000002'::uuid, '吐司、火腿、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 180g', 420),
  ('a0000000-0000-4000-8000-000000000003'::uuid, '酥皮、奶油、牛奶、雞蛋、糖、焦糖', '麩質、蛋、奶', '1 片・約 90g', 360),
  ('a0000000-0000-4000-8000-000000000004'::uuid, '咖啡豆、水、冰塊', '無常見過敏原', '大杯・約 480ml', 15),
  ('a0000000-0000-4000-8000-000000000005'::uuid, '貝果、燻雞、起司、生菜、美乃滋', '麩質、蛋、奶、大豆', '1 個・約 190g', 450),
  ('a0000000-0000-4000-8000-000000000006'::uuid, '麵粉、奶油、雞蛋、牛奶、糖', '麩質、蛋、奶', '1 個・約 100g', 340),
  ('a0000000-0000-4000-8000-000000000007'::uuid, '馬斯卡彭起司、手指餅乾、咖啡、可可粉、雞蛋、糖', '麩質、蛋、奶', '1 片・約 95g', 380),
  ('a0000000-0000-4000-8000-000000000008'::uuid, '咖啡豆、牛奶', '奶', '中杯・約 360ml', 150),
  ('a0000000-0000-4000-8000-000000000009'::uuid, '吐司、雞腿排、生菜、番茄、美乃滋', '麩質、蛋、大豆', '1 份・約 200g', 480),
  ('a0000000-0000-4000-8000-000000000010'::uuid, '吐司、生菜、番茄、小黃瓜、起司、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 170g', 380),
  ('a0000000-0000-4000-8000-000000000011'::uuid, '麵粉、奶油、雞蛋、牛奶、糖、肉桂', '麩質、蛋、奶', '1 個・約 110g', 390),
  ('a0000000-0000-4000-8000-000000000012'::uuid, '隨機組合：麵包＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 550),
  ('a0000000-0000-4000-8000-000000000013'::uuid, '隨機組合：三明治＋飲品，內容以取餐時為準', '可能含麩質、蛋、奶、大豆，過敏者請先詢問店員', '1 袋・約 2–3 項', 550),
  ('a0000000-0000-4000-8000-000000000014'::uuid, '隨機組合：糕點＋咖啡，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 520)
) as v(id, ingredients, allergens, serving, calories)
where p.id = v.id and coalesce(p.ingredients, '') = '';

-- 2) 集點餘額（獨立資料表，消費者只能讀自己的、不能自己改點數）
create table if not exists public.customer_points (
  customer_id uuid primary key references public.profiles(id) on delete cascade,
  balance int not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);

-- 3) 折價券
create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default '惜食折價券',
  amount int not null check (amount > 0),
  status text not null default 'available' check (status in ('available', 'used', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  used_at timestamptz,
  used_order_id uuid references public.orders(id) on delete set null
);

-- 4) 訂單折扣欄位（total = 折價後實付）
alter table public.orders add column if not exists discount_amount int not null default 0;
alter table public.orders add column if not exists coupon_id uuid references public.coupons(id) on delete set null;
alter table public.orders add column if not exists points_earned int not null default 0;

-- 5) RLS：點數與折價券只能讀自己的，寫入一律走下方 RPC
alter table public.customer_points enable row level security;
alter table public.coupons enable row level security;
drop policy if exists points_read on public.customer_points;
create policy points_read on public.customer_points for select using (customer_id = auth.uid());
drop policy if exists coupons_read on public.coupons;
create policy coupons_read on public.coupons for select using (customer_id = auth.uid());

-- 6) RPC：50 點兌換 NT$20 折價券（扣點與發券同一交易，不會重複兌換）
create or replace function public.redeem_coupon()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_balance int;
  v_coupon public.coupons;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'customer') then
    raise exception '請先以消費者帳號登入';
  end if;
  insert into public.customer_points (customer_id, balance) values (auth.uid(), 0)
  on conflict (customer_id) do nothing;
  select balance into v_balance from public.customer_points
   where customer_id = auth.uid() for update;
  if v_balance < 50 then
    raise exception '點數不足：目前 % 點，50 點才能換 NT$20 折價券', v_balance;
  end if;
  update public.customer_points
     set balance = balance - 50, updated_at = now()
   where customer_id = auth.uid();
  insert into public.coupons (customer_id, title, amount, status, expires_at)
  values (auth.uid(), '惜食折價券', 20, 'available', now() + interval '30 days')
  returning * into v_coupon;
  return jsonb_build_object('id', v_coupon.id, 'amount', v_coupon.amount,
                            'balance', v_balance - 50, 'expires_at', v_coupon.expires_at);
end $$;

-- 7) RPC：下單（可套用折價券；折價券鎖定檢查、防重複使用）
drop function if exists public.place_order(uuid, jsonb);
create or replace function public.place_order(p_store_id uuid, p_items jsonb, p_coupon_id uuid default null)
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

  insert into public.orders (order_no, customer_id, customer_name, store_id, status, total, pickup_code)
  values ('L-' || to_char(now(), 'YYMMDD') || '-' || lpad((floor(random()*9000)+1000)::text, 4, '0'),
          v_customer.id, v_customer.name, p_store_id, 'pending', 0,
          lpad((floor(random()*900000)+100000)::text, 6, '0'))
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
                            'discount_amount', v_discount);
end $$;

-- 8) RPC：取消訂單（庫存加回；用過的折價券退回）
create or replace function public.cancel_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_order public.orders; v_item record;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then raise exception '找不到訂單'; end if;
  if not (v_order.customer_id = auth.uid() or public.can_manage_store(v_order.store_id)) then
    raise exception '沒有權限取消這筆訂單';
  end if;
  if v_order.status in ('completed', 'cancelled') then raise exception '訂單已完成或已取消'; end if;

  for v_item in select * from public.order_items where order_id = p_order_id loop
    update public.products
       set stock = stock + v_item.qty, sold_count = greatest(0, sold_count - v_item.qty)
     where id = v_item.product_id;
    update public.daily_listings
       set sold_count = greatest(0, sold_count - v_item.qty)
     where store_id = v_order.store_id and listing_date = v_order.created_at::date;
  end loop;
  if v_order.coupon_id is not null then
    update public.coupons
       set status = 'available', used_at = null, used_order_id = null
     where id = v_order.coupon_id and used_order_id = p_order_id;
  end if;
  update public.orders set status = 'cancelled' where id = p_order_id;
end $$;

-- 9) RPC：取貨碼核銷（完成取貨發點：每 1 份 10 點，只發一次）
create or replace function public.verify_pickup(p_order_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_portions int;
  v_points int;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  if v_order.pickup_code <> p_code then raise exception '取貨碼不正確'; end if;
  if v_order.status = 'completed' then raise exception '訂單已完成'; end if;
  if v_order.status = 'cancelled' then raise exception '訂單已取消'; end if;

  select coalesce(sum(qty), 0) into v_portions
    from public.order_items where order_id = p_order_id;
  v_points := case when v_order.customer_id is null then 0 else v_portions * 10 end;

  -- 條件式更新搶完成狀態，兩邊同時核銷也只會發一次點
  update public.orders
     set status = 'completed', completed_at = now(), points_earned = v_points
   where id = p_order_id and status not in ('completed', 'cancelled');
  if not found then raise exception '訂單已完成'; end if;

  if v_points > 0 then
    insert into public.customer_points (customer_id, balance)
    values (v_order.customer_id, v_points)
    on conflict (customer_id) do update
      set balance = public.customer_points.balance + v_points, updated_at = now();
  end if;
end $$;

-- 10) Realtime（點數/折價券即時更新）
do $$ begin
  alter publication supabase_realtime add table public.coupons;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.customer_points;
exception when duplicate_object then null; end $$;

-- 示範商品保存時限：設為「下一個打烊時刻」（台北時間）。
-- 打烊前執行 = 今日打烊；打烊後執行 = 明日打烊，示範時不會一上線就全部過期不能買。
-- 只動固定 id 的示範商品，不影響店家自己上架的商品與過期檢查。
update public.products p
set expires_at = (
  case
    when (now() at time zone 'Asia/Taipei')::time < s.closing_time
      then ((now() at time zone 'Asia/Taipei')::date + s.closing_time)
    else ((now() at time zone 'Asia/Taipei')::date + 1 + s.closing_time)
  end
) at time zone 'Asia/Taipei'
from public.stores s
where s.id = p.store_id
  and p.id in (
    'a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002',
    'a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000004',
    'a0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000006',
    'a0000000-0000-4000-8000-000000000007','a0000000-0000-4000-8000-000000000008',
    'a0000000-0000-4000-8000-000000000009','a0000000-0000-4000-8000-000000000010',
    'a0000000-0000-4000-8000-000000000012','a0000000-0000-4000-8000-000000000013',
    'a0000000-0000-4000-8000-000000000014'
  );
