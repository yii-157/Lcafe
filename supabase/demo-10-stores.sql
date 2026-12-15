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
  disposal_status = null, disposal_qty = null, disposed_at = null;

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
