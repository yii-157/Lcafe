-- ============================================================
-- L咖啡廳惜食平台 資料庫結構
-- 使用方式：Supabase 專案 > SQL Editor，整份貼上執行（先跑這份，再跑 seed.sql）
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- 資料表 ----------
create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text not null default '',
  city text not null default '',  -- 縣市（全台門市搜尋篩選）
  closing_time time not null default '22:00',  -- 剩食取餐打烊前 5 小時到打烊前 1 小時自選
  latitude double precision,  -- 門市精確座標（附近排序；無資料時前端以行政區中心近似）
  longitude double precision
);
alter table public.stores add column if not exists city text not null default '';
alter table public.stores add column if not exists latitude double precision;
alter table public.stores add column if not exists longitude double precision;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('customer', 'merchant')),
  name text not null,
  phone text not null,
  store_id uuid references public.stores(id)  -- 店家所屬門市；null = 平台示範店家（可看全部門市）
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  category text not null,
  description text not null default '',
  original_price int not null check (original_price >= 0),
  rescue_price int not null check (rescue_price >= 0),
  stock int not null default 0 check (stock >= 0),
  sold_count int not null default 0,
  is_on_shelf boolean not null default true,
  expires_at timestamptz,  -- 保存時限；null = 上架當日打烊前（隔天不自動上架）
  ingredients text not null default '',  -- 成分（消費者詳情頁）
  allergens text not null default '',    -- 過敏原
  serving text not null default '',      -- 份量
  calories int,                          -- 熱量 kcal（估算）
  disposal_status text check (disposal_status is null or disposal_status in ('discard','staff','welfare')), -- 丟掉/員工/社福，三種都計成本
  disposal_qty int,                      -- 報廢記錄份數（單位：份）
  disposed_at timestamptz,               -- 報廢記錄時間
  disposal_reason text,                  -- 報廢原因
  disposal_cost int,                     -- 報廢成本快照（原價×份數）
  created_at timestamptz not null default now()
);
-- 已有資料庫補欄位（重跑 schema 也安全）
alter table public.products add column if not exists expires_at timestamptz;
alter table public.products add column if not exists ingredients text not null default '';
alter table public.products add column if not exists allergens text not null default '';
alter table public.products add column if not exists serving text not null default '';
alter table public.products add column if not exists calories int;
alter table public.products add column if not exists disposal_status text;
alter table public.products add column if not exists disposal_qty int;
alter table public.products add column if not exists disposed_at timestamptz;
alter table public.products add column if not exists disposal_reason text;
alter table public.products add column if not exists disposal_cost int;
-- 飲品現做、不列入剩食；既有飲品商品先移除，歷史訂單快照保留。
delete from public.products where category = '咖啡飲品';
alter table public.products drop constraint if exists products_category_check;
alter table public.products add constraint products_category_check
  check (category in ('麵包糕點', '輕食三明治', '甜點蛋糕', '盲包'));
alter table public.products drop constraint if exists products_disposal_status_check;
update public.products set disposal_status = 'discard' where disposal_status = 'scrap';
alter table public.products add constraint products_disposal_status_check
  check (disposal_status is null or disposal_status in ('discard', 'staff', 'welfare'));

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_no text not null unique,
  customer_id uuid references public.profiles(id),  -- 示範歷史訂單為 null
  customer_name text not null default '',
  store_id uuid not null references public.stores(id),
  status text not null default 'pending'
    check (status in ('pending','ready','completed','cancelled')), -- 無「準備中」：剩食不用現做，確認後直接可取貨
  total int not null default 0,  -- 折價後實付
  discount_amount int not null default 0,
  coupon_id uuid,  -- FK 在 coupons 建表後補（見下方）
  points_earned int not null default 0,
  payment_method text not null default 'pay_at_store',  -- line_pay/pxpay_plus/jkopay/pay_at_store（行動支付為示範）
  payment_status text not null default 'pay_at_store',  -- demo_paid/pay_at_store
  pickup_code text not null,  -- 只編進 QR 驗證內容，不顯示數字
  pickup_at timestamptz,        -- 客人選定的取餐時間（打烊前 5 小時–打烊前 1 小時，不晚於保存期限）
  pickup_start_at timestamptz,  -- 相容欄位（新版與 pickup_at 相同）
  pickup_end_at timestamptz,
  note text not null default '',  -- 客人備註（給門市的話）
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  cancelled_by text check (cancelled_by is null or cancelled_by in ('customer','merchant')),
  cancelled_at timestamptz,
  cancellation_reason text,  -- 店家取消原因（必填並通知消費者）
  refund_status text check (refund_status is null or refund_status in ('refund_to_original','no_refund_needed'))
);
-- 已有資料庫補取消者欄位（商家取消才通知消費者；舊訂單不推測）
alter table public.orders add column if not exists cancelled_by text;
alter table public.orders add column if not exists cancelled_at timestamptz;
alter table public.orders add column if not exists cancellation_reason text;
alter table public.orders add column if not exists refund_status text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'orders_cancelled_by_check'
       and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_cancelled_by_check
      check (cancelled_by is null or cancelled_by in ('customer', 'merchant'));
  end if;
end $$;

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  name_snapshot text not null,
  category_snapshot text not null,
  price int not null,
  qty int not null check (qty > 0),
  expires_at_snapshot timestamptz,  -- 下單當下保存期限快照
  pickup_start_at timestamptz,
  pickup_end_at timestamptz
);

create table if not exists public.daily_listings (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  listing_date date not null,
  listed_count int not null default 0,
  sold_count int not null default 0,
  is_demo boolean not null default false,  -- 示範趨勢列標記（只種 10 家台中示範門市）
  unique (store_id, listing_date)
);

-- 集點（消費者只能讀自己的，寫入走 RPC；完成取貨每 1 份 10 點）
-- balance=可用點數（換券扣），lifetime_points=累計獲得（算等級，換券不扣）
create table if not exists public.customer_points (
  customer_id uuid primary key references public.profiles(id) on delete cascade,
  balance int not null default 0 check (balance >= 0),
  lifetime_points int not null default 0 check (lifetime_points >= 0),
  updated_at timestamptz not null default now()
);
alter table public.customer_points
  add column if not exists lifetime_points int not null default 0 check (lifetime_points >= 0);

-- 本週任務領取紀錄（防重複領取；week_key = 台北週一日期）
create table if not exists public.task_claims (
  customer_id uuid not null references public.profiles(id) on delete cascade,
  task_key text not null,
  week_key date not null,
  points int not null check (points > 0),
  claimed_at timestamptz not null default now(),
  primary key (customer_id, task_key, week_key)
);

-- 折價券（兌換階梯 50 點換 NT$20、100 點換 NT$45、200 點換 NT$100，效期 30 天）
create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default '惜食折價券',
  amount int not null check (amount > 0),
  status text not null default 'available' check (status in ('available', 'used', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  used_at timestamptz,
  used_order_id uuid references public.orders(id) on delete set null,
  source_key text  -- 自動發券來源（如 monthly-10:2026-12），同人同來源只發一張
);
alter table public.coupons add column if not exists source_key text;
create unique index if not exists coupons_customer_source_unique
  on public.coupons (customer_id, source_key)
  where source_key is not null;
-- 點數交易流水：每筆入帳/扣點記錄交易完成當下餘額，通知可逐筆核對
create table if not exists public.points_transactions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete cascade,
  delta int not null check (delta <> 0),
  balance_after int not null check (balance_after >= 0),
  source_type text not null check (source_type in ('order', 'coupon', 'task', 'opening', 'adjustment')),
  source_id text,
  created_at timestamptz not null default now()
);
create unique index if not exists points_transactions_source_unique
  on public.points_transactions (customer_id, source_type, source_id)
  where source_id is not null;
create index if not exists points_transactions_customer_created_idx
  on public.points_transactions (customer_id, created_at desc);

alter table public.orders add column if not exists discount_amount int not null default 0;
alter table public.orders add column if not exists points_earned int not null default 0;
alter table public.orders add column if not exists coupon_id uuid;
alter table public.orders add column if not exists payment_method text not null default 'pay_at_store';
alter table public.orders add column if not exists payment_status text not null default 'pay_at_store';
alter table public.orders add column if not exists pickup_at timestamptz;
alter table public.orders add column if not exists note text not null default '';
alter table public.orders add column if not exists pickup_start_at timestamptz;
alter table public.orders add column if not exists pickup_end_at timestamptz;
alter table public.order_items add column if not exists expires_at_snapshot timestamptz;
alter table public.order_items add column if not exists pickup_start_at timestamptz;
alter table public.order_items add column if not exists pickup_end_at timestamptz;
do $$ begin
  alter table public.orders add constraint orders_coupon_fk
    foreign key (coupon_id) references public.coupons(id) on delete set null;
exception when duplicate_object then null; end $$;

-- ---------- 輔助函式（RLS 用） ----------
create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.profiles where id = auth.uid() $$;

create or replace function public.my_store() returns uuid
language sql stable security definer set search_path = public as
$$ select store_id from public.profiles where id = auth.uid() $$;

-- 店家可管理某門市：所屬門市相同，或示範店家（store_id 為 null）
create or replace function public.can_manage_store(s uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select public.my_role() = 'merchant' and (public.my_store() is null or public.my_store() = s) $$;

-- ---------- RLS ----------
alter table public.stores enable row level security;
alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.daily_listings enable row level security;
alter table public.customer_points enable row level security;
alter table public.coupons enable row level security;
alter table public.task_claims enable row level security;
alter table public.points_transactions enable row level security;

drop policy if exists stores_read on public.stores;
create policy stores_read on public.stores for select using (true);

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select
  using (id = auth.uid() or public.my_role() = 'merchant');
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert
  with check (id = auth.uid() and role = 'customer');  -- 店家帳號不可自行註冊
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid() and role = public.my_role()
              and store_id is not distinct from public.my_store());

drop policy if exists products_read on public.products;
create policy products_read on public.products for select
  using (is_on_shelf or public.can_manage_store(store_id));
drop policy if exists products_write on public.products;
create policy products_write on public.products for all
  using (public.can_manage_store(store_id))
  with check (public.can_manage_store(store_id));

drop policy if exists orders_read on public.orders;
create policy orders_read on public.orders for select
  using (customer_id = auth.uid() or public.can_manage_store(store_id));
-- 訂單建立/取消/核銷一律走下方 RPC，不開放直接 insert/update

drop policy if exists order_items_read on public.order_items;
create policy order_items_read on public.order_items for select
  using (exists (select 1 from public.orders o where o.id = order_id
                 and (o.customer_id = auth.uid() or public.can_manage_store(o.store_id))));

drop policy if exists daily_read on public.daily_listings;
create policy daily_read on public.daily_listings for select using (true);
drop policy if exists points_read on public.customer_points;
create policy points_read on public.customer_points for select using (customer_id = auth.uid());
drop policy if exists coupons_read on public.coupons;
create policy coupons_read on public.coupons for select using (customer_id = auth.uid());
drop policy if exists task_claims_read on public.task_claims;
create policy task_claims_read on public.task_claims for select using (customer_id = auth.uid());
drop policy if exists points_transactions_read on public.points_transactions;
create policy points_transactions_read on public.points_transactions
  for select using (customer_id = auth.uid());

drop policy if exists daily_write on public.daily_listings;
create policy daily_write on public.daily_listings for all
  using (public.can_manage_store(store_id))
  with check (public.can_manage_store(store_id));


-- 趨勢查詢 RPC：回傳單一 jsonb 陣列，不受 PostgREST 1000 列上限截斷
create or replace function public.daily_listings_recent(p_days int default 40)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', d.id,
             'store_id', d.store_id,
             'listing_date', d.listing_date,
             'listed_count', d.listed_count,
             'sold_count', d.sold_count)
           order by d.listing_date, d.store_id), '[]'::jsonb)
    from public.daily_listings d
   where d.listing_date >= (now() at time zone 'Asia/Taipei')::date
                             - (least(greatest(coalesce(p_days, 40), 1), 62) - 1);
$$;
grant execute on function public.daily_listings_recent(int) to anon, authenticated;

-- ---------- RPC：兌換階梯（50 點換 NT$20、100 點換 NT$45、200 點換 NT$100） ----------
drop function if exists public.redeem_coupon();
create or replace function public.redeem_coupon(p_points int default 50, p_amount int default 20)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_balance int;
  v_coupon public.coupons;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'customer') then
    raise exception '請先以消費者帳號登入';
  end if;
  if (p_points, p_amount) not in ((50, 20), (100, 45), (200, 100)) then
    raise exception '兌換方案不正確（50 點換 NT$20、100 點換 NT$45、200 點換 NT$100）';
  end if;
  insert into public.customer_points (customer_id, balance, lifetime_points)
  values (auth.uid(), 0, 0)
  on conflict (customer_id) do nothing;
  select balance into v_balance from public.customer_points
   where customer_id = auth.uid() for update;
  if v_balance < p_points then
    raise exception '點數不足：目前 % 點，% 點才能換 NT$% 折價券', v_balance, p_points, p_amount;
  end if;
  -- 只扣可用點數，累計獲得點數（等級）不動
  update public.customer_points
     set balance = balance - p_points, updated_at = now()
   where customer_id = auth.uid();
  insert into public.coupons (customer_id, title, amount, status, expires_at)
  values (auth.uid(), '惜食折價券', p_amount, 'available', now() + interval '30 days')
  returning * into v_coupon;
  insert into public.points_transactions
    (customer_id, delta, balance_after, source_type, source_id, created_at)
  values
    (auth.uid(), -p_points, v_balance - p_points, 'coupon', v_coupon.id::text, v_coupon.created_at)
  on conflict (customer_id, source_type, source_id) where source_id is not null
  do nothing;
  return jsonb_build_object('id', v_coupon.id, 'amount', v_coupon.amount,
                            'balance', v_balance - p_points, 'expires_at', v_coupon.expires_at);
end $$;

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

-- ---------- RPC：取消訂單（庫存加回；折價券退回；店家填原因；線上付款退款原路退回） ----------
drop function if exists public.cancel_order(uuid);
create or replace function public.cancel_order(p_order_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_item record;
  v_actor_role text;
  v_is_merchant boolean;
  v_is_customer boolean;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;

  select role into v_actor_role from public.profiles where id = auth.uid();
  v_is_merchant := v_actor_role = 'merchant' and public.can_manage_store(v_order.store_id);
  v_is_customer := v_order.customer_id = auth.uid();
  if not (v_is_merchant or v_is_customer) then
    raise exception '沒有權限取消這筆訂單';
  end if;
  if v_is_merchant and v_reason is null then
    raise exception '店家取消必須填寫取消原因';
  end if;
  if v_order.status in ('completed', 'cancelled') then
    raise exception '訂單已完成或已取消';
  end if;

  for v_item in select * from public.order_items where order_id = p_order_id loop
    update public.products
       set stock = case when disposal_status is null and expires_at > now()
                        then stock + v_item.qty else stock end,
           sold_count = greatest(0, sold_count - v_item.qty)
     where id = v_item.product_id;
    update public.daily_listings
       set sold_count = greatest(0, sold_count - v_item.qty)
     where store_id = v_order.store_id and listing_date = (v_order.created_at at time zone 'Asia/Taipei')::date;
  end loop;

  -- 折價券退回帳戶；兌換券所用的點數不另外退回，避免同一張券重複得利。
  if v_order.coupon_id is not null then
    update public.coupons
       set status = case when expires_at is not null and expires_at <= now()
                         then 'expired' else 'available' end,
           used_at = null, used_order_id = null
     where id = v_order.coupon_id and used_order_id = p_order_id;
  end if;

  update public.orders
     set status = 'cancelled',
         cancelled_by = case when v_is_merchant then 'merchant' else 'customer' end,
         cancelled_at = now(),
         cancellation_reason = case when v_is_merchant then v_reason else null end,
         refund_status = case
           when payment_method in ('line_pay', 'pxpay_plus', 'jkopay')
             then 'refund_to_original'
           else 'no_refund_needed'
         end
   where id = p_order_id;
end $$;
grant execute on function public.cancel_order(uuid, text) to authenticated;

-- ---------- RPC：店家確認訂單（確認後直接可取貨，無準備中） ----------
create or replace function public.update_order_status(p_order_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare v_order public.orders; v_status text;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  v_status := case when p_status = 'preparing' then 'ready' else p_status end;
  if v_status <> 'ready' then raise exception '狀態不正確（確認訂單後直接可取貨，完成取貨請掃 QR）'; end if;
  if v_order.status in ('completed', 'cancelled') then raise exception '訂單已完成或已取消'; end if;
  update public.orders set status = 'ready'
   where id = p_order_id and status in ('pending', 'ready');
  if not found then raise exception '訂單已完成或已取消'; end if;
end $$;

-- ---------- 月曆獎勵：本月完成取貨滿 10 份自動送 NT$30 券（每月一次） ----------
create or replace function public.award_monthly_coupon(
  p_customer_id uuid,
  p_completed_at timestamptz default now()
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', p_completed_at at time zone 'Asia/Taipei')::date;
  v_portions int;
  v_inserted int;
begin
  if p_customer_id is null then return false; end if;

  select coalesce(sum(i.qty), 0) into v_portions
    from public.orders o
    join public.order_items i on i.order_id = o.id
   where o.customer_id = p_customer_id
     and o.status = 'completed'
     and (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Taipei')::date >= v_month
     and (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Taipei')::date
         < (v_month + interval '1 month')::date;

  if v_portions < 10 then return false; end if;

  insert into public.coupons
    (customer_id, title, amount, status, expires_at, source_key)
  values
    (p_customer_id, '本月惜食獎勵券', 30, 'available',
     now() + interval '30 days', 'monthly-10:' || to_char(v_month, 'YYYY-MM'))
  on conflict (customer_id, source_key) where source_key is not null
  do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted > 0;
end $$;
-- 只供核銷函數與 SQL Editor 內部呼叫，不開放前端直接發券。
revoke all on function public.award_monthly_coupon(uuid, timestamptz)
  from public, anon, authenticated;


-- ---------- RPC：掃 QR 核銷（完成取貨發點：每 1 份 10 點，只發一次） ----------
create or replace function public.verify_pickup(p_order_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_portions int;
  v_points int;
  v_balance_after int;
begin
  -- 鎖定訂單列，兩台裝置同時掃碼也只會有一邊完成核銷。
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  if v_order.pickup_code <> p_code then raise exception 'QR Code 驗證不正確'; end if;
  if v_order.status = 'completed' then raise exception '訂單已完成'; end if;
  if v_order.status = 'cancelled' then raise exception '訂單已取消'; end if;
  if v_order.status <> 'ready' then raise exception '請先確認訂單・可取貨，再掃 QR 核銷'; end if;
  if v_order.pickup_at is not null
     and (v_order.pickup_at at time zone 'Asia/Taipei')::date
       <> (now() at time zone 'Asia/Taipei')::date then
    raise exception '這筆訂單不是今日取餐，不能核銷';
  end if;

  select coalesce(sum(qty), 0) into v_portions
    from public.order_items where order_id = p_order_id;
  v_points := case when v_order.customer_id is null then 0 else v_portions * 10 end;

  -- 條件式更新搶完成狀態，兩邊同時核銷也只會發一次點
  update public.orders
     set status = 'completed', completed_at = now(), points_earned = v_points
   where id = p_order_id and status not in ('completed', 'cancelled')
     and coalesce(points_earned, 0) = 0;
  if not found then raise exception '訂單已完成'; end if;

  if v_points > 0 then
    insert into public.customer_points (customer_id, balance, lifetime_points)
    values (v_order.customer_id, v_points, v_points)
    on conflict (customer_id) do update
      set balance = public.customer_points.balance + v_points,
          lifetime_points = public.customer_points.lifetime_points + v_points,
          updated_at = now()
    returning balance into v_balance_after;
    insert into public.points_transactions
      (customer_id, delta, balance_after, source_type, source_id)
    values
      (v_order.customer_id, v_points, v_balance_after, 'order', v_order.id::text)
    on conflict (customer_id, source_type, source_id) where source_id is not null
    do nothing;

    -- 本月累計完成取貨滿 10 份就自動送 NT$30 券（每月一次，不重複發）。
    perform public.award_monthly_coupon(v_order.customer_id, now());
  end if;
end $$;

-- ---------- RPC：領取本週任務獎勵（後端驗證進度、防重複領取；台北週一重置） ----------
create or replace function public.claim_weekly_task(p_task_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_week date := (now() at time zone 'Asia/Taipei')::date
                 - ((extract(isodow from (now() at time zone 'Asia/Taipei'))::int) - 1);
  v_target int;
  v_reward int;
  v_progress int := 0;
  v_inserted int;
  v_balance_after int;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'customer') then
    raise exception '請先以消費者帳號登入';
  end if;
  select target, reward into v_target, v_reward from (values
    ('first_order', 1, 30),
    ('portions_10', 10, 50),
    ('streak_3', 3, 80),
    ('stores_2', 2, 40)
  ) as t(key, target, reward) where t.key = p_task_key;
  if not found then raise exception '任務不存在'; end if;

  -- 本週已完成訂單（完成日期以台北時間計）
  with done as (
    select o.id, o.store_id,
           (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Taipei')::date as d,
           coalesce((select sum(qty) from public.order_items i where i.order_id = o.id), 0) as portions
      from public.orders o
     where o.customer_id = auth.uid() and o.status = 'completed'
       and (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Taipei')::date >= v_week
       and (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Taipei')::date < v_week + 7
  ),
  days as (select distinct d from done),
  streak as (
    select coalesce(max(run), 0) as best from (
      select count(*) as run from (
        select d, d - (row_number() over (order by d))::int as grp from days
      ) g group by grp
    ) r
  )
  select case p_task_key
           when 'first_order' then least(1, (select count(*) from done))
           when 'portions_10' then least(10, (select coalesce(sum(portions), 0) from done))
           when 'streak_3' then least(3, (select best from streak))
           when 'stores_2' then least(2, (select count(distinct store_id) from done))
         end
    into v_progress;

  if v_progress < v_target then
    raise exception '任務尚未完成：目前 %/%', v_progress, v_target;
  end if;

  insert into public.task_claims (customer_id, task_key, week_key, points)
  values (auth.uid(), p_task_key, v_week, v_reward)
  on conflict (customer_id, task_key, week_key) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then raise exception '這個任務本週已領取過了'; end if;

  insert into public.customer_points (customer_id, balance, lifetime_points)
  values (auth.uid(), v_reward, v_reward)
  on conflict (customer_id) do update
    set balance = public.customer_points.balance + v_reward,
        lifetime_points = public.customer_points.lifetime_points + v_reward,
        updated_at = now()
  returning balance into v_balance_after;

  insert into public.points_transactions
    (customer_id, delta, balance_after, source_type, source_id)
  values
    (auth.uid(), v_reward, v_balance_after, 'task', p_task_key || ':' || v_week::text)
  on conflict (customer_id, source_type, source_id) where source_id is not null
  do nothing;

  return jsonb_build_object(
    'task_key', p_task_key, 'week_key', v_week,
    'points', v_reward, 'balance', v_balance_after);
end $$;

-- ---------- RPC：平台永續統計（不含個人資料，公開可讀） ----------
create or replace function public.platform_stats()
returns table (month_portions bigint, month_food_kg numeric, month_co2_kg numeric, total_portions bigint)
language sql stable security definer set search_path = public as $$
  select
    coalesce(sum(case when o.created_at >= date_trunc('month', now()) then i.qty else 0 end), 0),
    coalesce(sum(case when o.created_at >= date_trunc('month', now())
      then i.qty * (case i.category_snapshot
        when '麵包糕點' then 0.18 when '輕食三明治' then 0.25
        when '甜點蛋糕' then 0.15 when '咖啡飲品' then 0.35 when '盲包' then 0.30 else 0.20 end) else 0 end), 0),
    coalesce(sum(case when o.created_at >= date_trunc('month', now())
      then i.qty * (case i.category_snapshot
        when '麵包糕點' then 0.45 when '輕食三明治' then 0.65
        when '甜點蛋糕' then 0.40 when '咖啡飲品' then 0.30 when '盲包' then 0.60 else 0.50 end) else 0 end), 0),
    coalesce(sum(i.qty), 0)
  from public.orders o join public.order_items i on i.order_id = o.id
  where o.status <> 'cancelled';
$$;

-- ---------- 備用取餐碼 6 碼 ----------
-- ============================================================
-- 備用取餐碼改 6 碼（QR 仍以唯一訂單 id 為主要識別）
-- 可重複執行。新訂單一律 6 碼，且同一分店未取貨訂單不重複；
-- 舊訂單既有 4 碼不更動，前端 QR 掃描與手動備案都相容。
-- 執行順序：upgrade-all.sql 第 12 段已含本檔，跑 upgrade-all.sql 一次即可。
-- ============================================================

create or replace function public.ensure_pickup_code_6()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_code text;
begin
  -- 同一分店同時下單時序列化產生備用碼，避免撞碼
  perform pg_advisory_xact_lock(hashtext('lcafe-pickup-code:' || new.store_id::text));

  v_code := new.pickup_code;
  if v_code is null or v_code !~ '^\d{6}$' or exists (
    select 1 from public.orders o
    where o.store_id = new.store_id
      and o.pickup_code = v_code
      and o.status in ('pending', 'ready', 'preparing')
  ) then
    loop
      v_code := lpad((floor(random() * 900000) + 100000)::text, 6, '0');
      exit when not exists (
        select 1 from public.orders o
        where o.store_id = new.store_id
          and o.pickup_code = v_code
          and o.status in ('pending', 'ready', 'preparing')
      );
    end loop;
    new.pickup_code := v_code;
  end if;
  return new;
end $$;

drop trigger if exists orders_pickup_code_6 on public.orders;
create trigger orders_pickup_code_6
before insert on public.orders
for each row execute function public.ensure_pickup_code_6();

-- ---------- Realtime ----------
do $$ begin
  alter publication supabase_realtime add table public.products;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.orders;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.stores;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.coupons;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.customer_points;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.task_claims;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.points_transactions;
exception when duplicate_object then null; end $$;
