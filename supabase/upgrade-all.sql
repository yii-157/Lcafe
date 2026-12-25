-- ============================================================
-- L咖啡廳惜食平台：已上線資料庫一次升級（upgrade-all）
-- ============================================================
-- 用途：把 add-blindbag.sql → add-points.sql → add-payment.sql → add-rewards.sql → add-qr-pickup.sql → add-pickup-time.sql → add-all-stores.sql → remove-demo-stores.sql → fix-demo-orders.sql → add-store-coordinates.sql → remove-preparing-status.sql → pickup-code-6.sql → fix-trend-data.sql → fix-today-pickup.sql → add-merchant-cancel-notification.sql → fix-product-categories.sql → change-pickup-window.sql → fix-points-idempotency.sql → scrap-only.sql → demo-10-stores.sql → add-points-ledger.sql → cancel-refund-disposal.sql → stock-race.sql → fix-store-names-zh.sql → 全面檢查修正（第 25 段）
--       依序合併成一份，貼到 Supabase SQL Editor 一次 Run 完即可。
-- 適用：已用舊版 schema.sql/seed.sql 上線、但不確定跑過哪幾支升級 SQL 的資料庫。
--       已跑過其中幾支也沒關係，本檔可重複執行（欄位/資料表用 if not exists、
--       policy 先 drop 再 create、Realtime 重複加入有例外處理、函數依序覆蓋）。
-- 函數最終版：place_order 以第 23 段原子鎖列版為準；
--             verify_pickup、redeem_coupon 以第 21 段點數流水版為準；
--             cancel_order 以第 25 段為準（第 22 段退款/原因＋過期券/不可回庫存修正）。
-- 第 8 段會把舊版 3 家示範門市的商品/訂單/趨勢遷移到台中真實分店後刪除舊門市。
-- 注意：重跑會刷新示範資料（盲包庫存、近 30 日趨勢示範列、示範商品保存時限）；
--       若已跑 reset-demo.sql，之後再跑本檔須再跑一次 reset-demo.sql 才會回到示範數據。
--       真實訂單、點數餘額、已領任務與 discard/staff/welfare 報廢區別不被洗掉。
--       全新安裝請改跑 schema.sql + seed.sql，不必跑本檔。
-- ============================================================

-- 前置：stores.city 縣市欄位（第 1 段起即有 insert 引用 city，必須最先建立；可重複執行）
alter table public.stores add column if not exists city text not null default '';

-- 前置：先移除後段會重建的商品限制，避免重跑時舊限制擋住值轉換
-- （例如已是 discard/staff/welfare 時第 17/19 段轉 scrap、已是 scrap 時第 22 段轉 discard；
--   分類限制也會擋住中段示範飲品 insert，最終段會刪除飲品並重建限制）。
alter table public.products drop constraint if exists products_disposal_status_check;
alter table public.products drop constraint if exists products_category_check;

-- ============================================================
-- 第 1 段：盲包＋保存時限＋近 30 日趨勢示範資料
-- （以下原文來自 add-blindbag.sql）
-- ============================================================

-- ============================================================
-- 升級：新增「盲包」分類 + 商品保存時限 + 近 30 日趨勢示範資料
-- 已上線的資料庫執行這一份即可（可重複執行）。
-- 執行順序：先跑這份、再跑 add-points.sql（集點版下單 RPC 會覆蓋這份的下單函式），
-- 然後上傳新版程式碼部署，
-- 或同一時間進行；程式在欄位還沒加之前也不會壞（保存時限會提示未存）。
-- ============================================================

-- 1) 商品保存時限欄位（null = 今日打烊前）
alter table public.products add column if not exists expires_at timestamptz;

-- 2) 示範盲包掛在 3 家台中市真實分店（先確保門市存在，尚未跑 add-all-stores.sql 也能執行）
insert into public.stores (id, name, address, city, closing_time) values
  ('e3bb68b0-567d-5800-839a-393b61c2413b', 'L咖啡廳 台中科大門市', '臺中市北區錦平里中華路二段120之3號', '臺中市', '22:00'),
  ('5fd9aad6-5212-5960-8510-3af74340dbc8', 'L咖啡廳 健行門市', '臺中市北區邱厝里健行路391號', '臺中市', '21:00'),
  ('84350c95-92a1-541c-b044-978b06ededa0', 'L咖啡廳 文心一店', '臺中市南屯區文心路一段376號', '臺中市', '21:30')
on conflict (id) do nothing;

-- 3) 每家示範門市各上架一項驚喜盲包（固定 id，重跑只更新不重複）
insert into public.products (id, store_id, name, category, description, original_price, rescue_price, stock, sold_count, is_on_shelf)
select v.id, s.id, '驚喜盲包', '盲包', v.description, v.original_price, v.rescue_price, v.stock, v.sold_count, true
from (values
  ('a0000000-0000-4000-8000-000000000012'::uuid, 'L咖啡廳 台中科大門市', '隨機組合：麵包＋甜點，拆開才知道', 150, 89, 6, 18),
  ('a0000000-0000-4000-8000-000000000013'::uuid, 'L咖啡廳 健行門市', '隨機組合：三明治＋飲品，拆開才知道', 160, 95, 5, 15),
  ('a0000000-0000-4000-8000-000000000014'::uuid, 'L咖啡廳 文心一店', '隨機組合：糕點＋咖啡，拆開才知道', 145, 85, 4, 12)
) as v(id, store_name, description, original_price, rescue_price, stock, sold_count)
join public.stores s on s.name = v.store_name
on conflict (id) do update set
  name = excluded.name, category = excluded.category, description = excluded.description,
  original_price = excluded.original_price, rescue_price = excluded.rescue_price,
  stock = excluded.stock, is_on_shelf = excluded.is_on_shelf;

-- 3) 近 30 日上架/售出示範資料（以執行當天往回推，日期每日更新時趨勢才有資料）
--    過去 29 天的示範列先刪再補；今天的列保留（可能已有真實下單累計），沒有才補。
alter table public.daily_listings add column if not exists is_demo boolean not null default false;
delete from public.daily_listings
where store_id in ('e3bb68b0-567d-5800-839a-393b61c2413b',
           '5fd9aad6-5212-5960-8510-3af74340dbc8',
           '84350c95-92a1-541c-b044-978b06ededa0')
  and listing_date >= (now() at time zone 'Asia/Taipei')::date - interval '29 days'
  and listing_date < (now() at time zone 'Asia/Taipei')::date;
insert into public.daily_listings (store_id, listing_date, listed_count, sold_count, is_demo)
select s.id, (now() at time zone 'Asia/Taipei')::date - d,
       18 + ((d * 7 + s.seed_offset) % 9),
       least(16 + ((d * 7 + s.seed_offset) % 9), 13 + ((d * 5 + s.seed_offset) % 8)),
       true
from (values
  ('e3bb68b0-567d-5800-839a-393b61c2413b'::uuid, 11),
  ('5fd9aad6-5212-5960-8510-3af74340dbc8'::uuid, 9),
  ('84350c95-92a1-541c-b044-978b06ededa0'::uuid, 5)
) as s(id, seed_offset), generate_series(0, 29) as d
where exists (select 1 from public.stores st where st.id = s.id)
on conflict (store_id, listing_date) do update set
  listed_count = greatest(public.daily_listings.listed_count, excluded.listed_count),
  sold_count = greatest(public.daily_listings.sold_count, excluded.sold_count),
  is_demo = true;

-- 4) 下單 RPC：加上「已過保存時限不可下單」檢查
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
          lpad((floor(random()*900000)+100000)::text, 6, '0'))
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

-- 5) 平台永續統計：加上盲包係數（每份減少浪費 0.30 kg／減少碳排 0.60 kg，估算）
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

-- 示範商品保存時限：設為「今日打烊時刻」（台北時間）。
-- 只設今日；今日取餐時段已過就不再販售，不順延明日、不開放預約。
-- 只動固定 id 的示範商品，不影響店家自己上架的商品與過期檢查。
update public.products p
set expires_at = (
  ((now() at time zone 'Asia/Taipei')::date + s.closing_time)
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

-- ============================================================
-- 第 2 段：集點/折價券＋成分/過敏原
-- （以下原文來自 add-points.sql）
-- ============================================================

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
  -- 鎖定訂單列，兩台裝置同時掃碼也只會有一邊完成核銷。
  select * into v_order from public.orders where id = p_order_id for update;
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
   where id = p_order_id and status not in ('completed', 'cancelled')
     and coalesce(points_earned, 0) = 0;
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

-- 示範商品保存時限：設為「今日打烊時刻」（台北時間）。
-- 只設今日；今日取餐時段已過就不再販售，不順延明日、不開放預約。
-- 只動固定 id 的示範商品，不影響店家自己上架的商品與過期檢查。
update public.products p
set expires_at = (
  ((now() at time zone 'Asia/Taipei')::date + s.closing_time)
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

-- ============================================================
-- 第 3 段：付款方式（place_order 最終版在本段）
-- （以下原文來自 add-payment.sql）
-- ============================================================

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

-- ============================================================
-- 第 4 段：等級累計點數/本週任務/兌換階梯（verify_pickup、redeem_coupon 最終版在本段）
-- （以下原文來自 add-rewards.sql）
-- ============================================================

-- ============================================================
-- 升級：惜食/集點強化（等級累計點數＋本週任務＋兌換階梯）
-- 已上線的資料庫執行這一份即可（可重複執行）。
-- 執行順序：add-blindbag → add-points → add-payment → add-rewards（本檔最後跑）。
-- 集點規則：完成取貨每 1 份 10 點；兌換階梯 50 點換 NT$20、100 點換 NT$45、
-- 200 點換 NT$100（效期 30 天、每單限用一張、折抵不超過訂單金額）。
-- 等級依「累計獲得點數」判定，換券扣可用點數、不扣累計。
-- ============================================================

-- 1) 累計獲得點數（等級用）
alter table public.customer_points
  add column if not exists lifetime_points int not null default 0 check (lifetime_points >= 0);
-- 回填：至少不低於目前餘額，也不低於歷來完成訂單已發點數合計（只往上補，可重複執行）
update public.customer_points cp
   set lifetime_points = greatest(
     cp.lifetime_points, cp.balance,
     coalesce((select sum(o.points_earned) from public.orders o
                where o.customer_id = cp.customer_id and o.status = 'completed'), 0))
 where cp.lifetime_points < greatest(
     cp.balance,
     coalesce((select sum(o.points_earned) from public.orders o
                where o.customer_id = cp.customer_id and o.status = 'completed'), 0));

-- 2) 本週任務領取紀錄（防重複領取；week_key = 台北週一日期）
create table if not exists public.task_claims (
  customer_id uuid not null references public.profiles(id) on delete cascade,
  task_key text not null,
  week_key date not null,
  points int not null check (points > 0),
  claimed_at timestamptz not null default now(),
  primary key (customer_id, task_key, week_key)
);
alter table public.task_claims enable row level security;
drop policy if exists task_claims_read on public.task_claims;
create policy task_claims_read on public.task_claims for select using (customer_id = auth.uid());

-- 3) RPC：兌換階梯（取代舊版無參數 redeem_coupon）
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
  return jsonb_build_object('id', v_coupon.id, 'amount', v_coupon.amount,
                            'balance', v_balance - p_points, 'expires_at', v_coupon.expires_at);
end $$;

-- 4) RPC：取貨碼核銷發點同步累計（覆蓋 add-points 版，只發一次的邏輯不變）
create or replace function public.verify_pickup(p_order_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_portions int;
  v_points int;
begin
  -- 鎖定訂單列，兩台裝置同時掃碼也只會有一邊完成核銷。
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  if v_order.pickup_code <> p_code then raise exception '取貨碼不正確'; end if;
  if v_order.status = 'completed' then raise exception '訂單已完成'; end if;
  if v_order.status = 'cancelled' then raise exception '訂單已取消'; end if;

  select coalesce(sum(qty), 0) into v_portions
    from public.order_items where order_id = p_order_id;
  v_points := case when v_order.customer_id is null then 0 else v_portions * 10 end;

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
          updated_at = now();
  end if;
end $$;

-- 5) RPC：領取本週任務獎勵（後端驗證進度、防重複領取；台北週一重置）
create or replace function public.claim_weekly_task(p_task_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_week date := (now() at time zone 'Asia/Taipei')::date
                 - ((extract(isodow from (now() at time zone 'Asia/Taipei'))::int) - 1);
  v_target int;
  v_reward int;
  v_progress int := 0;
  v_inserted int;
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
        updated_at = now();

  return jsonb_build_object('task_key', p_task_key, 'week_key', v_week, 'points', v_reward);
end $$;

-- 6) Realtime（任務領取即時更新）
do $$ begin
  alter publication supabase_realtime add table public.task_claims;
exception when duplicate_object then null; end $$;

-- ============================================================
-- 第 5 段：純 QR 取貨＋依保存期限分段取餐
-- （以下原文來自 add-qr-pickup.sql）
-- ============================================================

-- ============================================================
-- 升級：純 QR 取貨＋依保存期限分段取餐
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

-- 4) 示範商品保存期限只設今日：三明治至今日 18:00、其他至今日打烊。
-- 只動固定 id 示範商品；今日時段已過就不再販售，不順延明日、不開放預約。
update public.products p
   set expires_at = (((now() at time zone 'Asia/Taipei')::date
     + case when p.category = '輕食三明治' then time '18:00' else s.closing_time end)
     at time zone 'Asia/Taipei')
  from public.stores s
 where s.id = p.store_id
   and p.id in (
     'a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002',
     'a0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000006',
     'a0000000-0000-4000-8000-000000000009','a0000000-0000-4000-8000-000000000010',
     'a0000000-0000-4000-8000-000000000011'
   );

-- ============================================================
-- 第 6 段：自選取餐時間（取代分段拆單，純 QR 保留）
-- （以下原文來自 add-pickup-time.sql）
-- ============================================================
-- 1) 訂單新增客人選定的取餐時間與備註（pickup_start_at/end_at 相容保留，新版寫入相同值）
alter table public.orders add column if not exists pickup_at timestamptz;
alter table public.orders add column if not exists note text not null default '';
alter table public.orders add column if not exists pickup_start_at timestamptz;
alter table public.orders add column if not exists pickup_end_at timestamptz;
alter table public.order_items add column if not exists expires_at_snapshot timestamptz;
alter table public.order_items add column if not exists pickup_start_at timestamptz;
alter table public.order_items add column if not exists pickup_end_at timestamptz;

-- 舊訂單若 start=end（已是單一時間）回填 pickup_at；分段取餐窗舊訂單維持原顯示
update public.orders
   set pickup_at = pickup_start_at
 where pickup_at is null
   and pickup_start_at is not null
   and pickup_start_at = pickup_end_at;

-- 2) 下單 RPC 最終版：驗證自選取餐時間（其餘庫存/折價券/付款邏輯不變）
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

  -- 取餐日須為最早保存期限當日（保存期限早於剩食時段開始（打烊前 5 小時）的商品賣不了）
  if (v_earliest_expiry at time zone 'Asia/Taipei')::date <> v_pickup_local::date then
    raise exception '取餐日期需為保存期限當日，請重新選擇取餐時間';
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

-- 3) 示範資料：三明治保存至 18:00、其他保存至打烊，示範取餐時間受保存期限限制。
-- 只動固定 id 示範商品；只設今日保存期限；已過今日取餐時段就不再販售，不順延明日、不開放預約。
update public.products p
   set expires_at = (
     (now() at time zone 'Asia/Taipei')::date
     + case when p.category = '輕食三明治' then time '18:00' else s.closing_time end
   ) at time zone 'Asia/Taipei'
  from public.stores s
 where s.id = p.store_id
   and p.id in (
     'a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002',
     'a0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000006',
     'a0000000-0000-4000-8000-000000000009','a0000000-0000-4000-8000-000000000010',
     'a0000000-0000-4000-8000-000000000011'
   );

-- ============================================================
-- 第 7 段：add-all-stores.sql（全台門市匯入）
-- ============================================================
-- ============================================================
-- 全台門市匯入（L咖啡廳）：496 家分店事實資料（分店名、地址、打烊時間）
-- 來源：公開門市清單彙整（2026-12-15 查證，20 縣市）；官方門市查詢頁僅顯示部分結果，故以公開清單為準。
-- 打烊時間以星期一營業時間為準（無星期一用最早列出的一天）；3 家來源無營業時間，預設 21:00。
-- 對外名稱一律「L咖啡廳＋分店名」，不標示原型品牌。只用事實資料，未複製官方文案/圖片/logo。
-- 可重複執行：以固定 id upsert。示範商品掛在清單內的台中科大門市/健行門市/文心一店；
-- 舊版 3 家示範門市的移除與資料遷移見 remove-demo-stores.sql（upgrade-all.sql 第 8 段）。
-- ============================================================

alter table public.stores add column if not exists city text not null default '';

insert into public.stores (id, name, address, city, closing_time) values
  ('6152fd9b-2a76-58e3-a66a-8836db5af16e', 'L咖啡廳 南投竹山門市', '南投縣竹山鎮竹圍里大禮路206號', '南投縣', '20:30'),
  ('f094247a-9a6d-5735-9645-586618e3f010', 'L咖啡廳 南投車埕門市', '南投縣水里鄉村民權巷127號', '南投縣', '17:00'),
  ('d660d002-d2e1-5d38-8412-198ded178afe', 'L咖啡廳 埔里酒廠門市', '南投縣埔里鎮大城里中山路三段219號', '南投縣', '18:00'),
  ('fabd6945-41e0-5aa9-9684-4f9c477f857a', 'L咖啡廳 暨南大學門市', '南投縣埔里鎮桃米里大學路501號', '南投縣', '17:30'),
  ('a00579ed-36a6-5a92-8ced-815ee88dc920', 'L咖啡廳 草屯中正門市', '南投縣草屯鎮玉峰里中正路844號', '南投縣', '18:00'),
  ('917f1e24-ce52-58b8-a2a8-01fdf8776e15', 'L咖啡廳 嘉義博愛門市', '嘉義市西區劉厝里博愛路二段864號', '嘉義市', '19:00'),
  ('14c71f39-4fe8-5477-b9ea-9e03eec991d5', 'L咖啡廳 嘉義圓環門市', '嘉義市西區國華里中山路294號', '嘉義市', '21:00'),
  ('59fee6a7-efc7-55e8-b021-02276ec3fde1', 'L咖啡廳 嘉義大學蘭潭校區', '嘉義市東區學府路300號一樓學生活動中心', '嘉義市', '20:00'),
  ('74754a03-584b-5b9a-bc35-3c72d5aa3cfa', 'L咖啡廳 新嘉義垂楊門市', '嘉義市西區文化里垂楊路396號398號', '嘉義市', '21:00'),
  ('15ba72cf-f82e-54b2-ad01-7e9699affebb', 'L咖啡廳 嘉朴祥和門市', '嘉義縣朴子市大葛里祥和二路西段52號', '嘉義縣', '21:00'),
  ('5a470a8d-e79b-5201-9da2-8f6c8488b73f', 'L咖啡廳 嘉義中正大學門市', '嘉義縣民雄鄉大學路一段168號學生活動中心', '嘉義縣', '21:00'),
  ('2954c18a-f58d-5124-8364-510a3dc9c029', 'L咖啡廳 阿里山觸口門市', '嘉義縣番路鄉50號、51號', '嘉義縣', '17:00'),
  ('ec8d06c8-50a7-5518-b90b-906f1dff140b', 'L咖啡廳 信一店', '基隆市中正區德義里信一路168號1樓', '基隆市', '19:00'),
  ('491881cc-943b-50cd-8204-9c4cfca6bd67', 'L咖啡廳 基隆七堵店', '基隆市七堵區百福里福五街28號', '基隆市', '19:00'),
  ('9918383a-e844-5cf4-a2b1-4eb7851076c4', 'L咖啡廳 基隆仁二店', '基隆市仁愛區水錦里仁二路66號', '基隆市', '20:30'),
  ('a8a557f2-8725-54a2-9620-f5ed76637cd4', 'L咖啡廳 基隆城上城店', '基隆市安樂區鶯安里麥金路231之5號', '基隆市', '16:00'),
  ('445ef671-00b4-58e5-8233-e1258fc1a35f', 'L咖啡廳 基隆大武崙門市', '基隆市安樂區外寮里武嶺街136號', '基隆市', '18:30'),
  ('1b8de267-c0a4-5ce3-a1c2-cbe43a030847', 'L咖啡廳 基隆愛二門市', '基隆市仁愛區仁德里愛二路72號', '基隆市', '21:00'),
  ('233b29f7-0211-5244-b074-12d2ab757ebc', 'L咖啡廳 基隆新豐店', '基隆市中正區新富里新豐街233號', '基隆市', '21:00'),
  ('a21574f8-6d6e-51e8-9d2f-6db84cae95c2', 'L咖啡廳 基隆海洋大學門市', '基隆市中正區北寧路2號活動中心一樓', '基隆市', '19:00'),
  ('ec10a460-5ad5-5493-a67d-1ea68cb1a919', 'L咖啡廳 宜蘭傳藝門市', '宜蘭縣五結鄉季新村五濱路二段201號觀景樓', '宜蘭縣', '18:00'),
  ('a4ca1a16-6bbe-5b42-9d44-6d0e47185265', 'L咖啡廳 宜蘭大學門市', '宜蘭縣宜蘭市文化里神農路一段3號', '宜蘭縣', '19:00'),
  ('61a942c1-4832-578d-ba6d-7cb211e91092', 'L咖啡廳 宜蘭礁溪店', '宜蘭縣礁溪鄉德陽村礁溪路五段48號', '宜蘭縣', '17:00'),
  ('727407ba-4ea0-5fde-8ef6-06ff015481f7', 'L咖啡廳 宜蘭聖博門市', '宜蘭縣羅東鎮中正南路135號', '宜蘭縣', '16:00'),
  ('507748b7-d02c-57f1-84a7-92bda90851e9', 'L咖啡廳 羅東夜市門市', '宜蘭縣羅東鎮公正路121號', '宜蘭縣', '21:00'),
  ('d662255c-f5e9-5f0b-aa25-6a298d776351', 'L咖啡廳 屏東環球門市', '屏東縣屏東市公園里仁愛路90號', '屏東縣', '22:00'),
  ('4343e981-c4d0-5637-ae8b-3472e7e1ca4b', 'L咖啡廳 員林中山門市', '彰化縣員林市中山里中山路一段785號', '彰化縣', '19:00'),
  ('9eb876aa-2889-586b-9201-13eb0ab3a81b', 'L咖啡廳 員林大同96店超越精品概念門市', '彰化縣員林市三愛里大同路二段96號', '彰化縣', '18:00'),
  ('1ae93a57-d2cc-582a-92d1-9d735c8acdbe', 'L咖啡廳 員林莒光門市', '彰化縣員林市新生里莒光路328號', '彰化縣', '20:00'),
  ('8739cfbc-5048-56f3-8f9b-c94132d74c86', 'L咖啡廳 彰化中興店', '彰化縣彰化市光南里中興路136號之 1', '彰化縣', '16:30'),
  ('4bea6cb5-b87b-52fc-91d0-f6ccb0f4a85e', 'L咖啡廳 彰化巫家門市', '彰化縣溪湖鎮東寮里彰水路四段439巷151號', '彰化縣', '18:00'),
  ('6a757e6f-8d81-5ef3-b36a-f1ebd9e6631a', 'L咖啡廳 彰化師範大學門市', '彰化縣彰化市第九宿舍', '彰化縣', '20:00'),
  ('d8ac25ed-5341-5434-9e79-1b7dac2fd3e4', 'L咖啡廳 彰化田中門市', '彰化縣田中鎮西路里斗中路一段163號', '彰化縣', '18:00'),
  ('1e0457de-11de-5301-a4da-6b08a81cb2de', 'L咖啡廳 彰美門市', '彰化縣彰化市忠權里彰美路一段159號', '彰化縣', '18:00'),
  ('d9f957aa-2f50-5b6d-b246-c97388aa2e96', 'L咖啡廳 鹿港中山店', '彰化縣鹿港鎮中興里中山路246號', '彰化縣', '16:30'),
  ('61b41f84-b786-51ef-82e9-2ee9094c4bb4', 'L咖啡廳 板橋重慶門市', '新北市板橋區福星里重慶路195號', '新北市', '17:00'),
  ('881ecf6a-c103-580e-8caf-94a6c65c090b', 'L咖啡廳 大坪林門市', '新北市新店區明德里北新路三段43號', '新北市', '17:30'),
  ('f3c00086-c7ac-546a-aeb7-c98534eb3da0', 'L咖啡廳 景平大勇門市', '新北市中和區秀明里大仁街19巷8號', '新北市', '19:30'),
  ('ecd55b14-0920-52dd-a6ca-473453b29cc6', 'L咖啡廳 南勢角門市', '新北市中和區景福里捷運路63號', '新北市', '20:00'),
  ('9934ef6e-064f-50f7-b9cb-bff9da59af06', 'L咖啡廳 永安市場門市', '新北市中和區中安里中和路400巷19號', '新北市', '20:30'),
  ('ec53c5b3-5c62-5401-a524-5ffa2c428450', 'L咖啡廳 七張捷運門市', '新北市新店區新安里北新路二段166號', '新北市', '21:30'),
  ('882ff3e8-708d-5faa-807d-96446f6f8c34', 'L咖啡廳 三峽國際門市', '新北市三峽區龍恩里國際一街1號', '新北市', '17:00'),
  ('b439dfdc-6c4d-5f01-92cc-83fffdbd3c99', 'L咖啡廳 三峽學成門市', '新北市三峽區龍學里學成路325號', '新北市', '19:00'),
  ('fa91ef69-68f2-565b-9ac3-8a586a440c43', 'L咖啡廳 三峽桃子腳門市', '新北市樹林區南園里學成路709號', '新北市', '19:00'),
  ('8df7ec77-7198-5ef7-8888-9373f48baa89', 'L咖啡廳 三重中華門市', '新北市三重區田安里中華路41號1樓、2樓', '新北市', '19:00'),
  ('69ea130a-c734-5b8b-b051-81a56019268c', 'L咖啡廳 三重忠孝門市', '新北市三重區培德里忠孝路二段99-1號1樓', '新北市', '21:00'),
  ('9d5c81c8-1bc4-5735-b8e2-0a8a0e8a0ae9', 'L咖啡廳 三重旗艦門市', '新北市三重區中興里重新路5段609巷2-1號', '新北市', '17:30'),
  ('65c05f69-f157-5380-9511-118a74d8eed9', 'L咖啡廳 三重溪尾店', '新北市三重區慈祐里溪尾街175號', '新北市', '21:00'),
  ('439344d2-fb81-5e14-a799-2e6ef1516d19', 'L咖啡廳 三重自強店', '新北市三重區正義里自強路一段236號', '新北市', '22:00'),
  ('4738721d-c798-5bfc-92e2-e94e7e3dbdc2', 'L咖啡廳 三重重新門市', '新北市三重區大同里重新路三段94號', '新北市', '21:00'),
  ('5ec11003-e061-59b2-a675-7c41a2b1d388', 'L咖啡廳 三重集智門市', '新北市三重區碧華里集智街56號', '新北市', '21:00'),
  ('0fd39956-5c94-51bb-b697-b5ade694cc34', 'L咖啡廳 中和中和路門市', '新北市中和區枋寮里中和路55號', '新北市', '17:00'),
  ('d37b73dd-26cd-51b0-af79-56698e6cb724', 'L咖啡廳 中和大全聯門市', '新北市中和區福善里中山路二段228號', '新北市', '21:00'),
  ('87eac161-eb4a-5113-8f6c-091bee539afa', 'L咖啡廳 中和安平門市', '新北市中和區景平里景平路402-2號', '新北市', '18:00'),
  ('0941591f-1a6c-564e-98b3-b73c7fbafa77', 'L咖啡廳 中和宜安門市', '新北市中和區安平里宜安路180號', '新北市', '21:00'),
  ('45be6b30-a900-59d7-987a-ffb7f2f54e39', 'L咖啡廳 中和建康店', '新北市中和區平河里建康路95號', '新北市', '17:00'),
  ('74fe2580-76bb-51dc-a958-68694ae3175d', 'L咖啡廳 中和復興門市', '新北市中和區復興里復興路329號', '新北市', '18:30'),
  ('61507da2-d0dc-5264-b954-9b6694d57869', 'L咖啡廳 中和捷運門市', '新北市中和區福真里景平路673號', '新北市', '20:00'),
  ('777353ab-0af5-5d73-8c80-4f74b0a2ba5a', 'L咖啡廳 中和橋和門市', '新北市中和區中原里橋和路1號', '新北市', '19:00'),
  ('f4c2af17-3792-5f40-9bcb-187ca624ad91', 'L咖啡廳 中和連城門市', '新北市中和區仁和里連城路469之1號', '新北市', '21:00'),
  ('f3bf5822-be66-5923-935e-ea844f10789b', 'L咖啡廳 五股洲子洋門市', '新北市五股區成泰里芳洲八路132號', '新北市', '19:00'),
  ('99c4642e-d93d-57bd-af68-2f17a374fcd2', 'L咖啡廳 亞東美德耐門市', '新北市板橋區華東里南雅南路二段21號B1', '新北市', '20:00'),
  ('de5ddc96-f9ab-574c-97af-1db73aff7dbb', 'L咖啡廳 亞東醫院門市外', '新北市板橋區華東里南雅南路二段130號', '新北市', '17:30'),
  ('db9c3357-4e9f-537e-8cf5-461137534d64', 'L咖啡廳 八里商港門市', '新北市八里區頂罟一路120號', '新北市', '19:00'),
  ('28d0273d-8500-5071-9ac2-ae24aa66862c', 'L咖啡廳 北大學勤門市', '新北市樹林區柑園里學勤路259號', '新北市', '21:00'),
  ('ac65115a-347c-5cf7-83bc-c63c644019b9', 'L咖啡廳 北新門市', '新北市新店區新德里北新路一段321號', '新北市', '20:30'),
  ('c7eaa2fd-51f6-5555-a1d9-3a5b3bf0f023', 'L咖啡廳 台北醫院門市', '新北市新莊區思源里思源路127號', '新北市', '17:00'),
  ('fbb121c3-24b7-51f0-b5a6-d4154699f450', 'L咖啡廳 土城日月光門市', '新北市土城區員林里中央路二段61巷37號', '新北市', '21:00'),
  ('3655df1a-3ce9-5ef6-a477-9a95f42411ae', 'L咖啡廳 土城裕民門市', '新北市土城區埤林里裕民路99號1、2樓', '新北市', '21:00'),
  ('32030cd4-e3f8-58c0-82b2-098002838fa3', 'L咖啡廳 土城青雲門市', '新北市土城區青雲里青雲路240號', '新北市', '17:00'),
  ('404b6596-087c-517f-a11d-a01f38c157f8', 'L咖啡廳 幸福微微門市', '新北市新莊區中平里幸福路788號1樓、2樓', '新北市', '18:00'),
  ('7cd750c1-e34f-5b53-8bcb-e3f4364b9704', 'L咖啡廳 捷運徐匯門市', '新北市三重區仁華里仁愛街747號', '新北市', '20:00'),
  ('af0c4b14-d061-5caf-83b9-7bcc55a446d4', 'L咖啡廳 新北市立圖書館門市', '新北市板橋區華貴里貴興路139號B1-B3', '新北市', '17:00'),
  ('05fa390c-5b6f-5da4-ba8b-2e10d881fedc', 'L咖啡廳 新店京站門市', '新北市新店區福民里中央路157號', '新北市', '17:00'),
  ('6dba3bc9-0cc2-5014-8340-9c5275c0999a', 'L咖啡廳 新店佳瑪門市', '新北市新店區復興里建國路268號', '新北市', '21:00'),
  ('bf222dd4-1a84-5d32-96bc-75640c7cbf6f', 'L咖啡廳 新店大央北門市', '新北市新店區央北二路403號', '新北市', '17:00'),
  ('8a2d0127-a38e-50e4-8356-ce90bd12934a', 'L咖啡廳 新店央北門市', '新北市新店區央北一路102號', '新北市', '17:00'),
  ('c12e16b3-15ad-5805-8df5-9e7360863966', 'L咖啡廳 新店安康門市', '新北市新店區公崙里安康路二段95號', '新北市', '19:00'),
  ('27faa6c3-37e5-5790-8c96-10a12ebdccef', 'L咖啡廳 新店建國門市', '新北市新店區建國里中正路244-2號', '新北市', '17:30'),
  ('86f0c169-a379-5afb-8a89-5044d444df7c', 'L咖啡廳 新店矽谷門市', '新北市新店區復興里北新路三段213號1號', '新北市', '18:00'),
  ('3ba84ed8-2ddd-5dee-942b-5af6af1dfc27', 'L咖啡廳 新店耕莘門市', '新北市新店區百和里中正路368號', '新北市', '21:30'),
  ('3c715c01-c793-5e41-80d2-bd300af0c334', 'L咖啡廳 新店裕隆城門市', '新北市新店區中興路三段70號五樓', '新北市', '21:30'),
  ('574cdcbb-4b87-5e09-b918-19ee7f533184', 'L咖啡廳 新板傑仕堡門市', '新北市板橋區介壽里縣民大道二段277號', '新北市', '20:00'),
  ('4a32f897-5629-59bb-93d3-ba9b905da580', 'L咖啡廳 新板市府店', '新北市板橋區福丘里新民街43號1樓', '新北市', '20:00'),
  ('5ad1fbb9-d083-55d1-9407-2bc9585c5037', 'L咖啡廳 新板特區門市', '新北市板橋區深丘里區運路105號', '新北市', '21:00'),
  ('29139a2e-1571-5066-8b94-787c8c8e0408', 'L咖啡廳 新海直營門市', '新北市板橋區新翠里雨農路58號', '新北市', '21:00'),
  ('5f5814ae-b1f7-5859-a15b-097796dd13ce', 'L咖啡廳 新莊中原門市', '新北市新莊區頭前里中原東路127號', '新北市', '18:00'),
  ('c39d4f42-7ebd-5b69-9b23-0c0914f1e304', 'L咖啡廳 新莊中悅門市', '新北市新莊區中原里中原路558號', '新北市', '18:00'),
  ('f80b2fd9-b563-53b2-9855-ce69a601fa76', 'L咖啡廳 新莊中正旗艦門市', '新北市新莊區文衡里中正路285號', '新北市', '21:00'),
  ('359ad137-8515-5a4a-a7cd-6c5f8421292b', 'L咖啡廳 新莊中正門市', '新北市新莊區裕民里中正路879-1號1樓', '新北市', '16:30'),
  ('d6aebca9-9f1b-5d02-8f84-8bff8e1ce6bd', 'L咖啡廳 新莊嘉軒門市', '新北市新莊區昌平里新北大道三段79號', '新北市', '16:00'),
  ('46a96aea-5685-51cb-bded-6ed21ef7cecc', 'L咖啡廳 新莊宏匯思源店', '新北市新莊區福基里思源路553號', '新北市', '17:00'),
  ('a0e8af17-11fb-50b5-ba8c-1984082aea5f', 'L咖啡廳 新莊昌隆門市', '新北市新莊區昌平里昌平街46號', '新北市', '19:00'),
  ('79d10c20-f6f8-56ef-8490-da1cd710f62c', 'L咖啡廳 新莊立信店', '新北市新莊區立廷里立信三街12巷18號', '新北市', '17:00'),
  ('081ff20a-ef6a-5f79-81cf-6ce030e4df8c', 'L咖啡廳 板橋三民門市', '新北市板橋區長壽里三民路二段141號', '新北市', '21:00'),
  ('cf1df68b-0754-5bac-89a4-932b3ddc3fda', 'L咖啡廳 板橋中正門市', '新北市板橋區社後里中正路237號', '新北市', '20:00'),
  ('4b7dd464-acd1-5ec3-b9ea-a996c004416d', 'L咖啡廳 板橋國光店', '新北市板橋區公舘里國光路189-5號', '新北市', '18:00'),
  ('4197dcc2-bd79-5929-b7a7-67dc34ea0c1b', 'L咖啡廳 板橋文化門市', '新北市板橋區忠誠里文化路一段309之37號309之37號', '新北市', '20:00'),
  ('a65a7ad1-1a82-579b-aaad-cbc64c3cdb53', 'L咖啡廳 板橋新埔門市', '新北市板橋區新埔里民生路三段21號1樓', '新北市', '21:00'),
  ('2ffe86fc-5e40-526b-9bda-eda581d5a25c', 'L咖啡廳 板橋江子翠門市', '新北市板橋區柏翠里文化路二段367號', '新北市', '21:00'),
  ('d8afe29d-fa82-5327-9b5d-eb011d2c237c', 'L咖啡廳 板橋環球門市', '新北市板橋區新民里縣民大道二段7號B1', '新北市', '22:00'),
  ('72d5d6df-2fb1-5cba-942c-93620e0ec81a', 'L咖啡廳 板橋莊敬門市', '新北市板橋區忠翠里莊敬路41號', '新北市', '21:00'),
  ('58b399c0-4d67-57b5-afa7-9fac4e01e6c3', 'L咖啡廳 林口影視店', '新北市林口區湖南里信義路162號1樓', '新北市', '17:00'),
  ('96649c3d-6025-53ee-9162-e140f97483d5', 'L咖啡廳 林口文三門市', '新北市林口區湖南里文化三路二段217-1號', '新北市', '20:00'),
  ('ed94364e-1067-5366-a4a5-39b0c9dd0ee2', 'L咖啡廳 林口高中門市', '新北市林口區西林里仁愛路二段188、190號', '新北市', '20:30'),
  ('97bbf76c-a6e7-57b3-9bd3-2efef1f0388a', 'L咖啡廳 樹林中山店', '新北市樹林區樹西里中山路一段115號', '新北市', '15:30'),
  ('bcbc6188-514c-5c41-a065-43efff862088', 'L咖啡廳 永和仁愛店', '新北市永和區仁愛里仁愛路110號', '新北市', '20:00'),
  ('69077579-7099-5ed2-9ecf-63548284e383', 'L咖啡廳 永和捷運門市', '新北市永和區保安里仁愛路311號', '新北市', '19:00'),
  ('da332b5f-a380-526a-a5f5-91f1282ce2af', 'L咖啡廳 永和智光店', '新北市永和區智光里中正路136號', '新北市', '20:00'),
  ('f50ff8e9-a107-5977-bb8b-ff3e5ee869d1', 'L咖啡廳 汐止中興門市', '新北市汐止區中興里中興路226號', '新北市', '16:30'),
  ('8c386508-e9b8-5901-87d9-043e80699227', 'L咖啡廳 汐止夢想社區門市', '新北市汐止區湖光里民族二街100號', '新北市', '19:00'),
  ('3d6e30a1-7158-5bde-a8d4-459b1aef5424', 'L咖啡廳 汐止大同門市', '新北市汐止區大同里大同路二段312巷18號', '新北市', '21:00'),
  ('2906892f-4c6a-5c45-9484-aaeef42240b5', 'L咖啡廳 汐止店', '新北市汐止區復興里新台五路一段183號', '新北市', '21:00'),
  ('2ab3937e-567f-50c6-ac98-9d418d8e2b1a', 'L咖啡廳 汐止建成直營門市', '新北市汐止區建成里建成路60號', '新北市', '19:00'),
  ('7756809b-1b12-54f9-9477-00c75f901896', 'L咖啡廳 汐止東科門市', '新北市汐止區文化里新台五路一段96號', '新北市', '18:00'),
  ('7a37fdce-9391-53bf-b2e3-a9206ab2697a', 'L咖啡廳 汐科車站店', '新北市汐止區大同路二段182號', '新北市', '21:00'),
  ('836ceb3a-0500-5a9f-928d-ce13118fa80a', 'L咖啡廳 汐科門市', '新北市汐止區文化里新台五路一段75號B1', '新北市', '18:00'),
  ('f86e9441-6123-5026-9f37-18ee6c0e87e6', 'L咖啡廳 沙崙門市', '新北市淡水區大庄里沙崙路137號', '新北市', '19:00'),
  ('103e4797-053a-524b-8703-868313b9e850', 'L咖啡廳 泰山十八甲門市', '新北市泰山區全興里仁愛路122號', '新北市', '18:00'),
  ('17b8ae04-f509-5838-959e-0f9d40e67751', 'L咖啡廳 淡水捷運門市', '新北市淡水區幸福里中正路1號', '新北市', '21:00'),
  ('e37361d9-af7c-55a5-ab43-d9ed15eea7a6', 'L咖啡廳 淡水新市直營門市', '新北市淡水區北投里新市一路三段100號', '新北市', '20:00'),
  ('0fe6a530-e261-5b98-8b0f-d18687bd6e06', 'L咖啡廳 淡水水源門市', '新北市淡水區中興里水源街一段91號', '新北市', '19:00'),
  ('6b12f12f-6f47-5459-877e-c6cf0de26b25', 'L咖啡廳 淡水滬尾門市', '新北市淡水區文化里中正路一段2號2號樓(L102櫃', '新北市', '21:00'),
  ('b48af078-6fc2-58c5-bfe0-02c959c09bdc', 'L咖啡廳 淡水竹圍門市', '新北市淡水區竹圍里民權路38號', '新北市', '19:30'),
  ('0aaecc89-8d57-5768-a26a-a6e1e32dfa8b', 'L咖啡廳 深坑門市', '新北市深坑區萬福里北深路三段204號', '新北市', '19:00'),
  ('0b7d0ae9-ce1d-5a4c-a46b-fd207124886f', 'L咖啡廳 瑞金店', '新北市瑞芳區龍興里明燈路三段65號', '新北市', '21:00'),
  ('360bb194-8bba-5554-a818-5d949d9353e0', 'L咖啡廳 聯合報大樓門市', '新北市汐止區樟樹里大同路一段369號', '新北市', '17:00'),
  ('fa998b0a-5b05-5792-88fb-59962ea3f028', 'L咖啡廳 華城門市_新店中正路', '新北市新店區忠孝里中正路696號', '新北市', '18:00'),
  ('3739bbd6-2535-5907-9f36-33fcbaccce35', 'L咖啡廳 蘆洲佳瑪門市', '新北市蘆洲區中路里九芎街90巷27號1樓', '新北市', '21:00'),
  ('e6d7a87f-0451-54a2-a241-820d06322b0a', 'L咖啡廳 蘆洲民族門市', '新北市蘆洲區水河里民族路366號', '新北市', '19:00'),
  ('ce055276-ce13-55eb-ad35-f1b12ec48d56', 'L咖啡廳 蘆洲湧蓮門市', '新北市蘆洲區得勝里中正路78號', '新北市', '19:00'),
  ('ae02eafb-846b-5dee-83e3-7272d569fc28', 'L咖啡廳 蘆洲長榮門市', '新北市蘆洲區正義里長榮路412號', '新北市', '21:00'),
  ('0851680f-9668-5318-af97-6b54f88d7c62', 'L咖啡廳 輔大烘豆概念門市', '新北市新莊區福營里建國一路55號', '新北市', '21:00'),
  ('aed13a3a-6b5e-5ad9-aca6-c5a16d16de10', 'L咖啡廳 金城延和門市', '新北市土城區延祿里金城路三段195號', '新北市', '20:30'),
  ('53f236d3-c80c-59bf-af98-6e138883616a', 'L咖啡廳 雙和圓通店', '新北市中和區德行里圓通路295-2號', '新北市', '17:00'),
  ('0d6b52fc-4d61-52a0-ae58-a32273a0ac4e', 'L咖啡廳 交通大學校區門市', '新竹市東區光明里大學路1001號', '新竹市', '21:00'),
  ('df22227d-b970-5a7b-b6ae-864d0e2fd5a3', 'L咖啡廳 台積電8廠門市', '新竹市東區科園里力行路25號', '新竹市', '19:00'),
  ('4b662b62-6ea2-55e4-aa63-5735f327948c', 'L咖啡廳 新竹伊普索門市', '新竹市東區埔頂里公道五路二段111號', '新竹市', '17:00'),
  ('f2129626-5e31-5e45-8d53-9f40a833707c', 'L咖啡廳 新竹兒童馬偕門市', '新竹市東區建功二路28號1樓', '新竹市', '21:00'),
  ('ac18c68e-f855-5ccf-938b-8db8df78452a', 'L咖啡廳 新竹公園氣象站門市', '新竹市東區東山里公園路133號', '新竹市', '17:00'),
  ('217ab7ea-237a-5a99-9cc9-1641a5a660b4', 'L咖啡廳 新竹巨城門市', '新竹市東區復中里民生路99號', '新竹市', '21:00'),
  ('a3af41fc-6b01-52fc-80ff-ea30aaa1283c', 'L咖啡廳 新竹市府門市', '新竹市北區水田里北大路162號', '新竹市', '22:00'),
  ('dbe4e9fd-e250-55dd-a300-7933f89dfcd7', 'L咖啡廳 新竹建中店', '新竹市東區武功里建中路71號', '新竹市', '17:00'),
  ('dccd055e-766b-5232-8edb-eb2e4b182b99', 'L咖啡廳 新竹站前店', '新竹市東區榮光里中正路2號', '新竹市', '22:00'),
  ('e1d5ab32-cbc7-5d7b-aa8b-f5b004040fe8', 'L咖啡廳 新竹綠光門市', '新竹市東區東園里中華路一段426號', '新竹市', '19:00'),
  ('b0a00ac8-11d1-5bda-b0e7-74b6e5354978', 'L咖啡廳 新竹聯發科門市', '新竹市東區科園里力行三路11號', '新竹市', '19:30'),
  ('79c5e500-fabf-548d-a8ec-2e1fa0c16260', 'L咖啡廳 新竹遠百店', '新竹市東區新竹西大路360號1-3樓', '新竹市', '21:00'),
  ('23217a4d-71f0-5598-a756-f3df8e1282e8', 'L咖啡廳 新竹金山門市', '新竹市東區金山里金山六街33號1樓', '新竹市', '18:00'),
  ('4cae5001-065f-5e43-b291-6c2e88ea6264', 'L咖啡廳 新竹關新店', '新竹市東區關新里關新路158號', '新竹市', '21:30'),
  ('63e17328-34b9-54a3-bcce-41e0419a770c', 'L咖啡廳 新竹食品門市', '新竹市東區食品路63號', '新竹市', '17:00'),
  ('77dce5fa-cd79-5959-812f-6decd6a7c5e5', 'L咖啡廳 清大圖書館門市', '新竹市東區光明里光復路二段101號清大圖書館 旺宏館', '新竹市', '21:00'),
  ('973de940-5135-5490-844a-17aed71f7969', 'L咖啡廳 六家文興店', '新竹縣竹北市東平里文興路二段96號', '新竹縣', '19:30'),
  ('cd898f5f-9eaf-507c-ac27-873809dbd5f6', 'L咖啡廳 台元聯發科門市', '新竹縣竹北市竹北里台元街26號3樓之3', '新竹縣', '19:00'),
  ('3dc31559-bcd8-5126-b123-89bd017dbb24', 'L咖啡廳 台大新竹生醫門市', '新竹縣竹北市生醫路一段2號竹北臺大生醫美食街', '新竹縣', '18:00'),
  ('e94b6944-9c70-54c2-b8a6-c1ef70a743e4', 'L咖啡廳 台積電十二廠六期門市', '新竹縣寶山鄉大崎村園區二路166號', '新竹縣', '21:00'),
  ('95c08db8-6245-5bb8-9782-32c5747c8ec3', 'L咖啡廳 台積電十二廠八期門市', '新竹縣寶山鄉科環路168號', '新竹縣', '19:00'),
  ('5673045a-56e1-5248-8fc5-066b8c136b21', 'L咖啡廳 國道湖口門市', '新竹縣湖口鄉鳳山村國強街1巷8號', '新竹縣', '21:00'),
  ('f25681ea-b56d-5946-967f-df0bc9321981', 'L咖啡廳 新普科技門市', '新竹縣湖口鄉湖口村八德路二段656號1F', '新竹縣', '19:00'),
  ('77b15720-425a-5db8-bcd7-c226df2bc447', 'L咖啡廳 新竹力成門市', '新竹縣湖口鄉自強路16號6樓', '新竹縣', '18:00'),
  ('e5ffb77b-4990-56cc-bb46-d7ce8fa2c847', 'L咖啡廳 新豐鑫豐門市', '新竹縣新豐鄉山崎村建興路一段155號', '新竹縣', '17:00'),
  ('4fc1603a-f27d-5d41-b2dc-2a4336ddfde4', 'L咖啡廳 湖口站前門市', '新竹縣湖口鄉仁勢村中山路二段176號', '新竹縣', '17:30'),
  ('8b134400-5778-5e69-8b70-43cd8ee0b3f0', 'L咖啡廳 竹北光明門市', '新竹縣竹北市文化里光明一路196號', '新竹縣', '17:00'),
  ('95ff0493-5ef2-50e3-b870-fee5fb636ebb', 'L咖啡廳 竹北博愛店', '新竹縣竹北市北崙里博愛街239號', '新竹縣', '17:00'),
  ('36f47d68-ca39-57d8-99ed-1f2949aa1e04', 'L咖啡廳 竹北嘉豐門市', '新竹縣竹北市中興里嘉豐一街33號', '新竹縣', '19:00'),
  ('45013986-d838-5c29-b4eb-c82166dfd03f', 'L咖啡廳 竹北婦幼館門市', '新竹縣竹北市竹北里縣政二路247號', '新竹縣', '18:00'),
  ('a3a74610-6fcb-5b0d-b352-82385a5b9676', 'L咖啡廳 竹北成功門市', '新竹縣竹北市鹿場里成功五街76號', '新竹縣', '20:00'),
  ('b1bb52fa-ff93-570f-83d3-86bc9ee7ff56', 'L咖啡廳 竹北昌益門市', '新竹縣竹北市環科一路11號 (5D1號', '新竹縣', '19:00'),
  ('b7fddbe9-2441-569f-b8bf-ee9dc9917cfb', 'L咖啡廳 竹北東元店', '新竹縣竹北市斗崙里縣政二路55號', '新竹縣', '17:00'),
  ('a1176331-da63-50ba-bc6e-dbaf18c26eff', 'L咖啡廳 竹北縣政門市', '新竹縣竹北市北崙里縣政九路153號', '新竹縣', '17:00'),
  ('1977a122-bdcf-55d1-83bd-37d2c7a65b0a', 'L咖啡廳 竹北莊敬門市', '新竹縣竹北市十興里莊敬五街38號', '新竹縣', '20:00'),
  ('ec219ec1-1850-5627-9357-2a69dd9c109f', 'L咖啡廳 竹東站前門市', '新竹縣竹東鎮仁愛里北興路二段3號', '新竹縣', '20:00'),
  ('4d01c412-87dd-5e53-b956-d10cf0e248f6', 'L咖啡廳 竹東長春路', '新竹縣竹東鎮榮華里長春路三段196號', '新竹縣', '17:00'),
  ('144cd136-7d34-5aa7-9a77-bb136fc5ddb0', 'L咖啡廳 緯創總部門市', '新竹縣竹北市竹北里智慧二路1號B1', '新竹縣', '20:00'),
  ('00922694-766d-5679-a5d0-317b43bee954', 'L咖啡廳 中原大學門市', '桃園市中壢區普忠里中北路200號中原大學(活動中心1F', '桃園市', '20:00'),
  ('5582b026-3418-5855-ac4a-b9c4f1479a0e', 'L咖啡廳 中壢太平洋門市', '桃園市中壢區金華里元化路303號', '桃園市', '20:00'),
  ('3cc8d98b-b071-581c-bf0c-a8a67de65a0d', 'L咖啡廳 中壢中華門市', '桃園市中壢區中華路二段501號', '桃園市', '21:00'),
  ('99778f0e-728b-53cc-a0cb-f773abdab7a7', 'L咖啡廳 中壢南園店', '桃園市中壢區永福里南園二路81號', '桃園市', '19:00'),
  ('8b60209a-ce10-5659-9a7f-435c846c770a', 'L咖啡廳 中壢復興門市', '桃園市中壢區中央里復興路17號', '桃園市', '22:00'),
  ('f171b060-93f4-55fe-84ca-2f497634e707', 'L咖啡廳 中壢環中門市', '桃園市中壢區自信里環中東路234號', '桃園市', '17:00'),
  ('f70d4fdc-0474-5356-b3bb-5fd3bda11714', 'L咖啡廳 中央大學門市', '桃園市中壢區中大路300號人文社會科學大樓一樓113室', '桃園市', '17:30'),
  ('34103bd5-5441-517e-b245-0df2e6cbdc52', 'L咖啡廳 元智大學門市', '桃園市中壢區永豐里遠東路135號元智五館', '桃園市', '20:00'),
  ('7eca815d-f5b4-5e6d-9c3b-f2d895950d7c', 'L咖啡廳 內壢忠孝門市', '桃園市中壢區中原里忠孝路83號', '桃園市', '17:00'),
  ('f7846b75-8ef7-503c-a991-cac7e36ef205', 'L咖啡廳 八德國民運動中心門市', '桃園市八德區廣隆里廣福路230號', '桃園市', '20:00'),
  ('af45a804-8e2f-5ebf-a2d6-0026806e80b0', 'L咖啡廳 八德廣豐門市', '桃園市八德區大智里大智路102號', '桃園市', '19:30'),
  ('31cd3988-3a93-523d-950a-6d5c9f4f3348', 'L咖啡廳 八德建德門市', '桃園市八德區興中里建德路188號', '桃園市', '18:00'),
  ('a7edf733-c643-552c-b6b9-1ee910ee9d48', 'L咖啡廳 八德興豐門市', '桃園市八德區瑞興里興豐路416號', '桃園市', '21:00'),
  ('735ef028-b1c5-56cd-8a6f-2db533180418', 'L咖啡廳 大全聯青埔門市', '桃園市中壢區青埔里高鐵站前東路一段1號1樓', '桃園市', '21:30'),
  ('f835d3fa-38cb-597b-9e3e-f28b564eb16f', 'L咖啡廳 大溪慈湖門市', '桃園市大溪區福仁里慈湖路22號', '桃園市', '20:00'),
  ('53cab838-42bd-5016-903d-00e313dd7130', 'L咖啡廳 大溪英業達門市', '桃園市大溪區南興里仁和路二段349號', '桃園市', '18:30'),
  ('b0cffdff-b66d-55a9-8154-347298bde9ab', 'L咖啡廳 小檜溪門市', '桃園市桃園區青溪二路75號', '桃園市', '18:00'),
  ('e277f6a2-e11c-5e54-a237-d15132c19958', 'L咖啡廳 平鎮文化門市', '桃園市平鎮區復興里文化街25號', '桃園市', '19:00'),
  ('ec094c8c-cac0-5abf-bd7f-f982be172f3d', 'L咖啡廳 智醫康寓門市', '桃園市桃園區民生路107號', '桃園市', '19:00'),
  ('6cd082aa-ea89-5f07-bf33-8f3503e0e871', 'L咖啡廳 林口文興店', '桃園市龜山區大湖里文興路108號', '桃園市', '17:00'),
  ('f9ee591a-7002-5698-9b3e-571d59215f46', 'L咖啡廳 桃園中正門市', '桃園市桃園區文化里中正路103號', '桃園市', '21:00'),
  ('79cecbbc-8205-5e9d-90ec-7547e7577b0a', 'L咖啡廳 桃園中路門市', '桃園市桃園區中正里正光路181號', '桃園市', '18:30'),
  ('d3df8800-527f-55bd-bf1c-67a1e2e0d9f7', 'L咖啡廳 桃園南崁店', '桃園市蘆竹區錦中里南崁路290號', '桃園市', '19:00'),
  ('1e69625e-f3fa-51da-85d2-82d6b745ff89', 'L咖啡廳 桃園台茂門市', '桃園市蘆竹區錦中里南崁路一段112號6F', '桃園市', '21:30'),
  ('e916e1da-a64d-5559-9547-c4f60e9c1cf7', 'L咖啡廳 桃園國聖店', '桃園市桃園區中聖里國聖一街2號', '桃園市', '19:00'),
  ('79a04d6f-e898-5cc7-811b-f3fbd39a72c1', 'L咖啡廳 桃園大有店', '桃園市桃園區大有路366號', '桃園市', '18:00'),
  ('bfedb0b6-2541-5e1d-9624-06d147093fb2', 'L咖啡廳 桃園大湳門市', '桃園市八德區大慶里廣福路20巷54號', '桃園市', '17:00'),
  ('d8817a79-321c-5a56-9baa-a8f25808b184', 'L咖啡廳 桃園大竹店', '桃園市蘆竹區上竹里大竹路440號', '桃園市', '17:00'),
  ('819ea696-8d53-5950-923b-c0ef1165172e', 'L咖啡廳 桃園大興門市', '桃園市桃園區經國里大興西路一段179-1號', '桃園市', '18:00'),
  ('4bd67548-2fd4-59fe-974a-237cb7a287b2', 'L咖啡廳 桃園大觀門市', '桃園市觀音區草漯里大觀路二段180號', '桃園市', '19:00'),
  ('bafadd79-63a7-53e7-a3d6-23a863d07a25', 'L咖啡廳 桃園縣府門市', '桃園市桃園區光興里中山路426號', '桃園市', '17:00'),
  ('0547f735-bbab-5141-9312-3d738da31f6a', 'L咖啡廳 桃園莊敬店', '桃園市桃園區北埔里莊敬路二段47號', '桃園市', '16:30'),
  ('bb4040c3-ba0e-558f-a05b-f1a508243ead', 'L咖啡廳 桃園青溪門市', '桃園市桃園區成功里中山東路108號', '桃園市', '21:00'),
  ('22b7cf12-14e2-566b-9a32-ca249db153d0', 'L咖啡廳 桃鶯門市', '桃園市桃園區大樹里桃鶯路168-1號', '桃園市', '18:00'),
  ('b0255ce1-07d5-5d3e-803f-e13b10b3b147', 'L咖啡廳 楊梅站前門市', '桃園市楊梅區楊梅里大成路165號', '桃園市', '20:00'),
  ('d0ba3ae0-e7c5-55c0-9630-0b08ec03ad1f', 'L咖啡廳 環球青埔門市', '桃園市中壢區芝芭里高鐵南路二段352號', '桃園市', '21:30'),
  ('ca2476fc-4563-5f2d-828e-2212270fe59a', 'L咖啡廳 環球林口門市', '桃園市龜山區公西里復興一路8號', '桃園市', '22:00'),
  ('58adc354-93e3-500d-a406-edd46758b451', 'L咖啡廳 蘆竹中山門市', '桃園市蘆竹區羊稠里中山路20號1樓', '桃園市', '21:00'),
  ('4a058cec-4c30-5fc0-9301-bb13c4b5d307', 'L咖啡廳 蘆竹南福店', '桃園市蘆竹區南興里南福街101號', '桃園市', '21:00'),
  ('7f86392e-b994-5ae2-a21a-178a49ddeaa6', 'L咖啡廳 部立桃園醫院門市', '桃園市桃園區龍山里中山路1492號', '桃園市', '17:00'),
  ('24192790-47e4-54b7-9339-91a8b1067234', 'L咖啡廳 銘傳龜山門市', '桃園市龜山區德明路5號', '桃園市', '18:00'),
  ('64e697a6-44a4-58ff-9685-172b59cfc5a4', 'L咖啡廳 長庚大學門市', '桃園市龜山區文青里文化一路259號學生活動中心1F', '桃園市', '19:00'),
  ('d02db977-2896-5f15-8ada-a138e1ddc3b5', 'L咖啡廳 青埔明日門市', '桃園市中壢區芝芭里領航南路一段73號', '桃園市', '15:50'),
  ('56e4e9b2-4d43-57b3-93cf-4631fc6ca0b0', 'L咖啡廳 龍潭北龍店', '桃園市龍潭區中山里北龍路266號', '桃園市', '21:00'),
  ('402061c1-9512-5d54-bb02-a3ccb83596e0', 'L咖啡廳 龍科友達門市', '桃園市龍潭區龍科街228號', '桃園市', '18:00'),
  ('d2c6bbda-1bdc-5f6a-b9d9-dfe850e272f1', 'L咖啡廳 龜山中興門市', '桃園市龜山區龜山里中興路一段37號', '桃園市', '17:00'),
  ('ee88a5d6-b445-5c51-ad7a-41d0ca925ef2', 'L咖啡廳 龜山文青門市', '桃園市龜山區文青里文青路199號', '桃園市', '20:00'),
  ('162aefcc-3d46-55a8-a5a5-9d317c1868a3', 'L咖啡廳 澎湖馬公店', '澎湖縣馬公市中央里仁愛路77號', '澎湖縣', '22:00'),
  ('901aaeed-2778-5fcf-94be-96976c0aebeb', 'L咖啡廳 中教大門市', '臺中市西區安龍里五權路61號', '臺中市', '21:00'),
  ('d4b0aaa3-014d-5fc8-9230-d88f5bcedaf3', 'L咖啡廳 中科門市', '臺中市西屯區福林里福科路579號', '臺中市', '21:00'),
  ('2e3f6985-23d9-57a8-9018-5cc8a9c6138d', 'L咖啡廳 亞大醫院門市', '臺中市霧峰區南柳里福新路222號號 B1', '臺中市', '17:30'),
  ('446b6be9-cdc9-5a71-b19d-5bd8e4e13a3b', 'L咖啡廳 亞洲大學店', '臺中市霧峰區南柳里柳豐路500號', '臺中市', '16:00'),
  ('5fd9aad6-5212-5960-8510-3af74340dbc8', 'L咖啡廳 健行門市', '臺中市北區邱厝里健行路391號', '臺中市', '21:00'),
  ('b502a514-6c2d-5f95-9bef-ba0405b4c84c', 'L咖啡廳 北勢東門市', '臺中市沙鹿區晉江里北勢東路333號', '臺中市', '20:00'),
  ('59d5ff64-04d0-58cf-9293-c3ba8e8ca300', 'L咖啡廳 十甲東門市', '臺中市東區東英里十甲東路566號', '臺中市', '19:00'),
  ('9d9781e7-a692-5024-ad53-ee36bf8d098f', 'L咖啡廳 台中中清門市', '臺中市北區賴明里中清路一段712號', '臺中市', '21:00'),
  ('272246fb-f073-5e9f-ae02-4264a4f85ab7', 'L咖啡廳 台中勤益科大門市', '臺中市太平區勤益里中山路一段215巷35號工具機學院大樓', '臺中市', '18:00'),
  ('7e7e98ab-561d-54c3-aee6-ef70f0c771f9', 'L咖啡廳 台中博館門市', '臺中市北區博館ㄧ街19號', '臺中市', '20:00'),
  ('cc3f91ff-931d-5b03-9d89-0c0e0b3480b7', 'L咖啡廳 台中大墩店', '臺中市南屯區溝墘里大墩路806號', '臺中市', '18:30'),
  ('5ba7497e-15f4-500a-8abb-f54231791b76', 'L咖啡廳 台中大雅門市', '臺中市大雅區上雅里學府路459號', '臺中市', '18:00'),
  ('f81a90a9-1b90-55b7-8950-879c31351b8f', 'L咖啡廳 台中德富門市', '臺中市南區樹德里德富路30號', '臺中市', '21:00'),
  ('f3880a28-9a4a-5575-af63-fcd73775a732', 'L咖啡廳 台中文心門市', '臺中市北區賴興里文心路四段194號', '臺中市', '19:30'),
  ('a387a6e1-1d0e-5c8b-b4af-e42a9a13fa04', 'L咖啡廳 台中景賢門市', '臺中市北屯區廍子里景賢路232號1樓', '臺中市', '16:00'),
  ('5c3168b7-5077-5d1b-ae04-3e00845827db', 'L咖啡廳 台中民權門市', '臺中市中區繼光里民權路60號', '臺中市', '21:00'),
  ('43418bc0-4c73-551e-b936-700c9ca64e0e', 'L咖啡廳 台中漢口門市', '臺中市西屯區漢口路二段110-7號', '臺中市', '20:00'),
  ('d469227e-e8ac-5f70-8831-7beffaf31beb', 'L咖啡廳 台中漢翔門市', '臺中市西屯區西平里福星北路50號', '臺中市', '21:00'),
  ('e3bb68b0-567d-5800-839a-393b61c2413b', 'L咖啡廳 台中科大門市', '臺中市北區錦平里中華路二段120之3號', '臺中市', '22:00'),
  ('fcb23295-7136-5a06-8d0b-65be43cbcc74', 'L咖啡廳 台中精密園區門市', '臺中市南屯區文山里精科路112號', '臺中市', '17:00'),
  ('694bc178-38cb-506d-a346-87f5cd6a8f1a', 'L咖啡廳 台中高鐵門市', '臺中市烏日區湖日里站區二路8號', '臺中市', '22:30'),
  ('1c0b80a8-abea-5d0e-a00c-b30a6dd6d686', 'L咖啡廳 台中黎明門市', '臺中市南屯區黎明路二段454號', '臺中市', '21:00'),
  ('eafabf6d-7765-56b9-9855-2c7ecb8a557f', 'L咖啡廳 大墩向心門市', '臺中市南屯區大墩路301號', '臺中市', '20:00'),
  ('c24f9b52-614a-583e-b103-520b490f310a', 'L咖啡廳 大甲鎮瀾店', '臺中市大甲區順天里育德路21號', '臺中市', '20:00'),
  ('f134efca-f827-5997-8141-b61e3c943e33', 'L咖啡廳 大里國光門市', '臺中市大里區新里里國光路二段147號1樓', '臺中市', '21:30'),
  ('9a78513c-5411-5c83-b26b-6eb02dcaa2f6', 'L咖啡廳 大里永隆門市', '臺中市大里區永隆路35號', '臺中市', '19:00'),
  ('6d1ad810-6893-5fc9-9d87-af063e842506', 'L咖啡廳 太平中山門市', '臺中市太平區新高里中山路四段31號', '臺中市', '20:00'),
  ('aaa67659-79e5-55bc-b462-03277f555106', 'L咖啡廳 太平育賢門市', '臺中市太平區新高里育賢路265號', '臺中市', '18:30'),
  ('3d055066-1796-5e58-bc07-08a0eb97f6fd', 'L咖啡廳 崇德直營門市', '臺中市北屯區仁和里崇德路三段181號', '臺中市', '21:00'),
  ('7a59294d-7892-52a5-9c03-5cf6910acf0c', 'L咖啡廳 弘光科大門市', '臺中市沙鹿區台灣大道六段1018號生活應用大樓B1', '臺中市', '18:00'),
  ('84350c95-92a1-541c-b044-978b06ededa0', 'L咖啡廳 文心一店', '臺中市南屯區文心路一段376號', '臺中市', '21:30'),
  ('c3b74db4-def9-5dfc-9f3b-81942a80e28a', 'L咖啡廳 文心森林公園門市', '臺中市南屯區田心里惠文路525、527號', '臺中市', '19:00'),
  ('7d22de30-9581-5e8d-9c93-e7ec795f3882', 'L咖啡廳 東山和順門市', '臺中市北屯區和平里東山路一段318-1號', '臺中市', '17:45'),
  ('86acca25-ab3a-541b-b34a-b6102764a5f6', 'L咖啡廳 東海大學門市', '臺中市西屯區台灣大道四段1727號室407 M161室商學大樓東海大學', '臺中市', '20:30'),
  ('26363d6c-588d-54ac-9e5e-401bea6a2b72', 'L咖啡廳 東海東園門市', '臺中市龍井區新東里台灣大道五段3巷62弄16號', '臺中市', '20:00'),
  ('acb01032-fe52-5788-8a26-187b6cd0e89d', 'L咖啡廳 沙鹿靜宜門市', '臺中市沙鹿區北勢里英才路102號', '臺中市', '17:00'),
  ('91625a53-8373-5925-b24c-d7f90bd31bcf', 'L咖啡廳 漢口崇德門市', '臺中市北屯區頂厝里漢口路四段316號', '臺中市', '20:00'),
  ('98454371-334d-5687-8cb8-7f2aaecef860', 'L咖啡廳 潭子勝利門市', '臺中市潭子區勝利路246號一樓', '臺中市', '19:30'),
  ('0aea8352-3307-552a-8c6d-115fa6e4349e', 'L咖啡廳 美村直營門市', '臺中市西區忠明里美村路一段103號', '臺中市', '21:00'),
  ('e758094b-29f6-5331-9318-96029ffa42f9', 'L咖啡廳 興大門市', '臺中市南區積善里興大路145號', '臺中市', '18:00'),
  ('826e739f-ce12-5a06-883b-693aefd685fa', 'L咖啡廳 葳格軍福門市', '臺中市北屯區軍功里松竹五路二段228號', '臺中市', '17:30'),
  ('52cbadee-caa1-577f-b35a-6feb0028bd01', 'L咖啡廳 豐原三民門市', '臺中市豐原區豐榮里三民路192號', '臺中市', '21:00'),
  ('0ac7af60-c3b0-59dd-864c-f7e2610fd83a', 'L咖啡廳 豐原圓環店', '臺中市豐原區圓環北路一段338號1、2樓', '臺中市', '16:00'),
  ('fd7f3a9f-fa50-5a19-9afb-d2fc36e182e6', 'L咖啡廳 豐邑商旅門市', '臺中市西屯區上石里西屯路二段275-2號一樓', '臺中市', '17:00'),
  ('19619ff6-1140-558c-a855-bbb2d29ab7f4', 'L咖啡廳 逢甲大學門市', '臺中市西屯區鵬程里文華100號圖書館旁1F', '臺中市', '16:30'),
  ('4c18339e-89ae-51e5-9389-3b8086a8f13a', 'L咖啡廳 霧峰樹仁門市', '臺中市霧峰區本堂里樹仁路52號', '臺中市', '20:00'),
  ('447c4bd8-5a8a-5f67-aa41-b522b0f87b9b', 'L咖啡廳 靜宜大學門市', '臺中市沙鹿區晉江里台灣大道七段200號至善美食廣場2樓', '臺中市', '18:00'),
  ('52f5b2a8-3018-5e2b-8eab-721d65839480', 'L咖啡廳 麗寶休息站門市', '臺中市后里區月眉里福容路8號', '臺中市', '17:00'),
  ('fb6bb98f-1c1e-5fef-a7b4-de703303c03c', 'L咖啡廳 麗寶大廳門市', '臺中市后里區月眉里福容路88號', '臺中市', '17:00'),
  ('d4a2818f-d019-529f-80b8-aef26e5e6c28', 'L咖啡廳 民權成功門市', '臺北市內湖區寶湖里民權東路六段117-1號', '臺北市', '17:00'),
  ('43342d1b-1663-532c-ade3-b2779773885d', 'L咖啡廳 內湖三民門市', '臺北市內湖區湖元里民權東路六段72號', '臺北市', '18:00'),
  ('66ad9669-763d-5409-8b2c-ed875c0e70f3', 'L咖啡廳 外貿協會門市', '臺北市信義區西村里信義路五段1號', '臺北市', '20:00'),
  ('a3da0f37-12f8-58bd-837f-8163c6c86a0b', 'L咖啡廳 青少年育樂中心門市', '臺北市中正區東門里仁愛路一段17號1樓', '臺北市', '18:00'),
  ('05662aa0-4c76-512a-a051-36e1b399a9e4', 'L咖啡廳 中山國中門市', '臺北市中山區江山里錦州街436號', '臺北市', '18:00'),
  ('ac467565-03ce-59f9-a7f4-324319f16832', 'L咖啡廳 中山承德直營門市', '臺北市大同區光能里南京西路65號', '臺北市', '21:00'),
  ('05e855f8-f052-5b7b-87a4-3f2c21f030d9', 'L咖啡廳 中崙大全聯門市', '臺北市中山區埤頭里八德路二段306號B1', '臺北市', '20:00'),
  ('3e83d7a5-d654-5cbc-a372-36c70449530e', 'L咖啡廳 中研院門市', '臺北市南港區中研里研究院路二段128號', '臺北市', '19:00'),
  ('0ede2902-bd64-56de-b18e-00790a011f77', 'L咖啡廳 仁愛明曜門市', '臺北市大安區建倫里仁愛路四段151巷25號', '臺北市', '20:00'),
  ('778ad33c-ea60-5749-a635-bb6759cbf02a', 'L咖啡廳 信義吳興門市', '臺北市信義區中興里基隆路二段16號', '臺北市', '19:00'),
  ('043c1d4e-8394-593d-a2cc-ef6f1cec1928', 'L咖啡廳 信義敦南門市', '臺北市大安區義安里信義路四段116號', '臺北市', '16:30'),
  ('8c15b177-01d1-5c36-bcd4-3a591176121f', 'L咖啡廳 信義新生門市', '臺北市中正區新生南路一段130號', '臺北市', '19:00'),
  ('500adf95-eed0-5dfe-b966-5d95a72b74da', 'L咖啡廳 信義松仁店', '臺北市信義區六合里松仁路242號', '臺北市', '17:00'),
  ('e9cf1e5c-c1be-5e89-b9d8-7fe5b336f6d1', 'L咖啡廳 信義永春門市', '臺北市信義區國業里松山路562號', '臺北市', '17:00'),
  ('00cb8a2d-5530-5bc9-ad83-292f8fa9b1ab', 'L咖啡廳 信義逸仙門市', '臺北市信義區興隆里逸仙路50巷6號', '臺北市', '16:00'),
  ('79814f56-868c-54ab-b775-e7a6c5ea20d6', 'L咖啡廳 信陽直營門市', '臺北市中正區黎明里信陽街5號之2號', '臺北市', '20:00'),
  ('0a187806-db3b-51af-97c5-4fcfe3793e91', 'L咖啡廳 健安新城門市', '臺北市松山區自強里三民路29巷6號', '臺北市', '19:00'),
  ('0f9ba785-2c07-5a6f-b73b-142a922858c1', 'L咖啡廳 健康門市', '臺北市松山區中華里健康路9號', '臺北市', '21:00'),
  ('99ae8e3e-26a3-5881-9f75-8701f19641c6', 'L咖啡廳 光復南京門市', '臺北市松山區復勢里南京東路四段166號', '臺北市', '16:30'),
  ('4e734343-6943-515e-a835-1f00d0d45988', 'L咖啡廳 內湖購物中心門市', '臺北市內湖區內湖里成功路四段188號', '臺北市', '21:30'),
  ('7d0b492c-d7e0-5b5d-b21b-68c8ebac7680', 'L咖啡廳 內湖堤頂門市', '臺北市內湖區西湖里堤頂大道二段239號', '臺北市', '16:30'),
  ('2002c24b-296a-5185-990b-a30461fa212b', 'L咖啡廳 內湖成功直營店', '臺北市內湖區清白里成功路四段75號', '臺北市', '21:00'),
  ('092a5c72-c4cd-58fc-96cb-80024ac1f7ea', 'L咖啡廳 內湖文湖門市', '臺北市內湖區西安里文湖街37號', '臺北市', '19:00'),
  ('ee143dff-992f-5033-8d82-814cfa03948f', 'L咖啡廳 內湖新湖門市', '臺北市內湖區湖元里民善街88號', '臺北市', '21:00'),
  ('f8ece017-fd9e-513b-a28d-9c98ab5e4f00', 'L咖啡廳 內湖麗陽門市', '臺北市內湖區瑞光路517號', '臺北市', '16:30'),
  ('36ab4932-b6a2-5c04-a977-43609d3352e0', 'L咖啡廳 八德台安門市', '臺北市松山區中正里八德路二段429號', '臺北市', '20:30'),
  ('2fd0add0-7ecf-552b-95c1-b08df7780b93', 'L咖啡廳 六張犁門市', '臺北市大安區虎嘯里基隆路二段190-1號', '臺北市', '16:00'),
  ('21b8d59d-c0df-541e-a297-a1baecc71300', 'L咖啡廳 劍潭傑仕堡門市', '臺北市士林區後港里承德路四段250號', '臺北市', '17:00'),
  ('fae2b87a-31ce-57bc-b408-d6240934542c', 'L咖啡廳 劍潭承德店', '臺北市士林區承德里承德路四段53號', '臺北市', '20:00'),
  ('a23cb1c7-dd44-5b19-b3dd-caa023b6cf60', 'L咖啡廳 北投社直營門市', '臺北市北投區大同里光明路65號1樓', '臺北市', '20:00'),
  ('6bf7b978-1c52-5927-ae12-5876b33ec8fa', 'L咖啡廳 北捷旗艦店', '臺北市中山區民安里中山北路二段48巷7號', '臺北市', '21:00'),
  ('f7cfcfc8-192e-5138-829f-630bd0d4a041', 'L咖啡廳 北科光華門市', '臺北市大安區民輝里新生南路一段1號', '臺北市', '19:00'),
  ('83a8f602-2dc6-5be9-a308-cdf9d6f55e61', 'L咖啡廳 北醫大校區門市', '臺北市信義區雙和里吳興街250號', '臺北市', '21:00'),
  ('226511f5-c10f-52cb-9290-845bf3929601', 'L咖啡廳 南京建國店', '臺北市中山區朱園里南京東路二段206號', '臺北市', '19:00'),
  ('56186304-52ab-5e30-99f6-6c70451f2935', 'L咖啡廳 南昌直營門市', '臺北市中正區南福里南昌路一段123號1樓', '臺北市', '20:00'),
  ('780a44f3-f411-5a6b-b482-736358ef4726', 'L咖啡廳 南海門市', '臺北市中正區龍福里南海路36號', '臺北市', '17:00'),
  ('a521f15e-ff8b-55c1-8a7d-c3a08de773b6', 'L咖啡廳 南港購物中心門市', '臺北市南港區新光里忠孝東路七段369號B棟1樓', '臺北市', '21:30'),
  ('3764a834-1b1d-55d5-8fbb-15f1772a62f7', 'L咖啡廳 南港中信門市', '臺北市南港區三重里經貿二路186 號b 棟 3 樓', '臺北市', '21:30'),
  ('e8c53228-b97a-5e56-9cb3-b326aee29dd9', 'L咖啡廳 南港台肥大樓店', '臺北市南港區三重里經貿一路172號2樓之5', '臺北市', '17:00'),
  ('02e5a70c-b9d8-5767-b481-a49a95660a23', 'L咖啡廳 南港展覽館直營門市', '臺北市南港區三重里經貿二路1號商店街106-21樓', '臺北市', '16:00'),
  ('743bb411-10aa-548e-bf29-22cadf4c49b5', 'L咖啡廳 南港蔦屋門市', '臺北市南港區東明里忠孝東路七段369號A棟2樓', '臺北市', '21:30'),
  ('0d3958df-3a60-5bf7-af84-8e5b0fa9b15a', 'L咖啡廳 南港門市', '臺北市南港區三重里三重路19-4號號1f', '臺北市', '16:30'),
  ('467a3747-382f-5d88-9ce7-82b405f8d3e1', 'L咖啡廳 南西門市', '臺北市中山區民安里中山北路一段138號後棟', '臺北市', '17:00'),
  ('788d38cd-24d2-5d0b-b6a0-47440f218a12', 'L咖啡廳 古亭門市捷運三號出口', '臺北市大安區古莊里羅斯福路二段83-1號1樓', '臺北市', '20:00'),
  ('2e68a6cc-a433-5f77-97a0-b669e369c491', 'L咖啡廳 台北內江門市', '臺北市萬華區內江街3號', '臺北市', '22:00'),
  ('0408525e-f21e-55c6-b1fd-37b11a631482', 'L咖啡廳 台北莊敬門市', '臺北市信義區三張里莊敬路325巷36號', '臺北市', '19:00'),
  ('f382e269-1d0a-5212-9b0c-1c73433382e3', 'L咖啡廳 台北轉運站門市', '臺北市大同區建明里市民大道一段209號', '臺北市', '21:30'),
  ('b1a48ce3-cca4-52c4-8079-19c9221b7614', 'L咖啡廳 台大卓越門市', '臺北市大安區學府里羅斯福路四段1號', '臺北市', '18:00'),
  ('5ac061e4-7b95-5b37-8b34-8645ea190ba2', 'L咖啡廳 台大醫院西側門市', '臺北市中正區黎明里常德街1號', '臺北市', '18:00'),
  ('cae8a383-7650-5268-9745-a59d8443ee92', 'L咖啡廳 台科醫揚門市', '臺北市大安區學府里基隆路三段155巷57號', '臺北市', '19:00'),
  ('519cc33f-4049-5fc8-bc51-bdae8ff09a90', 'L咖啡廳 合江門市', '臺北市中山區朱馥里合江街27號29號1樓', '臺北市', '21:00'),
  ('4c8f2ad0-7506-53cf-b686-00d41bbaf184', 'L咖啡廳 和平麟光門市', '臺北市大安區黎孝里和平東路三段310號', '臺北市', '19:00'),
  ('c2141546-4963-5394-b80f-500d1a12fe6b', 'L咖啡廳 國泰門市', '臺北市大安區光信里仁愛路四段300巷13-2號', '臺北市', '17:00'),
  ('efaa2982-d54e-5826-a997-012730fd619c', 'L咖啡廳 國防醫學大學門市', '臺北市內湖區民權東路六段161號源遠樓一樓', '臺北市', '16:30'),
  ('12faf590-17c0-590d-9782-74d8e087f604', 'L咖啡廳 圓山直營店', '臺北市大同區至聖里酒泉街35號', '臺北市', '20:00'),
  ('e1aa08d7-0dbc-5586-baa1-2c9034533cb1', 'L咖啡廳 基河新光門市', '臺北市士林區福德里基河路250號', '臺北市', '17:00'),
  ('e5e490d3-0017-51a2-be37-cb8d87041f5f', 'L咖啡廳 堤頂407門市', '臺北市內湖區西康里堤頂大道二段407巷24號', '臺北市', '16:30'),
  ('fab8a111-f823-52bb-8a04-61ab59b3a160', 'L咖啡廳 士林中正門市', '臺北市士林區福佳里中正路278號1樓', '臺北市', '21:00'),
  ('09e18a29-a050-54ea-8c9c-08b3776b9f56', 'L咖啡廳 士林前港門市', '臺北市士林區前港里前港街11號1樓', '臺北市', '20:00'),
  ('d63f5e23-2f9c-57e3-9a86-d644d7fffa94', 'L咖啡廳 士林捷運門市', '臺北市士林區舊佳里中正路224號', '臺北市', '21:00'),
  ('5fd12e76-621a-5533-9bff-2955e00bd8a3', 'L咖啡廳 士林至誠門市', '臺北市士林區名山里至誠路二段35號', '臺北市', '19:00'),
  ('b130678f-8701-5514-a56d-43b63892b5b3', 'L咖啡廳 大安仁愛門市', '臺北市大安區敦安里仁愛路四段122巷4號', '臺北市', '16:00'),
  ('9795fd16-b26f-5273-bbc7-ee6fbc523343', 'L咖啡廳 大安森林店', '臺北市大安區民炤里信義路三段100號B1', '臺北市', '21:00'),
  ('3ca02114-d66d-5798-8722-37521cade489', 'L咖啡廳 大安門市', '臺北市大安區住安里信義路四段28號', '臺北市', '16:30'),
  ('3cef58dc-f305-5b2c-9730-2df7916ee9d9', 'L咖啡廳 大巨蛋店', '臺北市信義區忠孝東路四段505號C區B2樓B2221櫃位', '臺北市', '21:30'),
  ('4468fb47-0562-570f-a4d5-3697e71a4cad', 'L咖啡廳 大直門市', '臺北市中山區大直里北安路621巷49號', '臺北市', '17:00'),
  ('d28871c9-aaf6-5f7d-b58f-75236014c5dc', 'L咖啡廳 天母忠誠門市', '臺北市士林區天山里天母東路67之1號', '臺北市', '20:00'),
  ('dcba8883-b5aa-55ff-9cc0-8101bf02c710', 'L咖啡廳 天母東直營門市', '臺北市士林區天福里天母東路8巷31弄2號', '臺北市', '19:00'),
  ('5d935ca7-8548-549e-b994-06299743b247', 'L咖啡廳 天母米蘭門市', '臺北市北投區榮華里天母西路132號', '臺北市', '21:00'),
  ('6c265a1b-8282-535c-895e-74f90658f7c1', 'L咖啡廳 天母門市', '臺北市士林區天母里中山北路七段141巷2號', '臺北市', '20:00'),
  ('883ec6a4-be7f-5859-8b01-586dbecdcd7b', 'L咖啡廳 寶慶店', '臺北市中正區建國里衡陽路114號', '臺北市', '20:00'),
  ('d02bf498-e35f-5d67-a77c-a5bc7a6d385a', 'L咖啡廳 市民門市', '臺北市大安區華聲里光復南路102號1樓', '臺北市', '17:00'),
  ('cbf1f54c-a310-5214-9f74-91dd66384945', 'L咖啡廳 師大直營店', '臺北市大安區錦華里和平東路一段79號', '臺北市', '21:00'),
  ('06b844c5-6cac-5f63-88d0-44939cae7a08', 'L咖啡廳 庫倫承德門市', '臺北市大同區承德路三段234+236+238號', '臺北市', '21:00'),
  ('68d9ec54-f560-506f-86c5-07138c42e5ec', 'L咖啡廳 廈門店', '臺北市中正區廈門街77-2號', '臺北市', '17:30'),
  ('9a56a3cd-ceed-5182-9395-04572ade04e6', 'L咖啡廳 延平門市', '臺北市中正區愛國里延平南路214號', '臺北市', '18:00'),
  ('4916787d-6538-5f57-935a-d0fa807b22c3', 'L咖啡廳 建國花市門市', '臺北市大安區龍圖里信義路三段104號', '臺北市', '21:00'),
  ('4b880908-fe9f-5a62-8f7b-c7d99abde3ae', 'L咖啡廳 建國門市', '臺北市大安區龍生里瑞安街151號', '臺北市', '19:00'),
  ('8ef37e0b-6cb3-5e3e-8eaf-413567ffca5d', 'L咖啡廳 建成圓環門市', '臺北市大同區建功里南京西路264號', '臺北市', '21:00'),
  ('718873f2-a896-59d7-bf80-3b96ee6f0d12', 'L咖啡廳 後山埤門市', '臺北市南港區萬福里中坡南路13號', '臺北市', '20:00'),
  ('403bf6b0-b24c-51c5-a945-1447b08be2ad', 'L咖啡廳 復興辛亥門市', '臺北市大安區龍淵里辛亥路二段205號', '臺北市', '18:00'),
  ('fa26bf3b-4717-5e7b-bdc0-dfbcdf6f9918', 'L咖啡廳 微風南山門市', '臺北市信義區西村里松智路17號微風南山2F', '臺北市', '21:30'),
  ('8a8a0c00-4f36-5c5b-9688-163457969bfb', 'L咖啡廳 德行西門市', '臺北市士林區德行里德行西路36號', '臺北市', '21:00'),
  ('44095020-cbd9-557a-a981-d9d7a13f759d', 'L咖啡廳 忠孝善導寺門市', '臺北市中正區幸福里忠孝東路一段148號', '臺北市', '21:00'),
  ('553f31c6-cde3-55ed-a596-1d879203b0ba', 'L咖啡廳 忠孝延吉門市', '臺北市大安區華聲里延吉街137巷4號1樓', '臺北市', '20:00'),
  ('7839b34d-07c7-5fb6-babe-5e9fc5fd8091', 'L咖啡廳 忠孝松山門市', '臺北市信義區合成里忠孝東路五段514號1樓', '臺北市', '17:00'),
  ('b5323465-47c7-5138-975d-a110553b2720', 'L咖啡廳 忠孝濟南門市', '臺北市中正區濟南路二段69號', '臺北市', '21:00'),
  ('9e510b99-352f-53de-b366-1cb16511e9a8', 'L咖啡廳 忠孝門市', '臺北市大安區昌隆里忠孝東路三段217巷4弄2號', '臺北市', '17:00'),
  ('21cd3ae4-f69f-5291-ae20-2871165239c6', 'L咖啡廳 慶城門市', '臺北市松山區中正里慶城街16巷10號', '臺北市', '21:00'),
  ('55ec0e8a-1a15-555c-b559-aeb74b074b2f', 'L咖啡廳 捷運市府門市', '臺北市信義區興雅里忠孝東路五段33號', '臺北市', '21:00'),
  ('af084265-3ba6-564f-8be3-d496047eefbf', 'L咖啡廳 敦北門市', '臺北市松山區民有里敦化北路244巷35號', '臺北市', '15:30'),
  ('3aade005-9650-5c96-8d37-d83cf6f21d90', 'L咖啡廳 敦南遠企門市', '臺北市大安區全安里敦化南路二段277號', '臺北市', '16:30'),
  ('5f42e74c-f442-523a-ac3c-1c81f557e573', 'L咖啡廳 敦南門市', '臺北市大安區義安里敦化南路二段81巷45弄21號', '臺北市', '16:00'),
  ('3eb4c297-d6c3-5267-be66-983e147954b2', 'L咖啡廳 文化大學店', '臺北市士林區天母里華岡路55號大忠館1樓 304櫃位', '臺北市', '18:00'),
  ('c611030c-4f06-5cec-8eb7-df42040ed184', 'L咖啡廳 新光保險小舖', '臺北市中正區黎明里忠孝西路一段50號', '臺北市', '19:00'),
  ('5cb6dcbc-9f4b-55e5-93a6-1a266596e544', 'L咖啡廳 新北投直營門市', '臺北市北投區中心里中和街22號', '臺北市', '19:00'),
  ('a3b3655f-079a-575e-8e52-6ded00d99687', 'L咖啡廳 新南京新生門市', '臺北市中山區興亞里南京東路二段6號1 樓', '臺北市', '18:00'),
  ('ba3f6a8f-03c6-57c9-aacc-810bff2134c4', 'L咖啡廳 日內瓦科技門市', '臺北市內湖區湖元里瑞光路76巷69號', '臺北市', '16:30'),
  ('1054ac05-08e5-5daf-ba53-d0eec4ecb033', 'L咖啡廳 明德直營門市', '臺北市北投區裕民里明德路119號', '臺北市', '21:00'),
  ('7a41c26f-191d-50c7-9e15-da601824644c', 'L咖啡廳 景美門市', '臺北市文山區景仁里羅斯福路六段146號', '臺北市', '21:00'),
  ('8acad5f5-2f6f-50f4-a9bd-25ae0ec5e941', 'L咖啡廳 晴光門市', '臺北市中山區恆安里雙城街17之6號', '臺北市', '19:00'),
  ('08a4375a-db93-57cb-b1b1-03b4be77ba77', 'L咖啡廳 木新門市', '臺北市文山區樟腳里木新路三段177號', '臺北市', '18:00'),
  ('0d35197e-ccfb-518a-997c-07dc2520d6cb', 'L咖啡廳 木柵直營店', '臺北市文山區木柵里木柵路三段63號', '臺北市', '21:00'),
  ('6dc0a18d-d9d3-54fb-84de-4c057ac8a758', 'L咖啡廳 杭州門市', '臺北市中正區文祥里杭州南路一段153號', '臺北市', '17:00'),
  ('8e0c6f7a-1761-5971-9e0f-32489686e2c5', 'L咖啡廳 東吳大學門市', '臺北市士林區福林里臨溪路70號第二教學研究大樓D棟一樓', '臺北市', '19:00'),
  ('44a683e4-194c-5759-a4ba-0c6a08674179', 'L咖啡廳 松山工農門市', '臺北市信義區廣居里忠孝東路五段236巷6-2號', '臺北市', '17:00'),
  ('579a895f-e9f6-519b-a2b9-ea7af174c215', 'L咖啡廳 松山生活運動門市', '臺北市松山區慈祐里市民大道六段131號', '臺北市', '20:30'),
  ('ccc82fb1-cd0d-5794-8cfd-24eb19e49993', 'L咖啡廳 松山站前門市', '臺北市南港區玉成里八德路四段786號', '臺北市', '17:00'),
  ('273d7467-7753-5dae-9076-d90b25ed2fdf', 'L咖啡廳 松山蔦屋門市', '臺北市信義區永吉里松山路11號3樓', '臺北市', '21:00'),
  ('41dd5e0e-3d01-5baa-8b9d-ea410c5ab14b', 'L咖啡廳 松山高中門市', '臺北市信義區新仁里基隆路一段188-1號', '臺北市', '17:00'),
  ('dc3460c4-7b5a-57e4-8422-a5b7157876cf', 'L咖啡廳 松江農安店', '臺北市中山區行政里松江路363號1樓', '臺北市', '16:00'),
  ('25a756b0-b6bc-5c92-a3ea-de7d23f8fc80', 'L咖啡廳 松江長安店', '臺北市中山區長安東路二段78-1號', '臺北市', '18:30'),
  ('a1521353-e84c-5428-af8c-db17663b6949', 'L咖啡廳 桂林店', '臺北市萬華區仁德里桂林路26號', '臺北市', '20:00'),
  ('791cc2c5-53ee-5719-9378-ae8ec56a0a4e', 'L咖啡廳 榮星花園門市', '臺北市中山區江寧里民權東路三段16號', '臺北市', '18:00'),
  ('d3a4d0cd-86b2-55bf-aafa-dd3c0a32e447', 'L咖啡廳 樂群直營店', '臺北市中山區金泰里樂群二路150號', '臺北市', '16:30'),
  ('57f07df8-b5ae-57ac-ad9a-d30030f69d59', 'L咖啡廳 正義國宅門市', '臺北市大安區義村里忠孝東路三段172號', '臺北市', '17:00'),
  ('72e1bf81-e1a3-5c7d-aab6-b995ad4cb939', 'L咖啡廳 民權復興門市', '臺北市松山區民有里民權東路三段132號1樓', '臺北市', '18:00'),
  ('0be3d82c-22ba-542e-9a44-72d09b2998ac', 'L咖啡廳 民權西門市', '臺北市中山區集英里民權西路3號', '臺北市', '22:00'),
  ('f7f2d026-a359-5bf0-a942-c25c6fe0c9db', 'L咖啡廳 民權門市', '臺北市中山區松江里松江路313巷22號之2號', '臺北市', '16:00'),
  ('2a988e81-d88a-5fa2-b141-8fdc5fa35155', 'L咖啡廳 民生光復門市', '臺北市松山區東榮里民生東路五段3號', '臺北市', '17:00'),
  ('ad952f8c-e6f9-5f39-af14-5ee67b1cf880', 'L咖啡廳 民生圓環門市', '臺北市松山區富錦里新東街33號', '臺北市', '18:00'),
  ('a61ceb5a-39b1-564b-aeaf-4d801c3c7298', 'L咖啡廳 民生富錦直營店', '臺北市松山區三民里三民路113巷1-3號', '臺北市', '20:00'),
  ('a058f381-3d6b-5d7a-865e-f81c651475aa', 'L咖啡廳 民生敦北門市', '臺北市松山區精忠里民生東路四段71號', '臺北市', '18:00'),
  ('6dfd3ada-a557-507e-90de-0ff920576a71', 'L咖啡廳 民生松江門市', '臺北市中山區中吉里民生東路二段150號', '臺北市', '21:00'),
  ('a7035114-9665-571f-aee3-80dc05297278', 'L咖啡廳 永春門市', '臺北市信義區忠孝東路五段458號', '臺北市', '17:00'),
  ('f95b01e1-c00f-58b5-8e0e-097efa392fce', 'L咖啡廳 沅陵門市', '臺北市中正區光復里沅陵街6號', '臺北市', '18:30'),
  ('2bffb6db-e234-57b4-963c-5f6d15f3993f', 'L咖啡廳 洲子110門市', '臺北市內湖區西湖里洲子街110號1樓', '臺北市', '16:30'),
  ('99911e59-fb76-5d68-a2b1-cd4a572f381c', 'L咖啡廳 港墘門市', '臺北市內湖區港墘里港墘路123號', '臺北市', '21:00'),
  ('9d15cbc6-6dcc-551f-8851-382c3135cd9d', 'L咖啡廳 玉山總部門市', '臺北市松山區精忠里敦化北路315號', '臺北市', '18:30'),
  ('bf945b86-60d2-5d77-8dbd-22c70a4ef424', 'L咖啡廳 瑞光316門市', '臺北市內湖區港墘里瑞光路316巷58號', '臺北市', '16:30'),
  ('97b734f5-8700-573f-a082-8df42ebf5e95', 'L咖啡廳 瑞安店', '臺北市大安區新龍里建國南路二段151巷40號', '臺北市', '20:00'),
  ('3e05c6ef-51c6-524f-8db6-7841ba326078', 'L咖啡廳 研究院路門市', '臺北市南港區新富里忠孝東路七段620號', '臺北市', '20:00'),
  ('39f53728-47a3-5176-a284-2d58cf7d7799', 'L咖啡廳 福德大道門市', '臺北市信義區中坡里福德街183號', '臺北市', '18:00'),
  ('0e881236-63c2-5d94-9da1-f2404f522140', 'L咖啡廳 科技大樓門市', '臺北市大安區群賢里和平東路二段273號', '臺北市', '18:00'),
  ('f4d832b0-fc8f-5903-8de4-8da82fab1968', 'L咖啡廳 羅斯和平門市', '臺北市中正區南福里羅斯福路二段56號1樓', '臺北市', '21:00'),
  ('404d7e4c-1a1e-5016-9fba-de35fdd41076', 'L咖啡廳 美麗信門市', '臺北市中山區埤頭里市民大道三段83號1樓', '臺北市', '16:00'),
  ('7390db13-dc24-54d3-84bb-dd8c831d4ab4', 'L咖啡廳 芝山直營店', '臺北市士林區德行里福國路38號', '臺北市', '21:00'),
  ('1a133697-c894-5ef1-875b-b00a633bd748', 'L咖啡廳 英業達門市', '臺北市士林區前港里承德路四段166之2號', '臺北市', '17:00'),
  ('22f7bc5d-22a5-5a99-bdc1-b87101c74dcf', 'L咖啡廳 萬芳醫院門市', '臺北市文山區興光里興隆路三段119號', '臺北市', '21:00'),
  ('c593d76f-26d7-586a-a900-027e92468169', 'L咖啡廳 萬華東園門市', '臺北市萬華區保德里東園街106號', '臺北市', '21:00'),
  ('1b753366-76c1-5839-9d84-aca90a30c3fa', 'L咖啡廳 萬華西藏門市', '臺北市萬華區新忠里西藏路125巷5號', '臺北市', '18:00'),
  ('465ea8e9-7f04-55eb-82e8-6bb7fcb23c3f', 'L咖啡廳 萬華青年公園門市', '臺北市萬華區新和里青年路14號1樓', '臺北市', '20:00'),
  ('bcdb6018-ef8e-58f8-8a01-90139c8ff875', 'L咖啡廳 葡眾內湖門市', '臺北市內湖區南京东路六段451巷33號', '臺北市', '17:30'),
  ('000754cd-6ccf-5cbb-83f3-a7237b235377', 'L咖啡廳 葫洲成功門市', '臺北市內湖區金湖里成功路五段466號', '臺北市', '21:00'),
  ('3bf6c493-5c25-548f-8b4e-6adb8c79274f', 'L咖啡廳 通化門市', '臺北市大安區通化里通化街1號', '臺北市', '20:00'),
  ('378946a5-fe47-563e-937c-64e58a32b717', 'L咖啡廳 遠企四維門市', '臺北市大安區群賢里四維路170巷2號1 樓', '臺北市', '21:00'),
  ('761b80c9-e7b8-5094-8838-59d447c79cf2', 'L咖啡廳 金山南門市', '臺北市中正區幸福里金山南路一段8號', '臺北市', '19:00'),
  ('57eeeb8d-72d2-5d06-a852-b160f7333e09', 'L咖啡廳 銘傳台北店', '臺北市士林區中山北路五段250號', '臺北市', '18:00'),
  ('4652416e-029b-54ec-98d1-4cfcb1abc2da', 'L咖啡廳 錦州門市', '臺北市中山區聚葉里錦州街3號', '臺北市', '20:00'),
  ('75a6a41d-bf27-57bf-9d6a-c2ab83165a89', 'L咖啡廳 陽明交大門市', '臺北市北投區立農街二段155號博雅中心1樓', '臺北市', '18:00'),
  ('20ff979a-c984-5a25-9014-1e233b108aaf', 'L咖啡廳 台南佳里門市', '臺南市佳里區東寧里中山路392號', '臺南市', '17:00'),
  ('d327e3c2-8c97-5b0a-8b0d-573e500b13b1', 'L咖啡廳 台南北安門市', '臺南市安南區安西里北安路二段262號', '臺南市', '20:00'),
  ('31329f7c-fc7d-595f-80e2-e34337cdb22d', 'L咖啡廳 台南善化門市', '臺南市善化區文昌里中正路365號', '臺南市', '19:00'),
  ('4b81b239-63bb-574e-a9e9-7e323aa29690', 'L咖啡廳 台南大同門市', '臺南市中西區法華里大同路一段214號', '臺南市', '21:00'),
  ('740a98a4-ad86-505b-8282-8f66a0c3c54e', 'L咖啡廳 台南奇美門市', '臺南市永康區甲頂里中華路903號', '臺南市', '21:00'),
  ('53eb524d-bcb9-587c-ab5b-1bedaddddd9c', 'L咖啡廳 台南崇善門市', '臺南市東區德光里崇善路172號', '臺南市', '20:00'),
  ('2986ffea-8c60-50ce-9c6d-8777951938b3', 'L咖啡廳 台南復國門市', '臺南市永康區復國里復國一路339-1、339-2號1樓', '臺南市', '17:30'),
  ('3f21c87b-2710-528a-a422-995f99ed88e1', 'L咖啡廳 台南文元門市', '臺南市北區福德里海安路三段800號', '臺南市', '20:00'),
  ('060f35e7-1c77-5e33-9f87-f93a389b18e8', 'L咖啡廳 台南文平店', '臺南市安平區建平里文平路400號', '臺南市', '18:00'),
  ('17c089aa-82ad-5fc5-bd18-642100ceaf13', 'L咖啡廳 台南新光門市', '臺南市中西區南門里永福路一段78號', '臺南市', '18:00'),
  ('ff54630c-7b20-5fd6-a5d1-5c9ad697e345', 'L咖啡廳 台南昌益門市', '臺南市仁德區仁愛里保仁路130號', '臺南市', '21:00'),
  ('576df36a-6c12-5465-8f27-bda66d505e6a', 'L咖啡廳 台南東門門市', '臺南市東區和平里東門路三段180號', '臺南市', '21:00'),
  ('c331b569-aab1-5331-af92-4d00f69bce66', 'L咖啡廳 台南永康門市', '臺南市永康區六合里中華二路365號', '臺南市', '21:00'),
  ('fe5ceb53-1f8a-5833-a109-ef40e51852d8', 'L咖啡廳 台南湖美門市', '臺南市中西區光賢里中華西路二段588號', '臺南市', '18:00'),
  ('2a0095b2-98da-5b91-8db3-5c730f059742', 'L咖啡廳 台南華平門市', '臺南市安平區國平里華平路269號', '臺南市', '21:00'),
  ('dad029f0-2ee3-56f8-9eb7-0d6fb2bcc5e8', 'L咖啡廳 台南長榮店', '臺南市東區中西里長榮路二段178號', '臺南市', '21:00'),
  ('1a4ed193-28dc-50b9-82e4-cda151ea816b', 'L咖啡廳 小北店', '臺南市北區成德里立賢路一段39號', '臺南市', '21:00'),
  ('8ec16ca6-bd83-5de5-8fa0-3c84b135af02', 'L咖啡廳 成大勝利店', '臺南市東區成大里勝利路125號', '臺南市', '19:00'),
  ('779c4ffb-25f3-53dc-be16-f73d5d801a73', 'L咖啡廳 新營醫院門市', '臺南市新營區民權里信義街73號', '臺南市', '19:00'),
  ('9a7aacd7-556e-51cd-844b-4908dd5228c7', 'L咖啡廳 新營門市', '臺南市新營區三仙里三民路152-1號', '臺南市', '21:00'),
  ('714e56c1-1428-5134-84e0-21b7ebc1b8e9', 'L咖啡廳 東安門市', '臺南市東區東明里東安路100號', '臺南市', '21:00'),
  ('f221065d-6365-521f-8556-922a3066062a', 'L咖啡廳 水萍塭門市', '臺南市中西區南廠里海安路一段96號', '臺南市', '18:00'),
  ('56133d13-01de-5ae9-b2d3-6fa4adecfbc8', 'L咖啡廳 台東中華門市', '臺東縣臺東市中山里中華路一段421號', '臺東縣', '21:00'),
  ('a65720c4-b104-5a47-9bd5-1e5868bb79c0', 'L咖啡廳 花蓮太昌門市', '花蓮縣吉安鄉北昌村建國路一段282號', '花蓮縣', '21:00'),
  ('31e01ba9-9ac2-54b9-a864-921d2db5be44', 'L咖啡廳 花蓮東華大學門市', '花蓮縣壽豐鄉大學路二段1號多容館玻璃屋', '花蓮縣', '21:00'),
  ('c671f630-04b3-5275-8e85-dac0babc3789', 'L咖啡廳 花蓮民國門市', '花蓮縣花蓮市主工里民國路79-3號', '花蓮縣', '21:00'),
  ('76326704-74e6-5a57-b597-42e08491ebeb', 'L咖啡廳 三義車亭門市', '苗栗縣三義鄉西湖村5-10號', '苗栗縣', '16:00'),
  ('ae24f032-89d0-51d0-b168-d08b5c810b99', 'L咖啡廳 竹南台積電', '苗栗縣竹南鎮大埔里科專七路1號', '苗栗縣', '19:00'),
  ('a5429e9c-acee-5458-8e01-0bfc37bcbe9f', 'L咖啡廳 竹南站前門市', '苗栗縣竹南鎮竹南里民族街81號', '苗栗縣', '21:00'),
  ('8820bf8e-b456-5ed4-a4fd-c3b45a74dc30', 'L咖啡廳 群聯電子門市', '苗栗縣竹南鎮公義里群義路1號', '苗栗縣', '17:00'),
  ('2a38ec02-710c-5160-ac20-566e10e2b7f2', 'L咖啡廳 苗栗縣府門市', '苗栗縣苗栗市建功里民族路70-1號', '苗栗縣', '21:00'),
  ('6d7f2856-0cfc-57d8-b572-f4d64e52ea2b', 'L咖啡廳 苗栗聯合大學門市', '苗栗縣苗栗市南勢里聯大2號', '苗栗縣', '20:00'),
  ('2d389a41-90c2-51fb-8ec5-c2cf2eaa2799', 'L咖啡廳 頭份公園門市', '苗栗縣頭份市後庄里公園二街179號', '苗栗縣', '21:00'),
  ('ae127a59-b2a0-5193-b113-8d2efa8a71cd', 'L咖啡廳 新人類北辰書局', '雲林縣北港鎮華勝里公園路7號二樓', '雲林縣', '21:00'),
  ('fa87f8b5-c3d7-53a2-a2c0-409e0c44c290', 'L咖啡廳 虎科大門市', '雲林縣虎尾鎮西安里文化路64號', '雲林縣', '20:30'),
  ('a76d9d4e-93a7-5e51-a89d-ad73b0fcaecc', 'L咖啡廳 雲林北港店', '雲林縣北港鎮華勝里公園路7號', '雲林縣', '21:00'),
  ('ffc49e54-4af7-57b6-a41e-65172bf4321a', 'L咖啡廳 雲林科大門市', '雲林縣斗六市龍潭里大學路三段123號雲泰表演廳', '雲林縣', '18:00'),
  ('66f6b67a-1cd7-5961-9ec1-dcbfa34073f2', 'L咖啡廳 雲林虎尾門市', '雲林縣虎尾鎮新興里新生路92號', '雲林縣', '19:30'),
  ('8947a649-ed52-5a1e-abc7-c327694e7a3b', 'L咖啡廳 雲林麥寮門市', '雲林縣麥寮鄉麥豐村自強路125號', '雲林縣', '18:00'),
  ('27cf1c70-925d-5f27-b79a-fe96e5fc1458', 'L咖啡廳 仁武八卦門市', '高雄市仁武區八卦里京吉六路27號', '高雄市', '20:00'),
  ('1c86b0b7-f459-5b35-af72-8fe4c9a54571', 'L咖啡廳 博愛北平門市', '高雄市三民區安和里博愛一路336號', '高雄市', '22:00'),
  ('f0805d48-4930-5046-9834-2fb5e33a2172', 'L咖啡廳 大昌覺民門市', '高雄市三民區寶安里大昌二路89號', '高雄市', '21:00'),
  ('3670daac-d4bd-5cca-a353-da6585493f0c', 'L咖啡廳 小港桂林門市', '高雄市小港區廈莊里桂華街66號', '高雄市', '20:00'),
  ('6017d7ea-f144-50f8-8615-7883dcd3267e', 'L咖啡廳 左營捷運門市', '高雄市左營區菜公里高鐵路107 號B1', '高雄市', '21:00'),
  ('f7f65f9f-8e7a-5d72-bf8d-f38af0de5c7e', 'L咖啡廳 左營緯六門市', '高雄市左營區緯六路103號', '高雄市', '20:00'),
  ('8345533b-46d6-5334-8ebf-9bc1735285a2', 'L咖啡廳 新大順建工門市', '高雄市三民區灣華里建工路590號', '高雄市', '21:00'),
  ('0600f28e-9623-5b01-957b-28156e3fe767', 'L咖啡廳 新建楠門市', '高雄市楠梓區中陽里建楠路145號', '高雄市', '20:00'),
  ('aee79c42-73e0-5210-a1ee-c32963e16e92', 'L咖啡廳 昌盛門市', '高雄市鼓山區明誠里昌盛路292號', '高雄市', '20:00'),
  ('115b9e60-f2bc-5b93-a3fa-f61b6d9519ea', 'L咖啡廳 棧二庫門市', '高雄市鼓山區麗興里蓬萊路17號', '高雄市', '21:00'),
  ('ef34c3b9-1bb7-5234-b5fe-df61093911a2', 'L咖啡廳 楠梓光寶門市', '高雄市楠梓區瑞屏里內環北路101號1樓', '高雄市', '19:00'),
  ('44ebe5d9-06e5-5d1b-96bd-8ea4717f4319', 'L咖啡廳 楠梓日月光門市', '高雄市楠梓區瑞屏里中二街35號中油正對面', '高雄市', '20:00'),
  ('09304a5a-ee07-52ce-8238-efcb00b95944', 'L咖啡廳 環球新左營車站', '高雄市左營區菜公里站前北路1號3樓', '高雄市', '21:30'),
  ('62a31a7f-f6f1-5420-b5b1-9df5c8e74abf', 'L咖啡廳 高科大門市', '高雄市燕巢區鳳雄里大學路1號2樓', '高雄市', '17:30'),
  ('70081718-7c68-5e8f-8f4b-7357580c4283', 'L咖啡廳 高醫大校區門市', '高雄市三民區安生里十全一路100號', '高雄市', '20:00'),
  ('b3673287-31d5-5709-bedf-ad09015d1450', 'L咖啡廳 高醫自由門市', '高雄市三民區德智里自由一路56號', '高雄市', '20:00'),
  ('7f8d2e04-21c5-5bff-8de3-0c22041e37b4', 'L咖啡廳 高雄一心門市', '高雄市前鎮區西山里一心二路39號', '高雄市', '21:00'),
  ('78748948-601b-5be0-b1f0-32ca660415bb', 'L咖啡廳 高雄七賢門市', '高雄市新興區成功里林森一路230號', '高雄市', '21:00'),
  ('0ed386c5-0a9c-5d92-bc40-703dd6ebbb94', 'L咖啡廳 高雄中山大學門市', '高雄市鼓山區蓮海路70號360藝文空間', '高雄市', '21:00'),
  ('b842ff20-4678-5e82-878e-1d66447f483d', 'L咖啡廳 高雄五甲門市', '高雄市鳳山區五福里五甲三路35號', '高雄市', '21:00'),
  ('7a8d73dc-4e34-5ee4-ac83-c397050dbab7', 'L咖啡廳 高雄大學門市', '高雄市楠梓區藍田里高雄大學路700號學生活動中心1樓', '高雄市', '18:00'),
  ('bde9f30d-4762-5099-99e4-fe723074345f', 'L咖啡廳 高雄大社門市', '高雄市大社區大社里大社路42號', '高雄市', '21:00'),
  ('8a312353-24d9-5f89-b6ff-fa8b79ef2b03', 'L咖啡廳 高雄大立蔦屋門市', '高雄市前金區文西里五福三路59號2樓', '高雄市', '21:30'),
  ('bea9f8b2-652f-5db3-8903-8b4bce8f016f', 'L咖啡廳 高雄小港門市', '高雄市小港區六苓里漢民路616號', '高雄市', '21:00'),
  ('cbfb07cc-5694-5a80-8d62-59ac1dca7467', 'L咖啡廳 高雄岡山門市', '高雄市岡山區後紅里民有路60號', '高雄市', '21:00'),
  ('5d2b4b61-9c65-5592-9907-c0046b6b44fe', 'L咖啡廳 高雄後昌門市', '高雄市楠梓區慶昌里後昌路622號', '高雄市', '21:00'),
  ('bf2b459c-779b-5f5c-ac0d-f7e69798d075', 'L咖啡廳 高雄文化直營門市', '高雄市苓雅區中正里廣州一街141號', '高雄市', '17:00'),
  ('1c5e376b-2288-5bf1-aa89-873b7b400b60', 'L咖啡廳 高雄河堤門市', '高雄市三民區鼎泰里明仁路51號', '高雄市', '21:00'),
  ('75c41516-69be-5b4a-a139-71bb8387a38b', 'L咖啡廳 高雄澄清門市', '高雄市三民區寶業里澄清路519號', '高雄市', '22:30'),
  ('844822ac-f4c1-5ac9-bca0-4c79b03b78ca', 'L咖啡廳 高雄美術館門市', '高雄市鼓山區龍水里青海路112號', '高雄市', '20:00'),
  ('22516f6e-88c7-534e-9f6f-1f58054f29f6', 'L咖啡廳 高雄義大門市', '高雄市大樹區三和里學城路一段12號C區LB樓', '高雄市', '22:00'),
  ('4eb0bf62-0a17-570c-a692-4440003cf3e3', 'L咖啡廳 高雄華夏門市', '高雄市左營區菜公里華夏路1303號', '高雄市', '20:00'),
  ('9a0c0a72-a03b-57eb-b502-70f93e1fe49b', 'L咖啡廳 高雄覺民門市', '高雄市三民區寶慶里覺民路239-241號', '高雄市', '21:30'),
  ('0afa4172-d228-5f8f-b25b-6c2b490e0aa5', 'L咖啡廳 高雄重上門市', '高雄市左營區新光里文萊路284號', '高雄市', '21:00'),
  ('ec4b8ba8-05a0-5ecd-a3b3-c2c3c6d18728', 'L咖啡廳 高雄重愛門市', '高雄市左營區福山里自由四路320號', '高雄市', '22:00'),
  ('f393e942-b94d-5ae4-9b44-8336080724f3', 'L咖啡廳 高雄青年仁愛門市', '高雄市新興區正氣里青年一路210號', '高雄市', '20:00'),
  ('6108eeec-011e-51de-8e6a-8c250c2378f7', 'L咖啡廳 高雄龍德直營門市', '高雄市鼓山區龍子里龍德路409號', '高雄市', '21:00')
on conflict (id) do update set
  name = excluded.name, address = excluded.address,
  city = excluded.city, closing_time = excluded.closing_time;

-- ============================================================
-- 第 8 段：remove-demo-stores.sql（移除舊示範門市、遷移到真實分店）
-- ============================================================

-- ============================================================
-- 升級：移除舊版 3 家示範門市，示範資料改掛台中市真實分店
-- 遷移對應（舊示範門市 id → 全台清單真實分店）：
--   11111111-…（舊示範店，打烊 22:00）→ L咖啡廳 台中科大門市（22:00）
--   22222222-…（舊示範店，打烊 22:30）→ L咖啡廳 健行門市（21:00）
--   33333333-…（舊示範店，打烊 21:30）→ L咖啡廳 文心一店（21:30）
-- 商品、訂單、店家帳號綁定、近 30 日趨勢列全部遷移後才刪除舊門市；
-- 不刪除任何訂單、點數、折價券或任務紀錄。可重複執行（舊門市已刪時整段無作用）。
-- 執行順序：add-all-stores.sql 之後（upgrade-all.sql 第 8 段已含本檔）。
-- ============================================================

-- 1) 確保承接的 3 家真實分店存在（尚未跑 add-all-stores.sql 也能執行；id 與全台清單一致）
alter table public.stores add column if not exists city text not null default '';
insert into public.stores (id, name, address, city, closing_time) values
  ('e3bb68b0-567d-5800-839a-393b61c2413b', 'L咖啡廳 台中科大門市', '臺中市北區錦平里中華路二段120之3號', '臺中市', '22:00'),
  ('5fd9aad6-5212-5960-8510-3af74340dbc8', 'L咖啡廳 健行門市', '臺中市北區邱厝里健行路391號', '臺中市', '21:00'),
  ('84350c95-92a1-541c-b044-978b06ededa0', 'L咖啡廳 文心一店', '臺中市南屯區文心路一段376號', '臺中市', '21:30')
on conflict (id) do update set
  name = excluded.name, address = excluded.address,
  city = excluded.city, closing_time = excluded.closing_time;

-- 2) 遷移對應表（只在舊示範門市還存在時有作用）
--    商品（含店家自上架在舊示範門市的商品）與訂單直接改 store_id
update public.products p set store_id = m.new_id
from (values
  ('11111111-1111-1111-1111-111111111111'::uuid, 'e3bb68b0-567d-5800-839a-393b61c2413b'::uuid),
  ('22222222-2222-2222-2222-222222222222'::uuid, '5fd9aad6-5212-5960-8510-3af74340dbc8'::uuid),
  ('33333333-3333-3333-3333-333333333333'::uuid, '84350c95-92a1-541c-b044-978b06ededa0'::uuid)
) as m(old_id, new_id)
where p.store_id = m.old_id;

update public.orders o set store_id = m.new_id
from (values
  ('11111111-1111-1111-1111-111111111111'::uuid, 'e3bb68b0-567d-5800-839a-393b61c2413b'::uuid),
  ('22222222-2222-2222-2222-222222222222'::uuid, '5fd9aad6-5212-5960-8510-3af74340dbc8'::uuid),
  ('33333333-3333-3333-3333-333333333333'::uuid, '84350c95-92a1-541c-b044-978b06ededa0'::uuid)
) as m(old_id, new_id)
where o.store_id = m.old_id;

-- 店家帳號若綁定舊示範門市，一併改綁真實分店（示範店家 store_id 為 null，不受影響）
update public.profiles pr set store_id = m.new_id
from (values
  ('11111111-1111-1111-1111-111111111111'::uuid, 'e3bb68b0-567d-5800-839a-393b61c2413b'::uuid),
  ('22222222-2222-2222-2222-222222222222'::uuid, '5fd9aad6-5212-5960-8510-3af74340dbc8'::uuid),
  ('33333333-3333-3333-3333-333333333333'::uuid, '84350c95-92a1-541c-b044-978b06ededa0'::uuid)
) as m(old_id, new_id)
where pr.store_id = m.old_id;

-- 3) 近 30 日趨勢列遷移：同日已有真實分店的列就合併加總，沒有就整列搬過去
alter table public.daily_listings add column if not exists is_demo boolean not null default false;
insert into public.daily_listings (store_id, listing_date, listed_count, sold_count, is_demo)
select m.new_id, d.listing_date, d.listed_count, d.sold_count, true
from public.daily_listings d
join (values
  ('11111111-1111-1111-1111-111111111111'::uuid, 'e3bb68b0-567d-5800-839a-393b61c2413b'::uuid),
  ('22222222-2222-2222-2222-222222222222'::uuid, '5fd9aad6-5212-5960-8510-3af74340dbc8'::uuid),
  ('33333333-3333-3333-3333-333333333333'::uuid, '84350c95-92a1-541c-b044-978b06ededa0'::uuid)
) as m(old_id, new_id) on d.store_id = m.old_id
on conflict (store_id, listing_date) do update set
  listed_count = greatest(public.daily_listings.listed_count, excluded.listed_count),
  sold_count = greatest(public.daily_listings.sold_count, excluded.sold_count),
  is_demo = true;
delete from public.daily_listings
where store_id in (
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  '33333333-3333-3333-3333-333333333333');

-- 4) 示範商品保存時限依新門市打烊時間刷新（三明治至 18:00、其他至打烊；只設今日，不順延明日）
--    只動固定 id 示範商品，避免健行門市（21:00 打烊）的商品保存期限晚於打烊。
update public.products p
   set expires_at = (
     (now() at time zone 'Asia/Taipei')::date
     + case when p.category = '輕食三明治' then time '18:00' else s.closing_time end
   ) at time zone 'Asia/Taipei'
  from public.stores s
 where s.id = p.store_id
   and p.id in (
     'a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002',
     'a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000004',
     'a0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000006',
     'a0000000-0000-4000-8000-000000000007','a0000000-0000-4000-8000-000000000008',
     'a0000000-0000-4000-8000-000000000009','a0000000-0000-4000-8000-000000000010',
     'a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012',
     'a0000000-0000-4000-8000-000000000013','a0000000-0000-4000-8000-000000000014'
   );

-- 5) 刪除舊版 3 家示範門市（此時已無任何資料指向它們）
delete from public.stores
where id in (
  '11111111-1111-1111-1111-111111111111',
  '22222222-2222-2222-2222-222222222222',
  '33333333-3333-3333-3333-333333333333');

-- ============================================================
-- 第 9 段：fix-demo-orders.sql（示範訂單取餐時間修正＋清理驗證測試商品）
-- ============================================================

-- ============================================================
-- 修正示範訂單取餐時間＋清理驗證測試商品（可重複執行）
-- 示範訂單只認 customer_id is null 且 order_no like 'L-DEMO-%'，不動真實訂單。
-- 取餐規則：打烊前 5 小時–打烊前 1 小時，且不晚於商品保存期限
-- （輕食三明治保存至 18:00、其他品項保存至門市打烊）。
-- ============================================================

alter table public.orders add column if not exists pickup_at timestamptz;
alter table public.orders add column if not exists pickup_start_at timestamptz;
alter table public.orders add column if not exists pickup_end_at timestamptz;
alter table public.order_items add column if not exists expires_at_snapshot timestamptz;
alter table public.order_items add column if not exists pickup_start_at timestamptz;
alter table public.order_items add column if not exists pickup_end_at timestamptz;

-- 清理後台殘留的驗證測試商品（只刪這個名稱；訂單明細 product_id 會依 FK 設為 null）
delete from public.products where name = '驗證測試可頌';

-- 修正既有示範訂單 pickup_at / pickup_start_at / pickup_end_at
with demo as (
  select
    o.id,
    o.status,
    o.created_at,
    s.closing_time,
    least(
      s.closing_time - interval '1 hour',
      coalesce(min(case when i.category_snapshot = '輕食三明治'
                        then time '18:00' else s.closing_time end), s.closing_time)
    ) as latest_time
  from public.orders o
  join public.stores s on s.id = o.store_id
  left join public.order_items i on i.order_id = o.id
  where o.customer_id is null
    and o.order_no like 'L-DEMO-%'
  group by o.id, o.status, o.created_at, s.closing_time
),
calc as (
  select
    d.*,
    (now() at time zone 'Asia/Taipei') as now_local,
    greatest(
      d.closing_time - interval '5 hours',
      (date_trunc('hour', now() at time zone 'Asia/Taipei')
        + (ceil(extract(minute from (now() at time zone 'Asia/Taipei')) / 30) * 30 || ' minutes')::interval)::time
    ) as next_slot
  from demo d
),
resolved as (
  select
    c.id,
    case
      when c.status in ('pending', 'ready') then
        case
          when c.now_local::time <= c.latest_time and c.next_slot <= c.latest_time
            then (c.now_local::date + c.next_slot)
          else (c.now_local::date + c.latest_time)
        end
      else ((c.created_at at time zone 'Asia/Taipei')::date
            + least(c.closing_time - interval '4 hours 30 minutes', c.latest_time))
    end as pickup_local
  from calc c
)
update public.orders o
   set pickup_at = r.pickup_local at time zone 'Asia/Taipei',
       pickup_start_at = r.pickup_local at time zone 'Asia/Taipei',
       pickup_end_at = r.pickup_local at time zone 'Asia/Taipei'
  from resolved r
 where o.id = r.id;

-- 同步示範訂單明細的取餐與保存期限快照
update public.order_items i
   set pickup_start_at = o.pickup_at,
       pickup_end_at = o.pickup_at,
       expires_at_snapshot = (
         (o.pickup_at at time zone 'Asia/Taipei')::date
         + case when i.category_snapshot = '輕食三明治' then time '18:00' else s.closing_time end
       ) at time zone 'Asia/Taipei'
  from public.orders o
  join public.stores s on s.id = o.store_id
 where i.order_id = o.id
   and o.customer_id is null
   and o.order_no like 'L-DEMO-%';

-- ============================================================
-- 第 10 段：附近門市座標欄位＋示範門市精確座標
-- （以下原文來自 add-store-coordinates.sql）
-- ============================================================

-- ============================================================
-- 附近門市距離排序：stores 新增精確座標欄位
-- 可重複執行。前端排序優先使用 latitude/longitude；
-- 尚無精確座標的門市，前端以行政區中心近似並標示「約」距離，
-- 不會把近似距離假裝成精確距離。日後取得完整門牌座標
-- （例如內政部 TGOS 全國門牌地址定位服務批次比對，需申請審核）
-- 可直接 update 本表 latitude/longitude，前端不需改版。
-- ============================================================

alter table public.stores add column if not exists latitude double precision;
alter table public.stores add column if not exists longitude double precision;

-- 示範門市精確座標（公開地圖資料查證，2026-12-15；只更新地址相符者）
update public.stores
   set latitude = 24.159026, longitude = 120.682206
 where name = 'L咖啡廳 健行門市' and address like '%健行路391號%';

update public.stores
   set latitude = 24.1494, longitude = 120.6470
 where name = 'L咖啡廳 文心一店' and address like '%文心路一段376號%';

-- 台中科大門市尚無查證到的精確座標，維持 null，前端以北區中心近似並標示「約」。

-- ============================================================
-- 第 11 段：拿掉訂單「準備中」狀態（舊 preparing 訂單轉可取貨）
-- （以下原文來自 remove-preparing-status.sql）
-- ============================================================

-- ============================================================
-- 拿掉訂單「準備中」狀態（剩食本來就是剩下的食物，不用現做）
-- 可重複執行。訂單流程改為：待確認 →（店家確認）→ 可取貨 →（掃 QR）→ 已取貨。
-- 舊訂單若還停在 preparing，一律轉成 ready（可取貨），不會壞掉。
-- 執行順序：upgrade-all.sql 第 11 段已含本檔，跑 upgrade-all.sql 一次即可。
-- ============================================================

-- 1) 舊 preparing 訂單轉為可取貨
update public.orders set status = 'ready' where status = 'preparing';

-- 2) 店家推進狀態 RPC：只接受確認為可取貨；
--    舊版前端若還送 preparing，相容轉成 ready；已完成/已取消不可再改。
create or replace function public.update_order_status(p_order_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare v_order public.orders; v_status text;
begin
  select * into v_order from public.orders where id = p_order_id;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  v_status := case when p_status = 'preparing' then 'ready' else p_status end;
  if v_status <> 'ready' then raise exception '狀態不正確（確認訂單後直接可取貨，完成取貨請掃 QR）'; end if;
  if v_order.status in ('completed', 'cancelled') then raise exception '訂單已完成或已取消'; end if;
  update public.orders set status = 'ready' where id = p_order_id;
end $$;

-- ============================================================
-- 第 12 段：備用取餐碼改 6 碼（同分店未取貨不重複，舊 4 碼相容）
-- （以下原文來自 pickup-code-6.sql）
-- ============================================================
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

-- ============================================================
-- 第 13 段：修正惜食銷售趨勢資料（清理 496 家示範列、只重建 3 家示範門市）
-- （以下原文來自 fix-trend-data.sql）
-- ============================================================

-- ============================================================
-- 修正惜食銷售趨勢資料（可重複執行；upgrade-all.sql 第 13 段已含本檔）
-- ------------------------------------------------------------
-- 問題：舊版 seed / add-blindbag / upgrade-all 第 1 段把近 30 日示範趨勢
--       寫進「全部門市」。全台 496 家匯入後重跑，會產生 496×30 列示範列，
--       前端又受 PostgREST 預設 1000 列上限截斷，只拿到最早約 2 天，
--       趨勢圖變成第 1 週 17626/22205 份、其他週 0。
-- 修法：1) daily_listings 加 is_demo 標記示範列；
--       2) 去重（同門市同日多列合併）並補唯一索引；
--       3) 清理非示範門市的舊示範列（有真實訂單者改回真實賣出份數）；
--       4) 只重建 3 家示範門市近 30 日合理數據（每週合計數百份），
--          以固定公式 upsert，重跑不累積、不加總；
--       5) 新增 daily_listings_recent RPC，前端一次拿完整趨勢不被截斷。
-- 真實訂單、點數、折價券不受影響。
-- ============================================================

-- 1) 示範列標記欄位
alter table public.daily_listings
  add column if not exists is_demo boolean not null default false;

-- 2) 去重：同門市同日若有多列（舊資料庫缺唯一約束時），合併後只留一列
with agg as (
  select store_id, listing_date,
         sum(listed_count) as listed_count,
         sum(sold_count) as sold_count,
         bool_or(is_demo) as is_demo,
         min(id::text)::uuid as keep_id
    from public.daily_listings
   group by store_id, listing_date
  having count(*) > 1
)
update public.daily_listings d
   set listed_count = agg.listed_count,
       sold_count = agg.sold_count,
       is_demo = agg.is_demo
  from agg
 where d.id = agg.keep_id;

with agg as (
  select store_id, listing_date, min(id::text)::uuid as keep_id
    from public.daily_listings
   group by store_id, listing_date
  having count(*) > 1
)
delete from public.daily_listings d
 using agg
 where d.store_id = agg.store_id
   and d.listing_date = agg.listing_date
   and d.id <> agg.keep_id;

create unique index if not exists daily_listings_store_date_uidx
  on public.daily_listings (store_id, listing_date);

-- 3) 清理非示範門市的舊示範列：
--    舊公式每列 listed 18–26、sold 13–20；若該門市當日有真實訂單，
--    sold 會再加上真實份數。辨識符合者：無真實訂單直接刪除；
--    有真實訂單則改回真實賣出份數（listed 至少等於 sold），不刪真實紀錄。
with real_sold as (
  select o.store_id,
         (o.created_at at time zone 'Asia/Taipei')::date as listing_date,
         sum(i.qty) as qty
    from public.orders o
    join public.order_items i on i.order_id = o.id
   where o.status <> 'cancelled'
   group by o.store_id, (o.created_at at time zone 'Asia/Taipei')::date
),
bogus as (
  select d.id, coalesce(r.qty, 0) as real_qty
    from public.daily_listings d
    left join real_sold r
      on r.store_id = d.store_id and r.listing_date = d.listing_date
   where d.store_id not in (
           'e3bb68b0-567d-5800-839a-393b61c2413b',
           '5fd9aad6-5212-5960-8510-3af74340dbc8',
           '84350c95-92a1-541c-b044-978b06ededa0')
     and d.listing_date >= (now() at time zone 'Asia/Taipei')::date - interval '90 days'
     and d.listed_count between 18 and 26
     and (d.sold_count - coalesce(r.qty, 0)) between 13 and 20
)
update public.daily_listings d
   set listed_count = greatest(b.real_qty, 0),
       sold_count = b.real_qty,
       is_demo = false
  from bogus b
 where d.id = b.id and b.real_qty > 0;

with real_sold as (
  select o.store_id,
         (o.created_at at time zone 'Asia/Taipei')::date as listing_date,
         sum(i.qty) as qty
    from public.orders o
    join public.order_items i on i.order_id = o.id
   where o.status <> 'cancelled'
   group by o.store_id, (o.created_at at time zone 'Asia/Taipei')::date
)
delete from public.daily_listings d
 where d.store_id not in (
         'e3bb68b0-567d-5800-839a-393b61c2413b',
         '5fd9aad6-5212-5960-8510-3af74340dbc8',
         '84350c95-92a1-541c-b044-978b06ededa0')
   and d.listing_date >= (now() at time zone 'Asia/Taipei')::date - interval '90 days'
   and d.listed_count between 18 and 26
   and d.sold_count between 13 and 20
   and not exists (
     select 1 from real_sold r
      where r.store_id = d.store_id and r.listing_date = d.listing_date);

-- 4) 重建 3 家示範門市近 30 日數據（固定公式 upsert，重跑不累積）：
--    每店每日上架 18–26 份、賣出約 13–20 份且不超過上架；
--    若當日真實訂單份數更高，以真實份數為準，不被示範值蓋掉。
with demo_stores(id, seed_offset) as (
  values
    ('e3bb68b0-567d-5800-839a-393b61c2413b'::uuid, 11),
    ('5fd9aad6-5212-5960-8510-3af74340dbc8'::uuid, 9),
    ('84350c95-92a1-541c-b044-978b06ededa0'::uuid, 5)
),
real_sold as (
  select o.store_id,
         (o.created_at at time zone 'Asia/Taipei')::date as listing_date,
         sum(i.qty) as qty
    from public.orders o
    join public.order_items i on i.order_id = o.id
   where o.status <> 'cancelled'
     and o.store_id in (select id from demo_stores)
   group by o.store_id, (o.created_at at time zone 'Asia/Taipei')::date
),
demo_rows as (
  select s.id as store_id,
         (now() at time zone 'Asia/Taipei')::date - d as listing_date,
         18 + ((d * 7 + s.seed_offset) % 9) as listed_count,
         least(18 + ((d * 7 + s.seed_offset) % 9) - 2,
               13 + ((d * 5 + s.seed_offset) % 8)) as sold_count
    from demo_stores s, generate_series(0, 29) as d
   where exists (select 1 from public.stores st where st.id = s.id)
)
insert into public.daily_listings (store_id, listing_date, listed_count, sold_count, is_demo)
select r.store_id, r.listing_date,
       greatest(r.listed_count, r.sold_count, coalesce(rs.qty, 0)),
       greatest(r.sold_count, coalesce(rs.qty, 0)),
       true
  from demo_rows r
  left join real_sold rs
    on rs.store_id = r.store_id and rs.listing_date = r.listing_date
on conflict (store_id, listing_date) do update set
  listed_count = excluded.listed_count,
  sold_count = excluded.sold_count,
  is_demo = true;

-- 5) 趨勢查詢 RPC：回傳單一 jsonb 陣列，不受 PostgREST 1000 列上限截斷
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

-- ============================================================
-- 第 14 段：惜食只賣當天，不能預約明日
-- （以下原文來自 fix-today-pickup.sql）
-- ============================================================
-- ============================================================
-- 惜食只賣當天：不能預約明日（可重複執行；upgrade-all.sql 第 14 段已含本檔）
-- ------------------------------------------------------------
-- 1) place_order 後端驗證：取餐日與商品保存期限都必須是今日（台北日期）。
-- 2) 固定 id 示範商品保存期限拉回今日（三明治 18:00、其他今日打烊），
--    不再自動順延明日；今日取餐時段已過就不再販售。
-- 3) 示範訂單若取餐日被舊版排到明日，拉回今日最晚時段，不動真實訂單。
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

-- 示範商品只設今日保存期限（固定 id，不動店家自己上架商品）
update public.products p
   set expires_at = (((now() at time zone 'Asia/Taipei')::date
     + case when p.category = '輕食三明治' then time '18:00' else s.closing_time end)
     at time zone 'Asia/Taipei')
  from public.stores s
 where s.id = p.store_id
   and p.id in (
     'a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000002',
     'a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000004',
     'a0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000006',
     'a0000000-0000-4000-8000-000000000007','a0000000-0000-4000-8000-000000000008',
     'a0000000-0000-4000-8000-000000000009','a0000000-0000-4000-8000-000000000010',
     'a0000000-0000-4000-8000-000000000011','a0000000-0000-4000-8000-000000000012',
     'a0000000-0000-4000-8000-000000000013','a0000000-0000-4000-8000-000000000014'
   );

-- 舊版示範訂單取餐日若在明日以後，拉回今日最晚可取時段（只動 L-DEMO 示範訂單）
with demo as (
  select o.id,
         least(s.closing_time - interval '1 hour',
               coalesce(min(case when i.category_snapshot = '輕食三明治'
                                 then time '18:00' else s.closing_time end), s.closing_time)) as latest_time
    from public.orders o
    join public.stores s on s.id = o.store_id
    left join public.order_items i on i.order_id = o.id
   where o.customer_id is null
     and o.order_no like 'L-DEMO-%'
     and o.status in ('pending', 'ready', 'preparing')
     and (o.pickup_at at time zone 'Asia/Taipei')::date
         > (now() at time zone 'Asia/Taipei')::date
   group by o.id, s.closing_time
)
update public.orders o
   set pickup_at = (((now() at time zone 'Asia/Taipei')::date + d.latest_time)
                    at time zone 'Asia/Taipei'),
       pickup_start_at = (((now() at time zone 'Asia/Taipei')::date + d.latest_time)
                          at time zone 'Asia/Taipei'),
       pickup_end_at = (((now() at time zone 'Asia/Taipei')::date + d.latest_time)
                        at time zone 'Asia/Taipei')
  from demo d
 where o.id = d.id;

-- ============================================================
-- 第 15 段：商家取消訂單通知（記錄取消者，消費者鈴鐺通知）
-- ============================================================
-- ============================================================
-- 商家取消訂單通知（可重複執行；upgrade-all.sql 第 15 段已含本檔）
-- 1) orders 記錄取消者與取消時間，消費者端只對商家取消發鈴鐺通知；
--    消費者自己取消不通知自己，舊訂單沒有紀錄時不推測、不誤發。
-- 2) cancel_order 依登入身分寫入 cancelled_by，庫存加回、折價券退回維持原邏輯。
-- ============================================================

alter table public.orders
  add column if not exists cancelled_by text,
  add column if not exists cancelled_at timestamptz;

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

create or replace function public.cancel_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_item record;
  v_actor_role text;
  v_is_merchant boolean;
  v_is_customer boolean;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;

  select role into v_actor_role from public.profiles where id = auth.uid();
  v_is_merchant := v_actor_role = 'merchant' and public.can_manage_store(v_order.store_id);
  v_is_customer := v_order.customer_id = auth.uid();
  if not (v_is_merchant or v_is_customer) then
    raise exception '沒有權限取消這筆訂單';
  end if;
  if v_order.status in ('completed', 'cancelled') then
    raise exception '訂單已完成或已取消';
  end if;

  for v_item in select * from public.order_items where order_id = p_order_id loop
    update public.products
       set stock = stock + v_item.qty, sold_count = greatest(0, sold_count - v_item.qty)
     where id = v_item.product_id;
    update public.daily_listings
       set sold_count = greatest(0, sold_count - v_item.qty)
     where store_id = v_order.store_id and listing_date = v_order.created_at::date;
  end loop;

  -- 折價券退回帳戶；兌換券所用的點數不另外退回，避免同一張券重複得利。
  if v_order.coupon_id is not null then
    update public.coupons
       set status = 'available', used_at = null, used_order_id = null
     where id = v_order.coupon_id and used_order_id = p_order_id;
  end if;

  update public.orders
     set status = 'cancelled',
         cancelled_by = case when v_is_merchant then 'merchant' else 'customer' end,
         cancelled_at = now()
   where id = p_order_id;
end $$;

-- ============================================================
-- 第 16 段：修正商品分類一致性（無夾餡歸麵包糕點、夾餡歸輕食三明治）
-- ============================================================
-- ============================================================
-- 修正商品分類一致性（可重複執行；upgrade-all.sql 第 16 段已含本檔）
-- 分類規則依食用型態、不依麵包基底：
--   無夾餡烘焙（原味貝果、可頌、肉桂捲）→ 麵包糕點
--   夾餡即食（燻雞起司貝果、三明治）→ 輕食三明治
-- 只修正已知品名與示範商品，不動店家自訂品項的成分與價格。
-- ============================================================

update public.products
   set category = '麵包糕點'
 where name = '原味貝果'
   and category <> '麵包糕點';

update public.products
   set category = '輕食三明治'
 where name = '燻雞起司貝果'
   and category <> '輕食三明治';

-- 示範商品與快速上架模板對齊（成分／過敏原／熱量／品名）
update public.products
   set category = '輕食三明治',
       ingredients = '貝果、燻雞肉、起司、生菜、番茄、美乃滋',
       allergens = '麩質、蛋、奶、大豆',
       calories = 460
 where id = 'a0000000-0000-4000-8000-000000000005';

update public.products
   set name = '熱拿鐵',
       category = '咖啡飲品',
       ingredients = '咖啡豆、牛奶',
       allergens = '奶',
       calories = 150
 where id = 'a0000000-0000-4000-8000-000000000008';

-- ============================================================
-- 第 17 段：剩食時段改打烊前 5 小時–前 1 小時＋沒賣掉直接報廢記錄
-- ============================================================
-- ============================================================
-- 剩食時段改版＋沒賣掉直接報廢記錄（可重複執行；upgrade-all.sql 第 17 段已含本檔）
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
-- 重跑保護：現行 discard/staff/welfare 不可被舊段洗成 scrap。
update public.products
   set disposal_status = 'scrap'
 where disposal_status is not null
   and disposal_status not in ('scrap', 'discard', 'staff', 'welfare');
alter table public.products
  add constraint products_disposal_status_check
  check (disposal_status is null or disposal_status in ('scrap', 'discard', 'staff', 'welfare'));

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

-- ============================================================
-- 第 18 段：修正點數入帳冪等（掃 QR 只發一次點）
-- ============================================================
-- ============================================================
-- 修正點數入帳冪等（可重複執行；upgrade-all.sql 第 18 段已含本檔）
-- 問題：通知若顯示「目前共 N 點」，歷史通知會共用現在餘額而看似重複；
--       前端已改為只顯示本筆 +N 點與來源。本檔再強化後端核銷：
--       鎖定訂單列，且只在訂單第一次轉為 completed、points_earned 仍為 0
--       時發點，兩台裝置同時掃 QR 也不會重複入帳。
-- ============================================================

alter table public.customer_points
  add column if not exists lifetime_points int not null default 0 check (lifetime_points >= 0);

create or replace function public.verify_pickup(p_order_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_portions int;
  v_points int;
begin
  -- 鎖定訂單列，兩台裝置同時掃碼也只會有一邊完成核銷。
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  if v_order.pickup_code <> p_code then raise exception '取貨碼不正確'; end if;
  if v_order.status = 'completed' then raise exception '訂單已完成'; end if;
  if v_order.status = 'cancelled' then raise exception '訂單已取消'; end if;
  if coalesce(v_order.points_earned, 0) > 0 then raise exception '訂單已完成'; end if;

  select coalesce(sum(qty), 0) into v_portions
    from public.order_items where order_id = p_order_id;
  v_points := case when v_order.customer_id is null then 0 else v_portions * 10 end;

  -- 條件式更新搶完成狀態：只有第一次轉 completed 且尚未發點才會成功。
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
          updated_at = now();
  end if;
end $$;

-- ============================================================
-- 第 19 段：剩食去向只留直接報廢（舊紀錄統一轉報廢＋限制收緊）
-- ============================================================
-- ============================================================
-- 剩食去向只留直接報廢（可重複執行；upgrade-all.sql 第 19 段已含本檔）
-- 時段結束沒賣掉一律直接報廢，不再提供其他去向選項；
-- 舊版其他去向紀錄統一改為報廢，報表只統計報廢份數/報廢率/真正浪費。
-- ============================================================

alter table public.products add column if not exists disposal_status text;
alter table public.products add column if not exists disposal_qty int;
alter table public.products add column if not exists disposed_at timestamptz;

alter table public.products
  drop constraint if exists products_disposal_status_check;
-- 重跑保護：現行 discard/staff/welfare 不可被舊段洗成 scrap。
update public.products
   set disposal_status = 'scrap'
 where disposal_status is not null
   and disposal_status not in ('scrap', 'discard', 'staff', 'welfare');

alter table public.products
  add constraint products_disposal_status_check
  check (disposal_status is null or disposal_status in ('scrap', 'discard', 'staff', 'welfare'));

-- ============================================================
-- 第 20 段：示範門市擴充到台中 10 家（商品＋近 30 日趨勢）
-- ============================================================
-- ============================================================
-- 示範門市擴充到台中 10 家（可重複執行；upgrade-all.sql 第 20 段已含本檔）
-- 原 3 家（台中科大門市、健行門市、文心一店）＋新增 7 家台中真實分店
-- （中教大門市、台中中清門市、台中民權門市、崇德直營門市、美村直營門市、
--   大里國光門市、豐原三民門市），方便測試分店排行與切換門市。
-- 新增 7 家各 3 項示範商品（含驚喜盲包）；10 家各有近 30 日趨勢數據，
-- 每店每日上架 9–14 份、賣出依各店救回率約 65%–96%，
-- 10 家合計近 30 日上架約 3480 份、賣出約 2820 份，不爆量。
-- 分店排行「查看全部」：這 10 家有數據優先依救回率排，
-- 其餘門市顯示「尚無惜食數據」。真實訂單、點數、折價券不受影響。
-- ============================================================

alter table public.stores add column if not exists city text not null default '';
alter table public.products add column if not exists ingredients text;
alter table public.products add column if not exists allergens text;
alter table public.products add column if not exists serving text;
alter table public.products add column if not exists calories int;
alter table public.products add column if not exists expires_at timestamptz;
alter table public.products add column if not exists disposal_status text;
alter table public.products add column if not exists disposal_qty int;
alter table public.products add column if not exists disposed_at timestamptz;
alter table public.daily_listings add column if not exists is_demo boolean not null default false;

-- 1) 10 家示範門市（全台清單內的真實分店，id 與 add-all-stores.sql 一致）
insert into public.stores (id, name, address, city, closing_time) values
  ('e3bb68b0-567d-5800-839a-393b61c2413b', 'L咖啡廳 台中科大門市', '臺中市北區錦平里中華路二段120之3號', '臺中市', '22:00'),
  ('5fd9aad6-5212-5960-8510-3af74340dbc8', 'L咖啡廳 健行門市', '臺中市北區邱厝里健行路391號', '臺中市', '21:00'),
  ('84350c95-92a1-541c-b044-978b06ededa0', 'L咖啡廳 文心一店', '臺中市南屯區文心路一段376號', '臺中市', '21:30'),
  ('901aaeed-2778-5fcf-94be-96976c0aebeb', 'L咖啡廳 中教大門市', '臺中市西區安龍里五權路61號', '臺中市', '21:00'),
  ('9d9781e7-a692-5024-ad53-ee36bf8d098f', 'L咖啡廳 台中中清門市', '臺中市北區賴明里中清路一段712號', '臺中市', '21:00'),
  ('5c3168b7-5077-5d1b-ae04-3e00845827db', 'L咖啡廳 台中民權門市', '臺中市中區繼光里民權路60號', '臺中市', '21:00'),
  ('3d055066-1796-5e58-bc07-08a0eb97f6fd', 'L咖啡廳 崇德直營門市', '臺中市北屯區仁和里崇德路三段181號', '臺中市', '21:00'),
  ('0aea8352-3307-552a-8c6d-115fa6e4349e', 'L咖啡廳 美村直營門市', '臺中市西區忠明里美村路一段103號', '臺中市', '21:00'),
  ('f134efca-f827-5997-8141-b61e3c943e33', 'L咖啡廳 大里國光門市', '臺中市大里區新里里國光路二段147號1樓', '臺中市', '21:30'),
  ('52cbadee-caa1-577f-b35a-6feb0028bd01', 'L咖啡廳 豐原三民門市', '臺中市豐原區豐榮里三民路192號', '臺中市', '21:00')
on conflict (id) do update set name = excluded.name, address = excluded.address,
  city = excluded.city, closing_time = excluded.closing_time;

-- 2) 新增 7 家示範商品（固定 id 015–035，重跑只更新不重複；原 3 家 14 項不動）
insert into public.products (id, store_id, name, category, description, original_price, rescue_price, stock, sold_count, is_on_shelf, ingredients, allergens, serving, calories) values
  ('a0000000-0000-4000-8000-000000000015', '901aaeed-2778-5fcf-94be-96976c0aebeb', '原味貝果', '麵包糕點', '無夾餡貝果，今日出爐', 75, 45, 7, 21, true, '麵粉、酵母、糖、鹽', '麩質', '1 個・約 95g', 260),
  ('a0000000-0000-4000-8000-000000000016', '901aaeed-2778-5fcf-94be-96976c0aebeb', '火腿起司三明治', '輕食三明治', '火腿起司配生菜番茄，清爽剛好', 125, 75, 5, 26, true, '吐司、火腿、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 180g', 420),
  ('a0000000-0000-4000-8000-000000000017', '901aaeed-2778-5fcf-94be-96976c0aebeb', '驚喜盲包', '盲包', '隨機組合：麵包＋飲品，拆開才知道', 150, 89, 4, 14, true, '隨機組合：麵包＋飲品，內容以取餐時為準', '可能含麩質、蛋、奶，過敏者請先詢問店員', '1 袋・約 2–3 項', 520),
  ('a0000000-0000-4000-8000-000000000018', '9d9781e7-a692-5024-ad53-ee36bf8d098f', '丹麥菠蘿麵包', '麵包糕點', '酥皮菠蘿，今日出爐', 80, 48, 8, 18, true, '麵粉、奶油、雞蛋、牛奶、糖', '麩質、蛋、奶', '1 個・約 100g', 340),
  ('a0000000-0000-4000-8000-000000000019', '9d9781e7-a692-5024-ad53-ee36bf8d098f', '燻雞起司貝果', '輕食三明治', '貝果夾燻雞與起司', 120, 70, 6, 24, true, '貝果、燻雞肉、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 個・約 190g', 460),
  ('a0000000-0000-4000-8000-000000000020', '9d9781e7-a692-5024-ad53-ee36bf8d098f', '驚喜盲包', '盲包', '隨機組合：三明治＋甜點，拆開才知道', 155, 92, 5, 11, true, '隨機組合：三明治＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、大豆，過敏者請先詢問店員', '1 袋・約 2–3 項', 560),
  ('a0000000-0000-4000-8000-000000000021', '5c3168b7-5077-5d1b-ae04-3e00845827db', '肉桂捲', '麵包糕點', '肉桂香氣，今日出爐', 90, 52, 6, 23, true, '麵粉、奶油、雞蛋、牛奶、糖、肉桂', '麩質、蛋、奶', '1 個・約 110g', 390),
  ('a0000000-0000-4000-8000-000000000022', '5c3168b7-5077-5d1b-ae04-3e00845827db', '田園蔬食三明治', '輕食三明治', '蔬食輕食，清爽無負擔', 115, 68, 5, 19, true, '吐司、生菜、番茄、小黃瓜、起司、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 170g', 380),
  ('a0000000-0000-4000-8000-000000000023', '5c3168b7-5077-5d1b-ae04-3e00845827db', '驚喜盲包', '盲包', '隨機組合：糕點＋咖啡，拆開才知道', 145, 85, 4, 13, true, '隨機組合：糕點＋咖啡，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 520),
  ('a0000000-0000-4000-8000-000000000024', '3d055066-1796-5e58-bc07-08a0eb97f6fd', '焦糖千層蛋糕', '甜點蛋糕', '冷藏保存，當日食用', 135, 80, 4, 20, true, '酥皮、奶油、牛奶、雞蛋、糖、焦糖', '麩質、蛋、奶', '1 片・約 90g', 360),
  ('a0000000-0000-4000-8000-000000000025', '3d055066-1796-5e58-bc07-08a0eb97f6fd', '香烤雞腿三明治', '輕食三明治', '雞腿排與生菜', 130, 78, 5, 22, true, '吐司、雞腿排、生菜、番茄、美乃滋', '麩質、蛋、大豆', '1 份・約 200g', 480),
  ('a0000000-0000-4000-8000-000000000026', '3d055066-1796-5e58-bc07-08a0eb97f6fd', '驚喜盲包', '盲包', '隨機組合：麵包＋甜點，拆開才知道', 150, 89, 5, 12, true, '隨機組合：麵包＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 550),
  ('a0000000-0000-4000-8000-000000000027', '0aea8352-3307-552a-8c6d-115fa6e4349e', '提拉米蘇', '甜點蛋糕', '冷藏甜點，當日食用', 140, 85, 3, 25, true, '馬斯卡彭起司、手指餅乾、咖啡、可可粉、雞蛋、糖', '麩質、蛋、奶', '1 片・約 95g', 380),
  ('a0000000-0000-4000-8000-000000000028', '0aea8352-3307-552a-8c6d-115fa6e4349e', '火腿起司三明治', '輕食三明治', '火腿起司配生菜番茄，清爽剛好', 125, 75, 6, 29, true, '吐司、火腿、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 180g', 420),
  ('a0000000-0000-4000-8000-000000000029', '0aea8352-3307-552a-8c6d-115fa6e4349e', '驚喜盲包', '盲包', '隨機組合：三明治＋飲品，拆開才知道', 160, 95, 4, 16, true, '隨機組合：三明治＋飲品，內容以取餐時為準', '可能含麩質、蛋、奶、大豆，過敏者請先詢問店員', '1 袋・約 2–3 項', 550),
  ('a0000000-0000-4000-8000-000000000030', 'f134efca-f827-5997-8141-b61e3c943e33', '經典可頌組合', '麵包糕點', '今日現烤可頌，售完為止', 110, 65, 7, 20, true, '麵粉、奶油、雞蛋、牛奶、糖、酵母', '麩質、蛋、奶', '2 個・約 120g', 380),
  ('a0000000-0000-4000-8000-000000000031', 'f134efca-f827-5997-8141-b61e3c943e33', '冰美式咖啡', '咖啡飲品', '大杯，取餐時現做', 75, 45, 9, 28, true, '咖啡豆、水、冰塊', '無常見過敏原', '大杯・約 480ml', 15),
  ('a0000000-0000-4000-8000-000000000032', 'f134efca-f827-5997-8141-b61e3c943e33', '驚喜盲包', '盲包', '隨機組合：糕點＋咖啡，拆開才知道', 145, 85, 5, 10, true, '隨機組合：糕點＋咖啡，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 520),
  ('a0000000-0000-4000-8000-000000000033', '52cbadee-caa1-577f-b35a-6feb0028bd01', '丹麥菠蘿麵包', '麵包糕點', '酥皮菠蘿，今日出爐', 80, 48, 8, 15, true, '麵粉、奶油、雞蛋、牛奶、糖', '麩質、蛋、奶', '1 個・約 100g', 340),
  ('a0000000-0000-4000-8000-000000000034', '52cbadee-caa1-577f-b35a-6feb0028bd01', '熱拿鐵', '咖啡飲品', '中杯，取餐時現做', 95, 55, 10, 24, true, '咖啡豆、牛奶', '奶', '中杯・約 360ml', 150),
  ('a0000000-0000-4000-8000-000000000035', '52cbadee-caa1-577f-b35a-6feb0028bd01', '驚喜盲包', '盲包', '隨機組合：麵包＋甜點，拆開才知道', 150, 89, 6, 9, true, '隨機組合：麵包＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 550)
on conflict (id) do update set
  store_id = excluded.store_id, name = excluded.name, category = excluded.category,
  description = excluded.description, original_price = excluded.original_price,
  rescue_price = excluded.rescue_price, stock = excluded.stock,
  is_on_shelf = excluded.is_on_shelf, ingredients = excluded.ingredients,
  allergens = excluded.allergens, serving = excluded.serving,
  calories = excluded.calories,
  disposal_status = null, disposal_qty = null, disposed_at = null,
  disposal_reason = null, disposal_cost = null;

-- 3) 示範商品保存期限拉回今日（輕食三明治 18:00、其他今日打烊；只賣當天）
update public.products p
   set expires_at = (
     (now() at time zone 'Asia/Taipei')::date
     + case when p.category = '輕食三明治' then time '18:00' else s.closing_time end
   ) at time zone 'Asia/Taipei'
  from public.stores s
 where s.id = p.store_id
   and p.id::text like 'a0000000-0000-4000-8000-%';

-- 4) 清理 10 家以外門市的舊示範趨勢列（有真實訂單者改回真實賣出份數，不刪真實紀錄）
with real_sold as (
  select o.store_id,
         (o.created_at at time zone 'Asia/Taipei')::date as listing_date,
         sum(i.qty) as qty
    from public.orders o
    join public.order_items i on i.order_id = o.id
   where o.status <> 'cancelled'
   group by o.store_id, (o.created_at at time zone 'Asia/Taipei')::date
)
update public.daily_listings d
   set listed_count = r.qty, sold_count = r.qty, is_demo = false
  from real_sold r
 where d.store_id = r.store_id and d.listing_date = r.listing_date
   and d.is_demo
   and d.store_id not in (
           'e3bb68b0-567d-5800-839a-393b61c2413b',
           '5fd9aad6-5212-5960-8510-3af74340dbc8',
           '84350c95-92a1-541c-b044-978b06ededa0',
           '901aaeed-2778-5fcf-94be-96976c0aebeb',
           '9d9781e7-a692-5024-ad53-ee36bf8d098f',
           '5c3168b7-5077-5d1b-ae04-3e00845827db',
           '3d055066-1796-5e58-bc07-08a0eb97f6fd',
           '0aea8352-3307-552a-8c6d-115fa6e4349e',
           'f134efca-f827-5997-8141-b61e3c943e33',
           '52cbadee-caa1-577f-b35a-6feb0028bd01');

delete from public.daily_listings d
 where d.is_demo
   and d.store_id not in (
           'e3bb68b0-567d-5800-839a-393b61c2413b',
           '5fd9aad6-5212-5960-8510-3af74340dbc8',
           '84350c95-92a1-541c-b044-978b06ededa0',
           '901aaeed-2778-5fcf-94be-96976c0aebeb',
           '9d9781e7-a692-5024-ad53-ee36bf8d098f',
           '5c3168b7-5077-5d1b-ae04-3e00845827db',
           '3d055066-1796-5e58-bc07-08a0eb97f6fd',
           '0aea8352-3307-552a-8c6d-115fa6e4349e',
           'f134efca-f827-5997-8141-b61e3c943e33',
           '52cbadee-caa1-577f-b35a-6feb0028bd01');

-- 5) 重建 10 家示範門市近 30 日趨勢（固定公式 upsert，重跑不累積）：
--    每店每日上架 9–14 份；剩下份數依各店參數 0–5 份，
--    救回率約 65%–96% 有高低差，排行看得出順序；真實訂單份數更高時以真實為準。
with demo_stores(id, seed_offset, leftover_min, leftover_span) as (
  values
    ('e3bb68b0-567d-5800-839a-393b61c2413b'::uuid, 11, 1, 2),
    ('5fd9aad6-5212-5960-8510-3af74340dbc8'::uuid, 9, 2, 2),
    ('84350c95-92a1-541c-b044-978b06ededa0'::uuid, 5, 1, 3),
    ('901aaeed-2778-5fcf-94be-96976c0aebeb'::uuid, 3, 0, 3),
    ('9d9781e7-a692-5024-ad53-ee36bf8d098f'::uuid, 7, 3, 2),
    ('5c3168b7-5077-5d1b-ae04-3e00845827db'::uuid, 4, 1, 2),
    ('3d055066-1796-5e58-bc07-08a0eb97f6fd'::uuid, 8, 2, 3),
    ('0aea8352-3307-552a-8c6d-115fa6e4349e'::uuid, 2, 0, 2),
    ('f134efca-f827-5997-8141-b61e3c943e33'::uuid, 6, 2, 2),
    ('52cbadee-caa1-577f-b35a-6feb0028bd01'::uuid, 10, 3, 3)
),
real_sold as (
  select o.store_id,
         (o.created_at at time zone 'Asia/Taipei')::date as listing_date,
         sum(i.qty) as qty
    from public.orders o
    join public.order_items i on i.order_id = o.id
   where o.status <> 'cancelled'
     and o.store_id in (select id from demo_stores)
   group by o.store_id, (o.created_at at time zone 'Asia/Taipei')::date
),
demo_rows as (
  select s.id as store_id,
         (now() at time zone 'Asia/Taipei')::date - d as listing_date,
         9 + ((d * 3 + s.seed_offset) % 6) as listed_count,
         (9 + ((d * 3 + s.seed_offset) % 6))
           - (s.leftover_min + ((d + s.seed_offset) % s.leftover_span)) as sold_count
    from demo_stores s, generate_series(0, 29) as d
   where exists (select 1 from public.stores st where st.id = s.id)
)
insert into public.daily_listings (store_id, listing_date, listed_count, sold_count, is_demo)
select r.store_id, r.listing_date,
       greatest(r.listed_count, r.sold_count, coalesce(rs.qty, 0)),
       greatest(r.sold_count, coalesce(rs.qty, 0)),
       true
  from demo_rows r
  left join real_sold rs
    on rs.store_id = r.store_id and rs.listing_date = r.listing_date
on conflict (store_id, listing_date) do update set
  listed_count = excluded.listed_count,
  sold_count = excluded.sold_count,
  is_demo = true;

-- ============================================================
-- 第 21 段：點數交易流水（每筆入帳/扣點記錄交易後餘額）
-- ============================================================
-- ============================================================
-- 點數交易流水（可重複執行；upgrade-all.sql 第 21 段已含本檔）
-- 每筆入帳/扣點都記錄 delta 與交易完成當下 balance_after，
-- 通知可顯示「+10 點・餘額 40 點」「扣除 50 點・餘額 20 點」逐筆核對，
-- 不再把目前總額套用到歷史通知。
-- 歷史資料依訂單入帳、兌換扣點、任務入帳時間與目前餘額反推回填；
-- 之後的新交易由 RPC 在同一交易內直接寫入實際餘額。
-- ============================================================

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

alter table public.points_transactions enable row level security;
drop policy if exists points_transactions_read on public.points_transactions;
create policy points_transactions_read on public.points_transactions
  for select using (customer_id = auth.uid());

-- 歷史回填：以目前餘額為終點，依交易順序反推每筆交易後餘額。
-- 已有流水的來源不重複寫入；重跑本檔不會改動既有流水。
with point_events as (
  select o.customer_id,
         o.points_earned as delta,
         'order'::text as source_type,
         o.id::text as source_id,
         coalesce(o.completed_at, o.created_at) as created_at
    from public.orders o
   where o.customer_id is not null
     and o.status = 'completed'
     and coalesce(o.points_earned, 0) > 0
  union all
  select c.customer_id,
         -case c.amount when 20 then 50 when 45 then 100 when 100 then 200 end as delta,
         'coupon'::text as source_type,
         c.id::text as source_id,
         c.created_at
    from public.coupons c
   where c.amount in (20, 45, 100)
  union all
  select t.customer_id,
         t.points as delta,
         'task'::text as source_type,
         t.task_key || ':' || t.week_key::text as source_id,
         t.claimed_at as created_at
    from public.task_claims t
), computed as (
  select e.customer_id,
         e.delta,
         greatest(
           coalesce(cp.balance, 0)
           - (sum(e.delta) over (
                partition by e.customer_id
                order by e.created_at, e.source_type, e.source_id
                rows between current row and unbounded following
              ) - e.delta),
           0
         ) as balance_after,
         e.source_type,
         e.source_id,
         e.created_at
    from point_events e
    left join public.customer_points cp on cp.customer_id = e.customer_id
)
insert into public.points_transactions
  (customer_id, delta, balance_after, source_type, source_id, created_at)
select customer_id, delta, balance_after, source_type, source_id, created_at
  from computed
on conflict (customer_id, source_type, source_id) where source_id is not null
do nothing;

-- 兌換折價券：扣點與流水在同一交易寫入，流水保存扣後餘額。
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

-- 掃 QR 核銷：只發一次點，流水保存入帳後餘額。
create or replace function public.verify_pickup(p_order_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_portions int;
  v_points int;
  v_balance_after int;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  if v_order.pickup_code <> p_code then raise exception '取貨碼不正確'; end if;
  if v_order.status = 'completed' then raise exception '訂單已完成'; end if;
  if v_order.status = 'cancelled' then raise exception '訂單已取消'; end if;
  if v_order.pickup_at is not null
     and (v_order.pickup_at at time zone 'Asia/Taipei')::date
       <> (now() at time zone 'Asia/Taipei')::date then
    raise exception '這筆訂單不是今日取餐，不能核銷';
  end if;
  if coalesce(v_order.points_earned, 0) > 0 then raise exception '訂單已完成'; end if;

  select coalesce(sum(qty), 0) into v_portions
    from public.order_items where order_id = p_order_id;
  v_points := case when v_order.customer_id is null then 0 else v_portions * 10 end;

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
  end if;
end $$;

-- 本週任務領獎：入帳與流水在同一交易寫入，並回傳入帳後餘額。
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

do $$ begin
  alter publication supabase_realtime add table public.points_transactions;
exception when duplicate_object then null; end $$;

-- ============================================================
-- 第 22 段：取消退款／店家取消原因／報廢三處理／飲品不列入剩食／自動下架
-- 可重複執行。既有資料庫請跑完整 upgrade-all.sql，或只跑本檔。
-- ============================================================

-- 1) 訂單取消原因與退款狀態
alter table public.orders
  add column if not exists cancelled_by text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancellation_reason text,
  add column if not exists refund_status text;

alter table public.orders drop constraint if exists orders_cancelled_by_check;
alter table public.orders
  add constraint orders_cancelled_by_check
  check (cancelled_by is null or cancelled_by in ('customer', 'merchant'));

alter table public.orders drop constraint if exists orders_refund_status_check;
alter table public.orders
  add constraint orders_refund_status_check
  check (refund_status is null or refund_status in (
    'refund_to_original', 'no_refund_needed'
  ));

-- 已取消的線上付款舊訂單補退款狀態；消費者通知會說明退回原付款管道。
update public.orders
   set refund_status = case
         when payment_method in ('line_pay', 'pxpay_plus', 'jkopay')
           then 'refund_to_original'
         else 'no_refund_needed'
       end
 where status = 'cancelled' and refund_status is null;

-- 2) 報廢處理：丟掉 discard／員工 staff／社福 welfare；三種都計報廢成本。
alter table public.products
  add column if not exists disposal_status text,
  add column if not exists disposal_qty int,
  add column if not exists disposed_at timestamptz,
  add column if not exists disposal_reason text,
  add column if not exists disposal_cost int;

alter table public.products
  drop constraint if exists products_disposal_status_check;
update public.products
   set disposal_status = 'discard'
 where disposal_status = 'scrap';

update public.products
   set disposal_reason = coalesce(nullif(btrim(disposal_reason), ''), '未填原因（舊紀錄）'),
       disposal_cost = coalesce(disposal_cost, original_price * coalesce(disposal_qty, 0))
 where disposal_status in ('discard', 'staff', 'welfare');

alter table public.products
  add constraint products_disposal_status_check
  check (disposal_status is null or disposal_status in ('discard', 'staff', 'welfare'));

-- 3) 飲品現做、不列入剩食：移除既有咖啡飲品商品與示範商品。
--    過去訂單的 order_items 快照保留，product_id 依 FK 設為 null。
delete from public.products where category = '咖啡飲品';

update public.products
   set description = replace(replace(replace(description,
         '三明治＋飲品', '三明治＋甜點'),
         '糕點＋咖啡', '糕點＋輕食'),
         '麵包＋飲品', '麵包＋甜點'),
       ingredients = replace(replace(replace(ingredients,
         '三明治＋飲品', '三明治＋甜點'),
         '糕點＋咖啡', '糕點＋輕食'),
         '麵包＋飲品', '麵包＋甜點')
 where category = '盲包';

alter table public.products drop constraint if exists products_category_check;
alter table public.products
  add constraint products_category_check
  check (category in ('麵包糕點', '輕食三明治', '甜點蛋糕', '盲包'));

-- 4) 已過期／非今日／舊的無保存期限商品先下架，隔天不自動上架。
update public.products
   set is_on_shelf = false
 where is_on_shelf
   and (
     (expires_at is not null and (
       expires_at <= now()
       or (expires_at at time zone 'Asia/Taipei')::date
          <> (now() at time zone 'Asia/Taipei')::date
     ))
     or (expires_at is null
       and (created_at at time zone 'Asia/Taipei')::date
           < (now() at time zone 'Asia/Taipei')::date)
   );

-- 5) 取消 RPC：店家必須填原因；線上付款標記退款退回原付款管道。
drop function if exists public.cancel_order(uuid);
create or replace function public.cancel_order(
  p_order_id uuid,
  p_reason text default null
)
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
       set stock = stock + v_item.qty,
           sold_count = greatest(0, sold_count - v_item.qty)
     where id = v_item.product_id;
    update public.daily_listings
       set sold_count = greatest(0, sold_count - v_item.qty)
     where store_id = v_order.store_id
       and listing_date = (v_order.created_at at time zone 'Asia/Taipei')::date;
  end loop;

  if v_order.coupon_id is not null then
    update public.coupons
       set status = 'available', used_at = null, used_order_id = null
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

-- ============================================================
-- 第 24 段：門市英文拼音名改中文（fix-store-names-zh.sql）
-- ============================================================
-- ============================================================
-- 門市英文拼音名改中文顯示（可重複執行；upgrade-all.sql 第 24 段已含本檔）
-- ------------------------------------------------------------
-- 原因：全台門市清單來自公開清單彙整，少數分店在來源裡只有英文拼音名
-- （Banqiao Chongqing Store、Dapinglin Shop 等），匯入後選門市會顯示英文。
-- 前端已先以對照表改中文顯示（上傳 src 即生效）；本檔把資料庫名稱一併改中文，
-- 之後重跑 add-all-stores / upgrade-all 也不會變回英文。只改名稱/地址，不動訂單與商品。
-- ============================================================

update public.stores set name = 'L咖啡廳 板橋重慶門市' where name = 'L咖啡廳 Banqiao Chongqing Store';
update public.stores set name = 'L咖啡廳 大坪林門市' where name = 'L咖啡廳 Dapinglin Shop';
update public.stores set name = 'L咖啡廳 景平大勇門市' where name = 'L咖啡廳 Jingping Dayong Shop';
update public.stores set name = 'L咖啡廳 南勢角門市' where name = 'L咖啡廳 Nanshijiao Shop';
update public.stores set name = 'L咖啡廳 永安市場門市' where name = 'L咖啡廳 Yong''an Market';
update public.stores set name = 'L咖啡廳 民權成功門市' where name = 'L咖啡廳 Minquan Chenggong';
update public.stores set name = 'L咖啡廳 內湖三民門市' where name = 'L咖啡廳 Neihu Sanmin';
update public.stores set name = 'L咖啡廳 台積電十二廠六期門市' where name = 'L咖啡廳 台積電12P6門市';
update public.stores set name = 'L咖啡廳 台積電十二廠八期門市' where name = 'L咖啡廳 台積電12P8門市';
update public.stores set name = 'L咖啡廳 中壢太平洋門市' where name = 'L咖啡廳 中壢SOGO門市';
update public.stores set name = 'L咖啡廳 環球青埔門市' where name = 'L咖啡廳 環球A19門市';
update public.stores set name = 'L咖啡廳 環球林口門市' where name = 'L咖啡廳 環球A8門市';
update public.stores set name = 'L咖啡廳 外貿協會門市' where name = 'L咖啡廳 TICC外貿協會門市';
update public.stores set name = 'L咖啡廳 青少年育樂中心門市' where name = 'L咖啡廳 Y17門市';
update public.stores set name = 'L咖啡廳 內湖購物中心門市' where name = 'L咖啡廳 內湖CityLink門市';
update public.stores set name = 'L咖啡廳 南港購物中心門市' where name = 'L咖啡廳 南港CITYLINK門市';
update public.stores set name = 'L咖啡廳 景美門市' where name = 'L咖啡廳 景美SOHO門市';

update public.stores set address = '基隆市中正區德義里信一路168號1樓' where address = '1f, No. 168號信一路德義里中正區基隆市';
update public.stores set address = '桃園市中壢區青埔里高鐵站前東路一段1號1樓' where address = '1樓, No. 1號高鐵站前東路一段青埔里中壢區桃園市';
update public.stores set address = '臺北市信義區永吉里松山路11號3樓' where address = '3樓, No. 11號松山路永吉里信義區臺北市';
update public.stores set address = '高雄市新興區正氣里青年一路210號' where address = '210號, No. 210號青年一路正氣里新興區高雄市';
update public.stores set address = '雲林縣斗六市龍潭里大學路三段123號雲泰表演廳' where address = '雲林縣斗六市龍潭里大學路三段123號雲泰表演廳 EZ Plus';

-- ============================================================
-- 第 25 段：全面檢查修正（權限／報廢完整性／訂單狀態競態）
-- 可重複執行。消費者不可把自己改成店家；核銷必須先確認可取貨；
-- 取消只把仍可賣商品回庫存，過期券不再退回可用。
-- ============================================================

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid() and role = public.my_role()
              and store_id is not distinct from public.my_store());

-- 舊報廢列先補齊，再用 constraint 擋不完整報廢。
update public.products
   set disposal_qty = greatest(coalesce(disposal_qty, stock, 1), 1),
       disposed_at = coalesce(disposed_at, created_at, now()),
       disposal_reason = coalesce(nullif(btrim(disposal_reason), ''), '未填原因（舊紀錄）'),
       disposal_cost = coalesce(disposal_cost,
         original_price * greatest(coalesce(disposal_qty, stock, 1), 1)),
       is_on_shelf = false
 where disposal_status in ('discard', 'staff', 'welfare');
update public.products
   set disposal_qty = null, disposed_at = null,
       disposal_reason = null, disposal_cost = null
 where disposal_status is null;
alter table public.products drop constraint if exists products_disposal_complete_check;
alter table public.products add constraint products_disposal_complete_check check (
  (disposal_status is null and disposal_qty is null and disposed_at is null
   and disposal_reason is null and disposal_cost is null)
  or
  (disposal_status in ('discard', 'staff', 'welfare')
   and disposal_qty > 0 and disposed_at is not null
   and nullif(btrim(disposal_reason), '') is not null
   and disposal_cost >= 0)
);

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
grant execute on function public.update_order_status(uuid, text) to authenticated;

create or replace function public.verify_pickup(p_order_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_portions int;
  v_points int;
  v_balance_after int;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  if v_order.pickup_code <> p_code then raise exception '取貨碼不正確'; end if;
  if v_order.status = 'completed' then raise exception '訂單已完成'; end if;
  if v_order.status = 'cancelled' then raise exception '訂單已取消'; end if;
  if v_order.status <> 'ready' then raise exception '請先確認訂單・可取貨，再掃 QR 核銷'; end if;
  if v_order.pickup_at is not null
     and (v_order.pickup_at at time zone 'Asia/Taipei')::date
       <> (now() at time zone 'Asia/Taipei')::date then
    raise exception '這筆訂單不是今日取餐，不能核銷';
  end if;
  if coalesce(v_order.points_earned, 0) > 0 then raise exception '訂單已完成'; end if;

  select coalesce(sum(qty), 0) into v_portions
    from public.order_items where order_id = p_order_id;
  v_points := case when v_order.customer_id is null then 0 else v_portions * 10 end;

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
  end if;
end $$;
grant execute on function public.verify_pickup(uuid, text) to authenticated;


-- 第 26 段：逾時未取餐不退款、款項捐出（refund_status='donated_no_show'）
-- cancel_order 其餘邏輯不變，只改 refund_status 判斷。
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
  -- 逾時未取：折價券不退回（跟線上付款不退款、捐出同一原則）
  if v_order.coupon_id is not null and coalesce(v_reason, '') not like '%逾時未取%' then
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
           when v_reason like '%逾時未取%' and payment_method in ('line_pay', 'pxpay_plus', 'jkopay')
             then 'donated_no_show'
           when payment_method in ('line_pay', 'pxpay_plus', 'jkopay')
             then 'refund_to_original'
           else 'no_refund_needed'
         end
   where id = p_order_id;
end $$;
grant execute on function public.cancel_order(uuid, text) to authenticated;

-- 第 27 段：消費者端也能觸發自己逾時未取訂單的自動取消（後台沒開也成立）
create or replace function public.expire_no_show_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_item record;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then return; end if;
  if v_order.customer_id <> auth.uid() then return; end if;
  if v_order.status in ('completed', 'cancelled') then return; end if;
  if v_order.pickup_at is null or now() < v_order.pickup_at + interval '30 minutes' then return; end if;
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
  -- 逾時未取：折價券不退回、線上付款不退款捐出
  update public.orders
     set status = 'cancelled', cancelled_by = 'merchant', cancelled_at = now(),
         cancellation_reason = '逾時未取餐，訂單已自動取消',
         refund_status = case when payment_method in ('line_pay', 'pxpay_plus', 'jkopay')
                              then 'donated_no_show' else 'no_refund_needed' end
   where id = p_order_id;
end $$;
grant execute on function public.expire_no_show_order(uuid) to authenticated;

-- 已被舊版退回的逾時未取折價券，收回為已使用（不退回）
update public.coupons c
   set status = 'used'
  from public.orders o
 where c.used_order_id = o.id
   and o.status = 'cancelled'
   and o.cancellation_reason like '%逾時未取%';

-- ============================================================
-- 第 28 段：本月完成取貨滿 10 份，自動送 NT$30 折價券（每月一次）
-- 可重複執行。依台北月份計算「已完成取貨」份數；掃 QR 核銷當下
-- 檢查，達到 10 份就發券。source_key 唯一索引保證同一人同一月
-- 只發一張，重跑 SQL、重複核銷都不會重複發。效期 30 天。
-- ============================================================

alter table public.coupons add column if not exists source_key text;
create unique index if not exists coupons_customer_source_unique
  on public.coupons (customer_id, source_key)
  where source_key is not null;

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

-- 核銷函數沿用第 25 段最終版，只在完成取貨後多一步月曆獎勵檢查。
create or replace function public.verify_pickup(p_order_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_portions int;
  v_points int;
  v_balance_after int;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  if v_order.pickup_code <> p_code then raise exception '取貨碼不正確'; end if;
  if v_order.status = 'completed' then raise exception '訂單已完成'; end if;
  if v_order.status = 'cancelled' then raise exception '訂單已取消'; end if;
  if v_order.status <> 'ready' then raise exception '請先確認訂單・可取貨，再掃 QR 核銷'; end if;
  if v_order.pickup_at is not null
     and (v_order.pickup_at at time zone 'Asia/Taipei')::date
       <> (now() at time zone 'Asia/Taipei')::date then
    raise exception '這筆訂單不是今日取餐，不能核銷';
  end if;
  if coalesce(v_order.points_earned, 0) > 0 then raise exception '訂單已完成'; end if;

  select coalesce(sum(qty), 0) into v_portions
    from public.order_items where order_id = p_order_id;
  v_points := case when v_order.customer_id is null then 0 else v_portions * 10 end;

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
grant execute on function public.verify_pickup(uuid, text) to authenticated;

-- 回填本月：跑這段之前本月就已滿 10 份的人，現在就補發（已發過不重複）。
do $$
declare r record;
begin
  for r in
    select distinct customer_id
      from public.orders
     where status = 'completed'
       and customer_id is not null
       and date_trunc('month', coalesce(completed_at, created_at) at time zone 'Asia/Taipei')
           = date_trunc('month', now() at time zone 'Asia/Taipei')
  loop
    perform public.award_monthly_coupon(r.customer_id, now());
  end loop;
end $$;
