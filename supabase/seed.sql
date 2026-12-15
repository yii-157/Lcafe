-- ============================================================
-- L咖啡廳惜食平台 示範資料（schema.sql 執行完再跑這份）
-- 示範商品掛在 10 家台中市真實分店（台中科大門市、健行門市、文心一店、中教大門市、
-- 台中中清門市、台中民權門市、崇德直營門市、美村直營門市、大里國光門市、豐原三民門市；
-- 全台門市另跑 add-all-stores.sql）、35 項咖啡廳惜食品項（含每店 1 項驚喜盲包、成分/過敏原）、
-- 10 家近 30 日上架/售出（每店每日上架 9–14 份，合計約 3480/2820 份不爆量）、歷史訂單
-- 可重複執行：門市與商品以固定 id upsert，歷史訂單只在沒有示範訂單時建立
-- ============================================================

-- stores.city 縣市欄位（舊版 schema 尚無此欄位時先補上；可重複執行）
alter table public.stores add column if not exists city text not null default '';

-- 示範商品承接門市（全台清單中的真實分店，id 與 add-all-stores.sql 一致）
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
on conflict (id) do update set name = excluded.name, address = excluded.address, city = excluded.city, closing_time = excluded.closing_time;
-- 全台 496 家門市另跑 supabase/add-all-stores.sql 匯入（上面 10 家已在清單內，upsert 不會重複）

insert into public.products (id, store_id, name, category, description, original_price, rescue_price, stock, sold_count, is_on_shelf, ingredients, allergens, serving, calories) values
  ('a0000000-0000-4000-8000-000000000001', 'e3bb68b0-567d-5800-839a-393b61c2413b', '經典可頌組合', '麵包糕點', '今日現烤可頌，售完為止', 110, 65, 8, 42, true, '麵粉、奶油、雞蛋、牛奶、糖、酵母', '麩質、蛋、奶', '2 個・約 120g', 380),
  ('a0000000-0000-4000-8000-000000000002', 'e3bb68b0-567d-5800-839a-393b61c2413b', '火腿起司三明治', '輕食三明治', '火腿起司配生菜番茄，清爽剛好', 125, 75, 6, 38, true, '吐司、火腿、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 180g', 420),
  ('a0000000-0000-4000-8000-000000000003', 'e3bb68b0-567d-5800-839a-393b61c2413b', '焦糖千層蛋糕', '甜點蛋糕', '冷藏保存，當日食用', 135, 80, 4, 27, true, '酥皮、奶油、牛奶、雞蛋、糖、焦糖', '麩質、蛋、奶', '1 片・約 90g', 360),
  ('a0000000-0000-4000-8000-000000000004', 'e3bb68b0-567d-5800-839a-393b61c2413b', '冰美式咖啡', '咖啡飲品', '大杯，取餐時現做', 75, 45, 10, 51, true, '咖啡豆、水、冰塊', '無常見過敏原', '大杯・約 480ml', 15),
  ('a0000000-0000-4000-8000-000000000005', '5fd9aad6-5212-5960-8510-3af74340dbc8', '燻雞起司貝果', '輕食三明治', '貝果夾燻雞與起司', 120, 70, 7, 33, true, '貝果、燻雞肉、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 個・約 190g', 460),
  ('a0000000-0000-4000-8000-000000000006', '5fd9aad6-5212-5960-8510-3af74340dbc8', '丹麥菠蘿麵包', '麵包糕點', '酥皮菠蘿，今日出爐', 80, 48, 9, 29, true, '麵粉、奶油、雞蛋、牛奶、糖', '麩質、蛋、奶', '1 個・約 100g', 340),
  ('a0000000-0000-4000-8000-000000000007', '5fd9aad6-5212-5960-8510-3af74340dbc8', '提拉米蘇', '甜點蛋糕', '冷藏甜點，當日食用', 140, 85, 3, 22, true, '馬斯卡彭起司、手指餅乾、咖啡、可可粉、雞蛋、糖', '麩質、蛋、奶', '1 片・約 95g', 380),
  ('a0000000-0000-4000-8000-000000000008', '5fd9aad6-5212-5960-8510-3af74340dbc8', '熱拿鐵', '咖啡飲品', '中杯，取餐時現做', 95, 55, 12, 47, true, '咖啡豆、牛奶', '奶', '中杯・約 360ml', 150),
  ('a0000000-0000-4000-8000-000000000009', '84350c95-92a1-541c-b044-978b06ededa0', '香烤雞腿三明治', '輕食三明治', '雞腿排與生菜', 130, 78, 5, 31, true, '吐司、雞腿排、生菜、番茄、美乃滋', '麩質、蛋、大豆', '1 份・約 200g', 480),
  ('a0000000-0000-4000-8000-000000000010', '84350c95-92a1-541c-b044-978b06ededa0', '田園蔬食三明治', '輕食三明治', '蔬食輕食，清爽無負擔', 115, 68, 6, 24, true, '吐司、生菜、番茄、小黃瓜、起司、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 170g', 380),
  ('a0000000-0000-4000-8000-000000000011', '84350c95-92a1-541c-b044-978b06ededa0', '肉桂捲', '麵包糕點', '肉桂香氣，今日出爐', 90, 52, 0, 36, false, '麵粉、奶油、雞蛋、牛奶、糖、肉桂', '麩質、蛋、奶', '1 個・約 110g', 390),
  ('a0000000-0000-4000-8000-000000000012', 'e3bb68b0-567d-5800-839a-393b61c2413b', '驚喜盲包', '盲包', '隨機組合：麵包＋甜點，拆開才知道', 150, 89, 6, 18, true, '隨機組合：麵包＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 550),
  ('a0000000-0000-4000-8000-000000000013', '5fd9aad6-5212-5960-8510-3af74340dbc8', '驚喜盲包', '盲包', '隨機組合：三明治＋飲品，拆開才知道', 160, 95, 5, 15, true, '隨機組合：三明治＋飲品，內容以取餐時為準', '可能含麩質、蛋、奶、大豆，過敏者請先詢問店員', '1 袋・約 2–3 項', 550),
  ('a0000000-0000-4000-8000-000000000014', '84350c95-92a1-541c-b044-978b06ededa0', '驚喜盲包', '盲包', '隨機組合：糕點＋咖啡，拆開才知道', 145, 85, 4, 12, true, '隨機組合：糕點＋咖啡，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 520),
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
  name = excluded.name, category = excluded.category, description = excluded.description,
  original_price = excluded.original_price, rescue_price = excluded.rescue_price,
  stock = excluded.stock, is_on_shelf = excluded.is_on_shelf,
  ingredients = excluded.ingredients, allergens = excluded.allergens,
  serving = excluded.serving, calories = excluded.calories;

-- 近 30 日上架/售出（近7日/近30日趨勢圖用；示範資料只種 10 家台中示範門市，
-- 不要寫進全台 496 家，否則趨勢數字會爆量且被查詢上限截斷。
-- 每店每日上架 9–14 份、剩下 0–5 份，救回率約 65%–96%，
-- 10 家合計近 30 日上架約 3480 份、賣出約 2820 份）
alter table public.daily_listings add column if not exists is_demo boolean not null default false;
insert into public.daily_listings (store_id, listing_date, listed_count, sold_count, is_demo)
select s.id, (now() at time zone 'Asia/Taipei')::date - d,
       9 + ((d * 3 + s.seed_offset) % 6),
       (9 + ((d * 3 + s.seed_offset) % 6))
         - (s.leftover_min + ((d + s.seed_offset) % s.leftover_span)),
       true
from (values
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
) as s(id, seed_offset, leftover_min, leftover_span), generate_series(0, 29) as d
where exists (select 1 from public.stores st where st.id = s.id)
on conflict (store_id, listing_date) do update set
  listed_count = excluded.listed_count,
  sold_count = excluded.sold_count,
  is_demo = true;

-- 歷史示範訂單（customer_id 為 null，重置時可辨識；真實消費者訂單不會被刪）
do $$
declare
  v_names text[] := array['林小慧','張家豪','陳怡君','王志明','劉佳穎','黃建宏','吳佩珊','蔡宗翰'];
  v_order_id uuid;
  v_product record;
  v_created timestamptz;
  v_pickup timestamptz;
  v_latest time;
  v_expiry_time time;
  i int;
begin
  if exists (select 1 from public.orders where customer_id is null) then
    return; -- 已有示範訂單，不重複建立
  end if;
  for i in 1..56 loop
    select p.*, s.closing_time into v_product
      from public.products p join public.stores s on s.id = p.store_id
     where p.name <> '驗證測試可頌'
     order by random() limit 1;
    v_created := case when i <= 8 then now() - ((4 + i * 6) || ' minutes')::interval
                      else now() - ((i % 28) || ' days')::interval - ((i % 5) || ' hours')::interval end;
    v_expiry_time := case when v_product.category = '輕食三明治' then time '18:00' else v_product.closing_time end;
    v_latest := least(v_product.closing_time - interval '1 hour', v_expiry_time);
    -- 取餐時間合規：打烊前 5 小時–打烊前 1 小時且不晚於保存期限；處理中訂單取今日下一個半小時時段；過了最晚時段仍留在今日，不順延明日
    v_pickup := case
      when i <= 8 then
        case
          when (now() at time zone 'Asia/Taipei')::time <= v_latest
           and greatest(v_product.closing_time - interval '5 hours',
                 (date_trunc('hour', now() at time zone 'Asia/Taipei')
                   + (ceil(extract(minute from (now() at time zone 'Asia/Taipei')) / 30) * 30 || ' minutes')::interval)::time) <= v_latest
          then ((now() at time zone 'Asia/Taipei')::date
                + greatest(v_product.closing_time - interval '5 hours',
                    (date_trunc('hour', now() at time zone 'Asia/Taipei')
                      + (ceil(extract(minute from (now() at time zone 'Asia/Taipei')) / 30) * 30 || ' minutes')::interval)::time)
               ) at time zone 'Asia/Taipei'
          else ((now() at time zone 'Asia/Taipei')::date + v_latest) at time zone 'Asia/Taipei'
        end
      else (((v_created at time zone 'Asia/Taipei')::date + least(v_product.closing_time - interval '4 hours 30 minutes', v_latest)) at time zone 'Asia/Taipei')
    end;
    insert into public.orders (order_no, customer_id, customer_name, store_id, status, total, pickup_code, created_at, completed_at, pickup_at, pickup_start_at, pickup_end_at)
    values (
      'L-DEMO-' || lpad(i::text, 4, '0'), null,
      v_names[1 + (i % array_length(v_names, 1))],
      v_product.store_id,
      case when i <= 4 then 'pending' when i <= 8 then 'ready' else 'completed' end,
      v_product.rescue_price * (1 + (i % 2)),
      lpad((100000 + i * 3709 % 900000)::text, 6, '0'),
      v_created,
      case when i > 8 then now() - ((i % 28) || ' days')::interval else null end,
      v_pickup, v_pickup, v_pickup
    ) returning id into v_order_id;
    insert into public.order_items (order_id, product_id, name_snapshot, category_snapshot, price, qty, expires_at_snapshot, pickup_start_at, pickup_end_at)
    values (v_order_id, v_product.id, v_product.name, v_product.category,
            v_product.rescue_price, 1 + (i % 2),
            (((v_pickup at time zone 'Asia/Taipei')::date + v_expiry_time) at time zone 'Asia/Taipei'),
            v_pickup, v_pickup);
  end loop;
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
   and p.id::text like 'a0000000-0000-4000-8000-%';

-- 4) 修正既有示範訂單取餐時間＋清理驗證測試商品（與 fix-demo-orders.sql 相同，可重複執行）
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
