-- ============================================================
-- L咖啡廳惜食平台「示範重置」（教授示範 / 截圖前執行）
--
-- ⚠️ 這支會清空全部營運數據，不要併入 upgrade-all.sql，也不要沒事重跑。
--    保留：全台門市清單、Auth 帳號與 profiles（其他帳號的訂單/點數/券會被清掉）。
--    清空：訂單、訂單明細、商品、每日上架趨勢、點數、點數流水、折價券、任務領取。
--    重建：10 家台中示範分店近 30 天數據（每店每日上架 9–14 份、
--          救回率 65%–90%，訂單份數與趨勢賣出對齊、報廢份數與剩下對齊）、
--          今日在架商品、報廢明細（丟掉/員工/社福）、取消訂單、
--          示範消費者每種通知各 1 則（共 9 則，見下）、點數 130 點。
--
-- 跑法（Supabase SQL Editor 整份貼上、一次 Run）：
--   1. 先確認已跑過最新 upgrade-all.sql，且已依 README 建立
--      demo@lcafe.example / merchant@lcafe.example 兩個示範帳號。
--   2. 示範或截圖前跑本檔一次；不要再跑 seed.sql（會疊加舊示範訂單）。
--   3. 時間全部遵守規則：各店惜食時段＝打烊前 5 小時至打烊前 1 小時，
--      取餐不晚於保存期限；上架/下單/取餐/取消/報廢都不排在凌晨或時段外。
--      為了同時有「已完成、可取貨、取餐提醒」且不造假未來完成時間，
--      本檔只能在台北時間 18:45–19:45 執行（示範店時段重疊且已累積今日訂單）；
--      不在這個時間會直接中止、不清空。跑完就打開消費者前台截圖最完整。
--   4. 今日商品在各店時段開始上架，保存期限依各店打烊時間：
--      輕食三明治至時段結束（打烊前 1 小時），其他至打烊前 30 分鐘。
--
-- 示範消費者通知（登入 demo 一鍵帳號、通知設定全開時，各 1 則）：
--   商家已取消訂單、退款（自己取消線上付款）、可取貨、取餐提醒、
--   點數入帳、任務點數入帳（上週領取）、任務完成可領（本週第一單）、
--   折價券兌換扣點、折價券即將到期。
-- 示範個人資料：林小安 / 0912345678；可用點數 130、累計 230（幼苗等級），
--   錢包有 2 張 NT$20 券（一張 2 天後到期、一張剛兌換），可現場再換券示範。
-- ============================================================

begin;

-- 舊資料庫欄位/資料表補齊（已跑 upgrade-all 者不影響）
alter table public.stores add column if not exists city text not null default '';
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
alter table public.orders add column if not exists discount_amount int not null default 0;
alter table public.orders add column if not exists points_earned int not null default 0;
alter table public.orders add column if not exists coupon_id uuid;
alter table public.orders add column if not exists payment_method text not null default 'pay_at_store';
alter table public.orders add column if not exists payment_status text not null default 'pay_at_store';
alter table public.orders add column if not exists pickup_at timestamptz;
alter table public.orders add column if not exists pickup_start_at timestamptz;
alter table public.orders add column if not exists pickup_end_at timestamptz;
alter table public.orders add column if not exists note text not null default '';
alter table public.orders add column if not exists cancelled_by text;
alter table public.orders add column if not exists cancelled_at timestamptz;
alter table public.orders add column if not exists cancellation_reason text;
alter table public.orders add column if not exists refund_status text;
alter table public.order_items add column if not exists expires_at_snapshot timestamptz;
alter table public.order_items add column if not exists pickup_start_at timestamptz;
alter table public.order_items add column if not exists pickup_end_at timestamptz;
alter table public.daily_listings add column if not exists is_demo boolean not null default false;
create table if not exists public.customer_points (
  customer_id uuid primary key references public.profiles(id) on delete cascade,
  balance int not null default 0 check (balance >= 0),
  lifetime_points int not null default 0 check (lifetime_points >= 0),
  updated_at timestamptz not null default now()
);
alter table public.customer_points
  add column if not exists lifetime_points int not null default 0 check (lifetime_points >= 0);
create table if not exists public.task_claims (
  customer_id uuid not null references public.profiles(id) on delete cascade,
  task_key text not null,
  week_key date not null,
  points int not null check (points > 0),
  claimed_at timestamptz not null default now(),
  primary key (customer_id, task_key, week_key)
);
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

-- 示範帳號不存在就整份中止（不先清空再失敗）
do $$
begin
  if not exists (select 1 from auth.users where email = 'demo@lcafe.example')
     or not exists (select 1 from auth.users where email = 'merchant@lcafe.example') then
    raise exception '找不到示範帳號：請先依 README 第 2 步建立 demo@lcafe.example 與 merchant@lcafe.example，再跑本檔';
  end if;
  if (now() at time zone 'Asia/Taipei')::time < time '18:45'
     or (now() at time zone 'Asia/Taipei')::time > time '19:45' then
    raise exception '示範重置只能在台北時間 18:45–19:45 執行：這樣今日訂單、取餐提醒與保存期限才同時符合惜食時段，不會出現凌晨下單或未來已完成';
  end if;
end $$;

-- 10 家示範分店（全台清單內的真實分店；其餘門市保留不動）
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

-- 示範個人資料（一般示範姓名/電話）
insert into public.profiles (id, role, name, phone, store_id)
select id,
  case email when 'demo@lcafe.example' then 'customer' else 'merchant' end,
  case email when 'demo@lcafe.example' then '林小安' else '林店長' end,
  case email when 'demo@lcafe.example' then '0912345678' else '0987654321' end,
  null
from auth.users
where email in ('demo@lcafe.example', 'merchant@lcafe.example')
on conflict (id) do update set role = excluded.role, name = excluded.name,
  phone = excluded.phone, store_id = excluded.store_id;

-- 清空全部營運數據（門市與帳號保留）
update public.orders set coupon_id = null where coupon_id is not null;
update public.coupons set used_order_id = null where used_order_id is not null;
delete from public.points_transactions;
delete from public.task_claims;
delete from public.coupons;
delete from public.customer_points;
delete from public.order_items;
delete from public.orders;
delete from public.products;
delete from public.daily_listings;

-- 今日在架商品（31 項；庫存是「今天賣剩下的份數」，與今日上架/賣出對齊，
-- 不是一早的滿庫存，所以每店只剩 3–4 份，符合惜食時段的常理）
insert into public.products (id, store_id, name, category, description, original_price, rescue_price, stock, sold_count, is_on_shelf, ingredients, allergens, serving, calories, expires_at, created_at) values
  ('a0000000-0000-4000-8000-000000000001', 'e3bb68b0-567d-5800-839a-393b61c2413b', '經典可頌組合', '麵包糕點', '今日現烤可頌，售完為止', 110, 65, 1, 0, true, '麵粉、奶油、雞蛋、牛奶、糖、酵母', '麩質、蛋、奶', '2 個・約 120g', 380, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000002', 'e3bb68b0-567d-5800-839a-393b61c2413b', '火腿起司三明治', '輕食三明治', '火腿起司配生菜番茄，清爽剛好', 125, 75, 1, 0, true, '吐司、火腿、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 180g', 420, ((now() at time zone 'Asia/Taipei')::date + time '20:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000003', 'e3bb68b0-567d-5800-839a-393b61c2413b', '焦糖千層蛋糕', '甜點蛋糕', '冷藏保存，當日食用', 135, 80, 0, 0, true, '酥皮、奶油、牛奶、雞蛋、糖、焦糖', '麩質、蛋、奶', '1 片・約 90g', 360, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000005', '5fd9aad6-5212-5960-8510-3af74340dbc8', '燻雞起司貝果', '輕食三明治', '貝果夾燻雞與起司', 120, 70, 1, 0, true, '貝果、燻雞肉、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 個・約 190g', 460, ((now() at time zone 'Asia/Taipei')::date + time '20:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000006', '5fd9aad6-5212-5960-8510-3af74340dbc8', '丹麥菠蘿麵包', '麵包糕點', '酥皮菠蘿，今日出爐', 80, 48, 1, 0, true, '麵粉、奶油、雞蛋、牛奶、糖', '麩質、蛋、奶', '1 個・約 100g', 340, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000007', '5fd9aad6-5212-5960-8510-3af74340dbc8', '提拉米蘇', '甜點蛋糕', '冷藏甜點，當日食用', 140, 85, 1, 0, true, '馬斯卡彭起司、手指餅乾、咖啡、可可粉、雞蛋、糖', '麩質、蛋、奶', '1 片・約 95g', 380, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000009', '84350c95-92a1-541c-b044-978b06ededa0', '香烤雞腿三明治', '輕食三明治', '雞腿排與生菜', 130, 78, 1, 0, true, '吐司、雞腿排、生菜、番茄、美乃滋', '麩質、蛋、大豆', '1 份・約 200g', 480, ((now() at time zone 'Asia/Taipei')::date + time '20:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000010', '84350c95-92a1-541c-b044-978b06ededa0', '田園蔬食三明治', '輕食三明治', '蔬食輕食，清爽無負擔', 115, 68, 1, 0, true, '吐司、生菜、番茄、小黃瓜、起司、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 170g', 380, ((now() at time zone 'Asia/Taipei')::date + time '20:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000011', '84350c95-92a1-541c-b044-978b06ededa0', '肉桂捲', '麵包糕點', '肉桂香氣，今日出爐', 90, 52, 1, 0, true, '麵粉、奶油、雞蛋、牛奶、糖、肉桂', '麩質、蛋、奶', '1 個・約 110g', 390, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000012', 'e3bb68b0-567d-5800-839a-393b61c2413b', '驚喜盲包', '盲包', '隨機組合：麵包＋甜點，拆開才知道', 150, 89, 1, 0, true, '隨機組合：麵包＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 550, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000013', '5fd9aad6-5212-5960-8510-3af74340dbc8', '驚喜盲包', '盲包', '隨機組合：三明治＋甜點，拆開才知道', 160, 95, 1, 0, true, '隨機組合：三明治＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、大豆，過敏者請先詢問店員', '1 袋・約 2–3 項', 550, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000014', '84350c95-92a1-541c-b044-978b06ededa0', '驚喜盲包', '盲包', '隨機組合：糕點＋輕食，拆開才知道', 145, 85, 1, 0, true, '隨機組合：糕點＋輕食，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 520, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000015', '901aaeed-2778-5fcf-94be-96976c0aebeb', '原味貝果', '麵包糕點', '無夾餡貝果，今日出爐', 75, 45, 1, 0, true, '麵粉、酵母、糖、鹽', '麩質', '1 個・約 95g', 260, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000016', '901aaeed-2778-5fcf-94be-96976c0aebeb', '火腿起司三明治', '輕食三明治', '火腿起司配生菜番茄，清爽剛好', 125, 75, 1, 0, true, '吐司、火腿、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 180g', 420, ((now() at time zone 'Asia/Taipei')::date + time '20:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000017', '901aaeed-2778-5fcf-94be-96976c0aebeb', '驚喜盲包', '盲包', '隨機組合：麵包＋甜點，拆開才知道', 150, 89, 1, 0, true, '隨機組合：麵包＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶，過敏者請先詢問店員', '1 袋・約 2–3 項', 520, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000018', '9d9781e7-a692-5024-ad53-ee36bf8d098f', '丹麥菠蘿麵包', '麵包糕點', '酥皮菠蘿，今日出爐', 80, 48, 2, 0, true, '麵粉、奶油、雞蛋、牛奶、糖', '麩質、蛋、奶', '1 個・約 100g', 340, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000019', '9d9781e7-a692-5024-ad53-ee36bf8d098f', '燻雞起司貝果', '輕食三明治', '貝果夾燻雞與起司', 120, 70, 1, 0, true, '貝果、燻雞肉、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 個・約 190g', 460, ((now() at time zone 'Asia/Taipei')::date + time '20:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000020', '9d9781e7-a692-5024-ad53-ee36bf8d098f', '驚喜盲包', '盲包', '隨機組合：三明治＋甜點，拆開才知道', 155, 92, 1, 0, true, '隨機組合：三明治＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、大豆，過敏者請先詢問店員', '1 袋・約 2–3 項', 560, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000021', '5c3168b7-5077-5d1b-ae04-3e00845827db', '肉桂捲', '麵包糕點', '肉桂香氣，今日出爐', 90, 52, 1, 0, true, '麵粉、奶油、雞蛋、牛奶、糖、肉桂', '麩質、蛋、奶', '1 個・約 110g', 390, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000022', '5c3168b7-5077-5d1b-ae04-3e00845827db', '田園蔬食三明治', '輕食三明治', '蔬食輕食，清爽無負擔', 115, 68, 1, 0, true, '吐司、生菜、番茄、小黃瓜、起司、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 170g', 380, ((now() at time zone 'Asia/Taipei')::date + time '20:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000023', '5c3168b7-5077-5d1b-ae04-3e00845827db', '驚喜盲包', '盲包', '隨機組合：糕點＋輕食，拆開才知道', 145, 85, 1, 0, true, '隨機組合：糕點＋輕食，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 520, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000024', '3d055066-1796-5e58-bc07-08a0eb97f6fd', '焦糖千層蛋糕', '甜點蛋糕', '冷藏保存，當日食用', 135, 80, 2, 0, true, '酥皮、奶油、牛奶、雞蛋、糖、焦糖', '麩質、蛋、奶', '1 片・約 90g', 360, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000025', '3d055066-1796-5e58-bc07-08a0eb97f6fd', '香烤雞腿三明治', '輕食三明治', '雞腿排與生菜', 130, 78, 1, 0, true, '吐司、雞腿排、生菜、番茄、美乃滋', '麩質、蛋、大豆', '1 份・約 200g', 480, ((now() at time zone 'Asia/Taipei')::date + time '20:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000026', '3d055066-1796-5e58-bc07-08a0eb97f6fd', '驚喜盲包', '盲包', '隨機組合：麵包＋甜點，拆開才知道', 150, 89, 1, 0, true, '隨機組合：麵包＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 550, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000027', '0aea8352-3307-552a-8c6d-115fa6e4349e', '提拉米蘇', '甜點蛋糕', '冷藏甜點，當日食用', 140, 85, 1, 0, true, '馬斯卡彭起司、手指餅乾、咖啡、可可粉、雞蛋、糖', '麩質、蛋、奶', '1 片・約 95g', 380, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000028', '0aea8352-3307-552a-8c6d-115fa6e4349e', '火腿起司三明治', '輕食三明治', '火腿起司配生菜番茄，清爽剛好', 125, 75, 1, 0, true, '吐司、火腿、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 180g', 420, ((now() at time zone 'Asia/Taipei')::date + time '20:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000029', '0aea8352-3307-552a-8c6d-115fa6e4349e', '驚喜盲包', '盲包', '隨機組合：三明治＋甜點，拆開才知道', 160, 95, 1, 0, true, '隨機組合：三明治＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、大豆，過敏者請先詢問店員', '1 袋・約 2–3 項', 550, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000030', 'f134efca-f827-5997-8141-b61e3c943e33', '經典可頌組合', '麵包糕點', '今日現烤可頌，售完為止', 110, 65, 2, 0, true, '麵粉、奶油、雞蛋、牛奶、糖、酵母', '麩質、蛋、奶', '2 個・約 120g', 380, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000032', 'f134efca-f827-5997-8141-b61e3c943e33', '驚喜盲包', '盲包', '隨機組合：糕點＋輕食，拆開才知道', 145, 85, 2, 0, true, '隨機組合：糕點＋輕食，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 520, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000033', '52cbadee-caa1-577f-b35a-6feb0028bd01', '丹麥菠蘿麵包', '麵包糕點', '酥皮菠蘿，今日出爐', 80, 48, 2, 0, true, '麵粉、奶油、雞蛋、牛奶、糖', '麩質、蛋、奶', '1 個・約 100g', 340, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei'),
  ('a0000000-0000-4000-8000-000000000035', '52cbadee-caa1-577f-b35a-6feb0028bd01', '驚喜盲包', '盲包', '隨機組合：麵包＋甜點，拆開才知道', 150, 89, 1, 0, true, '隨機組合：麵包＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 550, ((now() at time zone 'Asia/Taipei')::date + time '21:00') at time zone 'Asia/Taipei', ((now() at time zone 'Asia/Taipei')::date + time '16:00') at time zone 'Asia/Taipei');

-- 今日商品時間依各店打烊時間正規化：時段開始上架；
-- 三明治保存至時段結束（打烊前 1 小時），其他保存至打烊前 30 分鐘。
update public.products p
   set created_at = (((now() at time zone 'Asia/Taipei')::date
         + (st.closing_time - interval '5 hours')) at time zone 'Asia/Taipei'),
       expires_at = (((now() at time zone 'Asia/Taipei')::date
         + (st.closing_time - case when p.category = '輕食三明治'
              then interval '1 hour' else interval '30 minutes' end))
         at time zone 'Asia/Taipei')
  from public.stores st
 where st.id = p.store_id
   and p.id::text like 'a0000000-0000-4000-8000-%';

-- 各示範分店參數：quality=救回率水準；today_* = 今日上架組成
-- （今日上架 = 今日賣出 + 目前庫存 + 今日已報廢）
create temp table demo_store_params on commit drop as
select * from (values
  (0, 'e3bb68b0-567d-5800-839a-393b61c2413b'::uuid, 0.82::numeric, 3, 1, 9),
  (1, '5fd9aad6-5212-5960-8510-3af74340dbc8'::uuid, 0.78::numeric, 4, 0, 9),
  (2, '84350c95-92a1-541c-b044-978b06ededa0'::uuid, 0.85::numeric, 4, 0, 10),
  (3, '901aaeed-2778-5fcf-94be-96976c0aebeb'::uuid, 0.88::numeric, 3, 0, 7),
  (4, '9d9781e7-a692-5024-ad53-ee36bf8d098f'::uuid, 0.72::numeric, 4, 0, 8),
  (5, '5c3168b7-5077-5d1b-ae04-3e00845827db'::uuid, 0.80::numeric, 3, 0, 8),
  (6, '3d055066-1796-5e58-bc07-08a0eb97f6fd'::uuid, 0.76::numeric, 4, 0, 8),
  (7, '0aea8352-3307-552a-8c6d-115fa6e4349e'::uuid, 0.90::numeric, 3, 0, 9),
  (8, 'f134efca-f827-5997-8141-b61e3c943e33'::uuid, 0.74::numeric, 4, 0, 9),
  (9, '52cbadee-caa1-577f-b35a-6feb0028bd01'::uuid, 0.68::numeric, 3, 0, 7)
) as t(idx, store_id, quality, today_stock, today_scrap, today_sold);

create temp table demo_catalog on commit drop as
select p.*,
  row_number() over (partition by p.store_id order by p.id)::int as rn,
  count(*) over (partition by p.store_id)::int as cnt
from public.products p
where p.id::text like 'a0000000-0000-4000-8000-%';

do $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_now timestamptz := now();
  v_week date := v_today - (extract(isodow from v_today)::int - 1);
  v_recent_date date := greatest(v_week, v_today - 1);
  v_recent_d int := v_today - v_recent_date;
  v_demo_id uuid;
  v_counter int := 0;
  v_surnames text[] := array['林','陳','張','李','王','劉','黃','吳','蔡','楊','許','鄭','謝','郭','洪','曾','邱','廖','賴','周','徐','蘇','葉','莊'];
  v_given text[] := array['小慧','家豪','怡君','志明','佳穎','建宏','佩珊','宗翰','雅婷','俊傑','淑芬','冠宇','欣怡','柏翰','美玲','承恩','子涵','郁婷','哲維','宜蓁','明哲','思妤','建志','心怡'];
  v_payments text[] := array['line_pay','pxpay_plus','jkopay','pay_at_store'];
  v_methods text[] := array['discard','discard','discard','discard','discard','staff','staff','staff','welfare','welfare'];
  v_reasons text[] := array['時段結束未售完','時段結束未售完','保存期限到期','時段結束未售完','外觀不佳'];
  s record;
  prod record;
  d int;
  v_date date;
  v_listed int;
  v_sold int;
  v_leftover int;
  v_rate numeric;
  v_remaining int;
  v_slot int;
  v_qty int;
  v_status text;
  v_customer_id uuid;
  v_customer_name text;
  v_name_idx int;
  v_created timestamptz;
  v_pickup timestamptz;
  v_completed timestamptz;
  v_payment text;
  v_order_id uuid;
  v_demo_pre_id uuid;
  v_demo_old_ids uuid[] := '{}';
  v_demo_recent_id uuid;
  v_demo_recent_completed timestamptz;
  v_coupon_old_id uuid;
  v_coupon_new_id uuid;
  v_coupon_new_created timestamptz;
begin
  select u.id into v_demo_id from auth.users u where u.email = 'demo@lcafe.example';

  -- 近一個月之前少量熟客訂單（讓「熟客」不是 0；不計入近 30 天趨勢）
  for s in select p.*, st.closing_time from demo_store_params p join public.stores st on st.id = p.store_id where p.idx <= 3 order by p.idx loop
    v_counter := v_counter + 1;
    v_date := v_today - (33 + s.idx);
    v_name_idx := s.idx * 36 + 25;
    select * into prod from demo_catalog
     where store_id = s.store_id and rn = 1;
    v_pickup := (v_date + (s.closing_time - interval '4 hours')) at time zone 'Asia/Taipei';
    insert into public.orders (order_no, customer_id, customer_name, store_id, status, total,
      discount_amount, points_earned, payment_method, payment_status, pickup_code,
      pickup_at, pickup_start_at, pickup_end_at, created_at, completed_at)
    values ('L-' || to_char(v_date, 'YYMMDD') || '-' || lpad(v_counter::text, 4, '0'),
      null, v_surnames[1 + (v_name_idx % 24)] || v_given[1 + ((v_name_idx / 24) % 24)],
      s.store_id, 'completed', prod.rescue_price * 2, 0, 0,
      v_payments[1 + (v_counter % 4)],
      case when v_payments[1 + (v_counter % 4)] = 'pay_at_store' then 'pay_at_store' else 'demo_paid' end,
      lpad((100000 + (v_counter * 7919) % 900000)::text, 6, '0'),
      v_pickup, v_pickup, v_pickup, v_pickup - interval '50 minutes', v_pickup + interval '12 minutes')
    returning id into v_order_id;
    insert into public.order_items (order_id, product_id, name_snapshot, category_snapshot, price, qty,
      expires_at_snapshot, pickup_start_at, pickup_end_at)
    values (v_order_id, prod.id, prod.name, prod.category, prod.rescue_price, 2,
      (v_date + (s.closing_time - case when prod.category = '輕食三明治' then interval '1 hour' else interval '30 minutes' end)) at time zone 'Asia/Taipei', v_pickup, v_pickup);
  end loop;

  -- 示範消費者 35 天前一筆完成訂單（點數流水起點之後）
  v_counter := v_counter + 1;
  v_date := v_today - 35;
  select * into prod from demo_catalog
   where store_id = 'e3bb68b0-567d-5800-839a-393b61c2413b' and name = '經典可頌組合';
  v_pickup := (v_date + time '17:30') at time zone 'Asia/Taipei';
  insert into public.orders (order_no, customer_id, customer_name, store_id, status, total,
    discount_amount, points_earned, payment_method, payment_status, pickup_code,
    pickup_at, pickup_start_at, pickup_end_at, created_at, completed_at)
  values ('L-' || to_char(v_date, 'YYMMDD') || '-' || lpad(v_counter::text, 4, '0'),
    v_demo_id, '林小安', prod.store_id, 'completed', prod.rescue_price * 2, 0, 20,
    'line_pay', 'demo_paid',
    lpad((100000 + (v_counter * 7919) % 900000)::text, 6, '0'),
    v_pickup, v_pickup, v_pickup, v_pickup - interval '25 minutes', v_pickup + interval '12 minutes')
  returning id into v_demo_pre_id;
  insert into public.order_items (order_id, product_id, name_snapshot, category_snapshot, price, qty,
    expires_at_snapshot, pickup_start_at, pickup_end_at)
  values (v_demo_pre_id, prod.id, prod.name, prod.category, prod.rescue_price, 2,
    (v_date + time '21:30') at time zone 'Asia/Taipei', v_pickup, v_pickup);

  -- 近 30 天：逐日逐店產生趨勢、報廢、訂單（三者份數對齊）
  for d in reverse 29..0 loop
    v_date := v_today - d;
    for s in select p.*, st.closing_time
               from demo_store_params p
               join public.stores st on st.id = p.store_id
              order by p.idx loop
      if d = 0 then
        v_sold := s.today_sold;
        v_leftover := s.today_stock + s.today_scrap;
        v_listed := v_sold + v_leftover;
      else
        v_listed := 9 + ((d * 5 + s.idx * 7) % 6);
        v_rate := least(0.90, greatest(0.66,
          s.quality + (((d * 7 + s.idx * 3) % 5) - 2) * 0.03));
        v_leftover := greatest(ceil(v_listed * 0.10)::int,
          least(floor(v_listed * 0.35)::int, round(v_listed * (1 - v_rate))::int));
        v_sold := v_listed - v_leftover;
      end if;

      insert into public.daily_listings (store_id, listing_date, listed_count, sold_count, is_demo)
      values (s.store_id, v_date, v_listed, v_sold, true);

      -- 報廢明細：剩下份數一筆記錄（今日只有台中科大 1 份外觀不佳）
      if (d > 0 and v_leftover > 0) or (d = 0 and s.today_scrap > 0) then
        select * into prod from demo_catalog
         where store_id = s.store_id
           and rn = case when d = 0 then 3 else 1 + ((d + s.idx) % cnt) end;
        insert into public.products (store_id, name, category, description, original_price,
          rescue_price, stock, sold_count, is_on_shelf, ingredients, allergens, serving,
          calories, expires_at, disposal_status, disposal_qty, disposed_at,
          disposal_reason, disposal_cost, created_at)
        values (s.store_id, prod.name, prod.category, prod.description, prod.original_price,
          prod.rescue_price, 0, 0, false, prod.ingredients, prod.allergens, prod.serving,
          prod.calories,
          (v_date + (s.closing_time - case when prod.category = '輕食三明治'
              then interval '1 hour' else interval '30 minutes' end))
            at time zone 'Asia/Taipei',
          case when d = 0 then 'discard' else v_methods[1 + ((d + s.idx) % 10)] end,
          case when d = 0 then 1 else v_leftover end,
          case when d = 0 then v_now - interval '30 minutes'
               else (v_date + (s.closing_time - interval '30 minutes')) at time zone 'Asia/Taipei' end,
          case when d = 0 then '外觀不佳' else v_reasons[1 + ((d + s.idx) % 5)] end,
          prod.original_price * (case when d = 0 then 1 else v_leftover end),
          (v_date + (s.closing_time - interval '5 hours')) at time zone 'Asia/Taipei');
      end if;

      -- 賣出份數拆成訂單（每單 1–3 份，合計 = 當日賣出）
      v_remaining := v_sold;
      v_slot := 0;
      while v_remaining > 0 loop
        v_slot := v_slot + 1;
        v_counter := v_counter + 1;
        if d = 0 then
          v_qty := case v_sold
            when 7 then (array[2,1,2,2])[v_slot]
            when 8 then 2
            when 9 then (array[2,2,1,2,2])[v_slot]
            else 2 end;
          v_status := case
            when v_slot <= 2 or (v_sold = 9 and v_slot = 3) then 'completed'
            when v_qty >= v_remaining then 'pending'
            else 'ready' end;
        else
          v_qty := least((array[2,2,3,1,2])[1 + ((v_slot + s.idx) % 5)], v_remaining);
          v_status := 'completed';
          -- 昨日一筆逾時未取（後台鈴鐺「逾時未取」）
          if d = 1 and s.idx = 0 and v_slot = 2 then v_status := 'ready'; end if;
        end if;
        v_qty := least(v_qty, v_remaining);

        select * into prod from demo_catalog
         where store_id = s.store_id and rn = 1 + ((v_slot + d + s.idx) % cnt);

        -- 客人：每店一批常客重複購買，偶爾新客；少數快流失客只在月初出現
        v_customer_id := null;
        if (s.idx = 0 and d in (29, 26, 23) and v_slot = 1) then
          v_customer_name := '周子涵';
        elsif (s.idx = 1 and d in (28, 25, 22) and v_slot = 1) then
          v_customer_name := '吳承恩';
        elsif (s.idx = 2 and d in (27, 24, 21) and v_slot = 1) then
          v_customer_name := '鄭雅婷';
        elsif v_counter % 7 = 0 and not (d = 2 and v_slot = 1 and s.idx <= 3) then
          v_name_idx := 360 + ((v_counter * 13) % 180);
          v_customer_name := v_surnames[1 + (v_name_idx % 24)] || v_given[1 + ((v_name_idx / 24) % 24)];
        else
          v_name_idx := s.idx * 36 + ((d * 7 + v_slot * 11) % 36);
          v_customer_name := v_surnames[1 + (v_name_idx % 24)] || v_given[1 + ((v_name_idx / 24) % 24)];
        end if;

        -- 示範消費者訂單嵌在正常訂單流裡（份數不額外灌水）
        if v_slot = 1 and ((d = 25 and s.idx = 0) or (d = 21 and s.idx = 1)
           or (d = 17 and s.idx = 2) or (d = 15 and s.idx = 3)
           or (d = v_recent_d and s.idx = 0)) then
          v_customer_id := v_demo_id;
          v_customer_name := '林小安';
          v_qty := 2;
          v_status := 'completed';
        end if;
        if d = 0 and s.idx = 0 and v_slot = 4 then
          v_customer_id := v_demo_id;
          v_customer_name := '林小安';
          v_status := 'ready';
        end if;
        v_qty := least(v_qty, v_remaining);
        v_remaining := v_remaining - v_qty;

        -- 所有訂單時間依各店時段（打烊前 5 小時–打烊前 1 小時）：
        -- 下單不早於時段開始，取餐在時段內且不晚於保存期限，完成不晚於執行當下。
        if d = 0 then
          if v_status = 'completed' then
            v_pickup := (v_today + (s.closing_time - interval '5 hours')
              + (v_slot * 30 || ' minutes')::interval) at time zone 'Asia/Taipei';
            v_created := v_pickup - interval '20 minutes';
            v_completed := v_pickup + interval '10 minutes';
          elsif v_customer_id = v_demo_id then
            v_created := v_now - interval '15 minutes';
            v_pickup := v_now + interval '20 minutes'; -- 取餐提醒通知（台中科大時段 17:00–21:00 內）
            v_completed := null;
          elsif v_status = 'ready' then
            v_created := v_now - interval '45 minutes';
            v_pickup := least((v_today + (s.closing_time - interval '1 hour')) at time zone 'Asia/Taipei',
              v_now + interval '40 minutes');
            v_completed := null;
          else
            v_created := v_now - interval '10 minutes';
            v_pickup := least((v_today + (s.closing_time - interval '1 hour')) at time zone 'Asia/Taipei',
              v_now + interval '60 minutes');
            v_completed := null;
          end if;
        else
          v_pickup := (v_date + (s.closing_time - interval '5 hours')
            + ((30 + ((v_slot + s.idx) % 3) * 30) || ' minutes')::interval)
            at time zone 'Asia/Taipei';
          v_created := v_pickup - interval '20 minutes';
          v_completed := case when v_status = 'completed'
            then v_pickup + interval '12 minutes' else null end;
        end if;

        v_payment := v_payments[1 + (v_counter % 4)];
        insert into public.orders (order_no, customer_id, customer_name, store_id, status, total,
          discount_amount, points_earned, payment_method, payment_status, pickup_code,
          pickup_at, pickup_start_at, pickup_end_at, created_at, completed_at)
        values ('L-' || to_char((v_created at time zone 'Asia/Taipei')::date, 'YYMMDD')
            || '-' || lpad(v_counter::text, 4, '0'),
          v_customer_id, v_customer_name, s.store_id, v_status, prod.rescue_price * v_qty, 0,
          case when v_customer_id = v_demo_id and v_status = 'completed' then v_qty * 10 else 0 end,
          v_payment,
          case when v_payment = 'pay_at_store' then 'pay_at_store' else 'demo_paid' end,
          lpad((100000 + (v_counter * 7919) % 900000)::text, 6, '0'),
          v_pickup, v_pickup, v_pickup, v_created, v_completed)
        returning id into v_order_id;
        insert into public.order_items (order_id, product_id, name_snapshot, category_snapshot,
          price, qty, expires_at_snapshot, pickup_start_at, pickup_end_at)
        values (v_order_id, prod.id, prod.name, prod.category, prod.rescue_price, v_qty,
          (v_date + (s.closing_time - case when prod.category = '輕食三明治'
              then interval '1 hour' else interval '30 minutes' end))
            at time zone 'Asia/Taipei',
          v_pickup, v_pickup);

        if v_customer_id = v_demo_id and v_status = 'completed' and d in (25, 21, 17, 15) then
          v_demo_old_ids := v_demo_old_ids || v_order_id;
        end if;
        if v_customer_id = v_demo_id and d = v_recent_d and s.idx = 0 and v_slot = 1 then
          v_demo_recent_id := v_order_id;
          v_demo_recent_completed := v_completed;
        end if;
      end loop;

      -- 取消訂單（不計入賣出）：過去約每店每 4 天 1 筆，今日每店 1 筆客人取消
      if (d > 0 and (d + s.idx) % 4 = 0) or d = 0 then
        v_counter := v_counter + 1;
        select * into prod from demo_catalog
         where store_id = s.store_id and rn = 1 + ((d + s.idx) % cnt);
        v_qty := case when d = 0 then 1 else 1 + ((d + s.idx) % 2) end;
        v_payment := v_payments[1 + (v_counter % 4)];
        if d = 0 then
          v_pickup := (v_today + (s.closing_time - interval '90 minutes')) at time zone 'Asia/Taipei';
          v_created := least(v_pickup - interval '90 minutes', v_now - interval '70 minutes');
          v_customer_id := case when s.idx = 0 then v_demo_id else null end;
          v_customer_name := case when s.idx = 0 then '林小安'
            else v_surnames[1 + ((s.idx * 36 + 7) % 24)] || v_given[1 + (((s.idx * 36 + 7) / 24) % 24)] end;
          if s.idx = 0 then v_payment := 'jkopay'; end if; -- 示範退款通知
        else
          v_pickup := (v_date + (s.closing_time - interval '4 hours')) at time zone 'Asia/Taipei';
          v_created := v_pickup - interval '50 minutes';
          v_customer_id := null;
          v_name_idx := s.idx * 36 + ((d * 7 + 11) % 36);
          v_customer_name := v_surnames[1 + (v_name_idx % 24)] || v_given[1 + ((v_name_idx / 24) % 24)];
        end if;
        insert into public.orders (order_no, customer_id, customer_name, store_id, status, total,
          discount_amount, points_earned, payment_method, payment_status, pickup_code,
          pickup_at, pickup_start_at, pickup_end_at, created_at, completed_at,
          cancelled_by, cancelled_at, cancellation_reason, refund_status)
        values ('L-' || to_char((v_created at time zone 'Asia/Taipei')::date, 'YYMMDD')
            || '-' || lpad(v_counter::text, 4, '0'),
          v_customer_id, v_customer_name, s.store_id, 'cancelled', prod.rescue_price * v_qty, 0, 0,
          v_payment,
          case when v_payment = 'pay_at_store' then 'pay_at_store' else 'demo_paid' end,
          lpad((100000 + (v_counter * 7919) % 900000)::text, 6, '0'),
          v_pickup, v_pickup, v_pickup, v_created, null,
          case when d > 0 and (d + s.idx) % 8 >= 4 then 'merchant' else 'customer' end,
          v_created + interval '25 minutes',
          case when d > 0 and (d + s.idx) % 8 >= 4 then '保存期限不足' else null end,
          case when v_payment = 'pay_at_store' then 'no_refund_needed'
               else 'refund_to_original' end)
        returning id into v_order_id;
        insert into public.order_items (order_id, product_id, name_snapshot, category_snapshot,
          price, qty, expires_at_snapshot, pickup_start_at, pickup_end_at)
        values (v_order_id, prod.id, prod.name, prod.category, prod.rescue_price, v_qty,
          (v_date + (s.closing_time - case when prod.category = '輕食三明治'
              then interval '1 hour' else interval '30 minutes' end))
            at time zone 'Asia/Taipei',
          v_pickup, v_pickup);
      end if;
    end loop;
  end loop;

  -- 示範消費者：商家取消訂單（通知 1 則，含原因與退款）
  v_counter := v_counter + 1;
  select * into prod from demo_catalog
   where store_id = 'e3bb68b0-567d-5800-839a-393b61c2413b' and name = '火腿起司三明治';
  v_created := (v_today + time '17:30') at time zone 'Asia/Taipei';
  v_pickup := (v_today + time '20:00') at time zone 'Asia/Taipei';
  insert into public.orders (order_no, customer_id, customer_name, store_id, status, total,
    discount_amount, points_earned, payment_method, payment_status, pickup_code,
    pickup_at, pickup_start_at, pickup_end_at, created_at, completed_at,
    cancelled_by, cancelled_at, cancellation_reason, refund_status)
  values ('L-' || to_char((v_created at time zone 'Asia/Taipei')::date, 'YYMMDD')
      || '-' || lpad(v_counter::text, 4, '0'),
    v_demo_id, '林小安', prod.store_id, 'cancelled', prod.rescue_price, 0, 0,
    'line_pay', 'demo_paid',
    lpad((100000 + (v_counter * 7919) % 900000)::text, 6, '0'),
    v_pickup, v_pickup, v_pickup, v_created, null,
    'merchant', (v_today + time '18:30') at time zone 'Asia/Taipei', '保存期限不足', 'refund_to_original')
  returning id into v_order_id;
  insert into public.order_items (order_id, product_id, name_snapshot, category_snapshot,
    price, qty, expires_at_snapshot, pickup_start_at, pickup_end_at)
  values (v_order_id, prod.id, prod.name, prod.category, prod.rescue_price, 1,
    (v_today + time '21:00') at time zone 'Asia/Taipei', v_pickup, v_pickup);

  -- 示範折價券：一張 28 天前兌換、2 天後到期（到期通知）；
  -- 一張剛兌換（扣點通知），效期 30 天
  insert into public.coupons (customer_id, title, amount, status, created_at, expires_at)
  values (v_demo_id, '惜食折價券', 20, 'available',
    ((v_today - 28) + time '18:00') at time zone 'Asia/Taipei',
    ((v_today + 2) + time '20:00') at time zone 'Asia/Taipei')
  returning id into v_coupon_old_id;
  v_coupon_new_created := least(
    greatest(coalesce(v_demo_recent_completed, v_now - interval '50 minutes')
      + interval '20 minutes', v_now - interval '30 minutes'),
    v_now - interval '5 minutes');
  insert into public.coupons (customer_id, title, amount, status, created_at, expires_at)
  values (v_demo_id, '惜食折價券', 20, 'available',
    v_coupon_new_created, v_coupon_new_created + interval '30 days')
  returning id into v_coupon_new_id;

  -- 上週任務已領取（任務點數入帳通知）；本週第一單已完成未領（可領通知）
  insert into public.task_claims (customer_id, task_key, week_key, points, claimed_at)
  values (v_demo_id, 'first_order', v_week - 7, 30,
    ((v_week - 3) + time '18:00') at time zone 'Asia/Taipei');

  -- 點數：可用 130、累計 230；流水逐筆餘額對得起來
  insert into public.customer_points (customer_id, balance, lifetime_points, updated_at)
  values (v_demo_id, 130, 230, v_now);
  insert into public.points_transactions (customer_id, delta, balance_after, source_type, source_id, created_at) values
    (v_demo_id, 80, 80, 'opening', 'demo-reset-opening',
      ((v_today - 36) + time '18:00') at time zone 'Asia/Taipei');
  insert into public.points_transactions (customer_id, delta, balance_after, source_type, source_id, created_at)
    select v_demo_id, 20, 100, 'order', id::text, completed_at
      from public.orders where id = v_demo_pre_id;
  insert into public.points_transactions (customer_id, delta, balance_after, source_type, source_id, created_at) values
    (v_demo_id, -50, 50, 'coupon', v_coupon_old_id::text, ((v_today - 28) + time '18:00') at time zone 'Asia/Taipei');
  insert into public.points_transactions (customer_id, delta, balance_after, source_type, source_id, created_at)
    select v_demo_id, 20, 70, 'order', id::text, completed_at
      from public.orders where id = v_demo_old_ids[1];
  insert into public.points_transactions (customer_id, delta, balance_after, source_type, source_id, created_at)
    select v_demo_id, 20, 90, 'order', id::text, completed_at
      from public.orders where id = v_demo_old_ids[2];
  insert into public.points_transactions (customer_id, delta, balance_after, source_type, source_id, created_at)
    select v_demo_id, 20, 110, 'order', id::text, completed_at
      from public.orders where id = v_demo_old_ids[3];
  insert into public.points_transactions (customer_id, delta, balance_after, source_type, source_id, created_at)
    select v_demo_id, 20, 130, 'order', id::text, completed_at
      from public.orders where id = v_demo_old_ids[4];
  insert into public.points_transactions (customer_id, delta, balance_after, source_type, source_id, created_at) values
    (v_demo_id, 30, 160, 'task', 'first_order:' || (v_week - 7)::text,
      ((v_week - 3) + time '18:00') at time zone 'Asia/Taipei');
  insert into public.points_transactions (customer_id, delta, balance_after, source_type, source_id, created_at)
    select v_demo_id, 20, 180, 'order', id::text, completed_at
      from public.orders where id = v_demo_recent_id;
  insert into public.points_transactions (customer_id, delta, balance_after, source_type, source_id, created_at) values
    (v_demo_id, -50, 130, 'coupon', v_coupon_new_id::text, v_coupon_new_created);
end $$;

-- 今日商品累計已賣份數回填（與訂單明細一致，取消不計）
update public.products p
   set sold_count = coalesce((
     select sum(i.qty) from public.order_items i
       join public.orders o on o.id = i.order_id
      where i.product_id = p.id and o.status <> 'cancelled'), 0)
 where p.id::text like 'a0000000-0000-4000-8000-%';

commit;

-- 執行結果摘要（SQL Editor 會顯示這一列）
select
  (select count(*) from public.daily_listings where is_demo) as 示範趨勢列數,
  (select sum(listed_count) from public.daily_listings where is_demo) as 近30天上架份數,
  (select sum(sold_count) from public.daily_listings where is_demo) as 近30天賣出份數,
  (select round(100.0 * sum(sold_count) / nullif(sum(listed_count), 0), 1)
     from public.daily_listings where is_demo) as 近30天救回率百分比,
  (select round(100.0 * min(sold_count::numeric / listed_count), 1)
     from public.daily_listings where is_demo) as 單日救回率最低百分比,
  (select round(100.0 * max(sold_count::numeric / listed_count), 1)
     from public.daily_listings where is_demo) as 單日救回率最高百分比,
  (select count(*) from public.orders) as 訂單總筆數,
  (select count(*) from public.products where disposal_status is not null) as 報廢明細筆數,
  (select balance from public.customer_points cp
     join auth.users u on u.id = cp.customer_id
    where u.email = 'demo@lcafe.example') as 示範消費者可用點數,
  (select count(*) from public.coupons c
     join auth.users u on u.id = c.customer_id
    where u.email = 'demo@lcafe.example' and c.status = 'available') as 示範消費者可用折價券;
