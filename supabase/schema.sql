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
  closing_time time not null default '22:00'  -- 取餐時段 = 打烊前 1 小時
);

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
  expires_at timestamptz,  -- 保存時限；null = 今日打烊前
  created_at timestamptz not null default now()
);
-- 已有資料庫補欄位（重跑 schema 也安全）
alter table public.products add column if not exists expires_at timestamptz;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_no text not null unique,
  customer_id uuid references public.profiles(id),  -- 示範歷史訂單為 null
  customer_name text not null default '',
  store_id uuid not null references public.stores(id),
  status text not null default 'pending'
    check (status in ('pending','preparing','ready','completed','cancelled')),
  total int not null default 0,
  pickup_code text not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  name_snapshot text not null,
  category_snapshot text not null,
  price int not null,
  qty int not null check (qty > 0)
);

create table if not exists public.daily_listings (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  listing_date date not null,
  listed_count int not null default 0,
  sold_count int not null default 0,
  unique (store_id, listing_date)
);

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

drop policy if exists stores_read on public.stores;
create policy stores_read on public.stores for select using (true);

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select
  using (id = auth.uid() or public.my_role() = 'merchant');
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert
  with check (id = auth.uid() and role = 'customer');  -- 店家帳號不可自行註冊
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update using (id = auth.uid());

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
drop policy if exists daily_write on public.daily_listings;
create policy daily_write on public.daily_listings for all
  using (public.can_manage_store(store_id))
  with check (public.can_manage_store(store_id));

-- ---------- RPC：下單（原子扣庫存，避免最後一份被重複賣出） ----------
create or replace function public.place_order(p_store_id uuid, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_customer public.profiles;
  v_order public.orders;
  v_item jsonb;
  v_product public.products;
  v_total int := 0;
  v_qty int;
begin
  select * into v_customer from public.profiles where id = auth.uid() and role = 'customer';
  if not found then raise exception '請先以消費者帳號登入再下單'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception '購物車是空的'; end if;

  insert into public.orders (order_no, customer_id, customer_name, store_id, status, total, pickup_code)
  values ('L-' || to_char(now(), 'YYMMDD') || '-' || lpad((floor(random()*9000)+1000)::text, 4, '0'),
          v_customer.id, v_customer.name, p_store_id, 'pending', 0,
          lpad((floor(random()*9000)+1000)::text, 4, '0'))
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'qty')::int;
    if v_qty is null or v_qty <= 0 then raise exception '數量不正確'; end if;
    -- 條件式更新：庫存足夠才扣，扣不到就整筆 rollback
    update public.products
       set stock = stock - v_qty, sold_count = sold_count + v_qty
     where id = (v_item->>'product_id')::uuid
       and store_id = p_store_id and is_on_shelf and stock >= v_qty
       and (expires_at is null or expires_at > now())  -- 已過保存時限不可下單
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

  update public.orders set total = v_total where id = v_order.id returning * into v_order;
  return jsonb_build_object('id', v_order.id, 'order_no', v_order.order_no,
                            'pickup_code', v_order.pickup_code, 'total', v_order.total);
end $$;

-- ---------- RPC：取消訂單（庫存加回） ----------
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
  update public.orders set status = 'cancelled' where id = p_order_id;
end $$;

-- ---------- RPC：店家推進訂單狀態 ----------
create or replace function public.update_order_status(p_order_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare v_order public.orders;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  if p_status not in ('pending','preparing','ready') then raise exception '狀態不正確（完成取貨請用取貨碼核銷）'; end if;
  update public.orders set status = p_status where id = p_order_id;
end $$;

-- ---------- RPC：取貨碼核銷 ----------
create or replace function public.verify_pickup(p_order_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare v_order public.orders;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  if v_order.pickup_code <> p_code then raise exception '取貨碼不正確'; end if;
  if v_order.status = 'completed' then raise exception '訂單已完成'; end if;
  if v_order.status = 'cancelled' then raise exception '訂單已取消'; end if;
  update public.orders set status = 'completed', completed_at = now() where id = p_order_id;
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
