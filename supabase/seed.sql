-- ============================================================
-- L咖啡廳惜食平台 示範資料（schema.sql 執行完再跑這份）
-- 示範商品掛在 3 家台中市真實分店（台中科大門市、健行門市、文心一店；全台門市另跑 add-all-stores.sql）、
-- 14 項咖啡廳惜食品項（含每店 1 項驚喜盲包、成分/過敏原）、近 30 日上架/售出、歷史訂單
-- 可重複執行：門市與商品以固定 id upsert，歷史訂單只在沒有示範訂單時建立
-- ============================================================

-- 示範商品承接門市（全台清單中的真實分店，id 與 add-all-stores.sql 一致）
insert into public.stores (id, name, address, city, closing_time) values
  ('e3bb68b0-567d-5800-839a-393b61c2413b', 'L咖啡廳 台中科大門市', '臺中市北區錦平里中華路二段120之3號', '臺中市', '22:00'),
  ('5fd9aad6-5212-5960-8510-3af74340dbc8', 'L咖啡廳 健行門市', '臺中市北區邱厝里健行路391號', '臺中市', '21:00'),
  ('84350c95-92a1-541c-b044-978b06ededa0', 'L咖啡廳 文心一店', '臺中市南屯區文心路一段376號', '臺中市', '21:30')
on conflict (id) do update set name = excluded.name, address = excluded.address, city = excluded.city, closing_time = excluded.closing_time;
-- 全台 496 家門市另跑 supabase/add-all-stores.sql 匯入（上面 3 家已在清單內，upsert 不會重複）

insert into public.products (id, store_id, name, category, description, original_price, rescue_price, stock, sold_count, is_on_shelf, ingredients, allergens, serving, calories) values
  ('a0000000-0000-4000-8000-000000000001', 'e3bb68b0-567d-5800-839a-393b61c2413b', '經典可頌組合', '麵包糕點', '今日現烤可頌，售完為止', 110, 65, 8, 42, true, '麵粉、奶油、雞蛋、牛奶、糖、酵母', '麩質、蛋、奶', '2 個・約 120g', 380),
  ('a0000000-0000-4000-8000-000000000002', 'e3bb68b0-567d-5800-839a-393b61c2413b', '火腿起司三明治', '輕食三明治', '火腿起司配生菜番茄，清爽剛好', 125, 75, 6, 38, true, '吐司、火腿、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 180g', 420),
  ('a0000000-0000-4000-8000-000000000003', 'e3bb68b0-567d-5800-839a-393b61c2413b', '焦糖千層蛋糕', '甜點蛋糕', '冷藏保存，當日食用', 135, 80, 4, 27, true, '酥皮、奶油、牛奶、雞蛋、糖、焦糖', '麩質、蛋、奶', '1 片・約 90g', 360),
  ('a0000000-0000-4000-8000-000000000004', 'e3bb68b0-567d-5800-839a-393b61c2413b', '冰美式咖啡', '咖啡飲品', '大杯，取餐時現做', 75, 45, 10, 51, true, '咖啡豆、水、冰塊', '無常見過敏原', '大杯・約 480ml', 15),
  ('a0000000-0000-4000-8000-000000000005', '5fd9aad6-5212-5960-8510-3af74340dbc8', '燻雞起司貝果', '輕食三明治', '貝果夾燻雞與起司', 120, 70, 7, 33, true, '貝果、燻雞、起司、生菜、美乃滋', '麩質、蛋、奶、大豆', '1 個・約 190g', 450),
  ('a0000000-0000-4000-8000-000000000006', '5fd9aad6-5212-5960-8510-3af74340dbc8', '丹麥菠蘿麵包', '麵包糕點', '酥皮菠蘿，今日出爐', 80, 48, 9, 29, true, '麵粉、奶油、雞蛋、牛奶、糖', '麩質、蛋、奶', '1 個・約 100g', 340),
  ('a0000000-0000-4000-8000-000000000007', '5fd9aad6-5212-5960-8510-3af74340dbc8', '提拉米蘇', '甜點蛋糕', '冷藏甜點，當日食用', 140, 85, 3, 22, true, '馬斯卡彭起司、手指餅乾、咖啡、可可粉、雞蛋、糖', '麩質、蛋、奶', '1 片・約 95g', 380),
  ('a0000000-0000-4000-8000-000000000008', '5fd9aad6-5212-5960-8510-3af74340dbc8', '拿鐵咖啡', '咖啡飲品', '中杯，取餐時現做', 95, 55, 12, 47, true, '咖啡豆、牛奶', '奶', '中杯・約 360ml', 150),
  ('a0000000-0000-4000-8000-000000000009', '84350c95-92a1-541c-b044-978b06ededa0', '香烤雞腿三明治', '輕食三明治', '雞腿排與生菜', 130, 78, 5, 31, true, '吐司、雞腿排、生菜、番茄、美乃滋', '麩質、蛋、大豆', '1 份・約 200g', 480),
  ('a0000000-0000-4000-8000-000000000010', '84350c95-92a1-541c-b044-978b06ededa0', '田園蔬食三明治', '輕食三明治', '蔬食輕食，清爽無負擔', 115, 68, 6, 24, true, '吐司、生菜、番茄、小黃瓜、起司、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 170g', 380),
  ('a0000000-0000-4000-8000-000000000011', '84350c95-92a1-541c-b044-978b06ededa0', '肉桂捲', '麵包糕點', '肉桂香氣，今日出爐', 90, 52, 0, 36, false, '麵粉、奶油、雞蛋、牛奶、糖、肉桂', '麩質、蛋、奶', '1 個・約 110g', 390),
  ('a0000000-0000-4000-8000-000000000012', 'e3bb68b0-567d-5800-839a-393b61c2413b', '驚喜盲包', '盲包', '隨機組合：麵包＋甜點，拆開才知道', 150, 89, 6, 18, true, '隨機組合：麵包＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 550),
  ('a0000000-0000-4000-8000-000000000013', '5fd9aad6-5212-5960-8510-3af74340dbc8', '驚喜盲包', '盲包', '隨機組合：三明治＋飲品，拆開才知道', 160, 95, 5, 15, true, '隨機組合：三明治＋飲品，內容以取餐時為準', '可能含麩質、蛋、奶、大豆，過敏者請先詢問店員', '1 袋・約 2–3 項', 550),
  ('a0000000-0000-4000-8000-000000000014', '84350c95-92a1-541c-b044-978b06ededa0', '驚喜盲包', '盲包', '隨機組合：糕點＋咖啡，拆開才知道', 145, 85, 4, 12, true, '隨機組合：糕點＋咖啡，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 520)
on conflict (id) do update set
  name = excluded.name, category = excluded.category, description = excluded.description,
  original_price = excluded.original_price, rescue_price = excluded.rescue_price,
  stock = excluded.stock, is_on_shelf = excluded.is_on_shelf,
  ingredients = excluded.ingredients, allergens = excluded.allergens,
  serving = excluded.serving, calories = excluded.calories;

-- 近 30 日每家門市上架/售出（近7日/近30日趨勢圖用；示範資料）
insert into public.daily_listings (store_id, listing_date, listed_count, sold_count)
select s.id, current_date - d, 18 + ((d * 7 + length(s.name)) % 9), 13 + ((d * 5 + length(s.name)) % 8)
from public.stores s, generate_series(0, 29) as d
on conflict (store_id, listing_date) do nothing;

-- 歷史示範訂單（customer_id 為 null，重置時可辨識；真實消費者訂單不會被刪）
do $$
declare
  v_names text[] := array['林小慧','張家豪','陳怡君','王志明','劉佳穎','黃建宏','吳佩珊','蔡宗翰'];
  v_order_id uuid;
  v_product record;
  i int;
begin
  if exists (select 1 from public.orders where customer_id is null) then
    return; -- 已有示範訂單，不重複建立
  end if;
  for i in 1..56 loop
    select * into v_product from public.products order by random() limit 1;
    insert into public.orders (order_no, customer_id, customer_name, store_id, status, total, pickup_code, created_at, completed_at)
    values (
      'L-DEMO-' || lpad(i::text, 4, '0'), null,
      v_names[1 + (i % array_length(v_names, 1))],
      v_product.store_id,
      case when i <= 4 then 'pending' when i <= 6 then 'preparing' when i <= 8 then 'ready' else 'completed' end,
      v_product.rescue_price * (1 + (i % 2)),
      lpad((1000 + i * 37 % 9000)::text, 4, '0'),
      -- 處理中示範訂單（i<=8）用相對現在的時間，等待時間才合理；歷史完成訂單保留過去日期供圖表
      case when i <= 8 then now() - ((4 + i * 6) || ' minutes')::interval
           else now() - ((i % 28) || ' days')::interval - ((i % 5) || ' hours')::interval end,
      case when i > 8 then now() - ((i % 28) || ' days')::interval else null end
    ) returning id into v_order_id;
    insert into public.order_items (order_id, product_id, name_snapshot, category_snapshot, price, qty)
    values (v_order_id, v_product.id, v_product.name, v_product.category,
            v_product.rescue_price, 1 + (i % 2));
  end loop;
end $$;

-- 3) 示範資料：三明治保存至 18:00、其他保存至打烊，示範取餐時間受保存期限限制。
-- 只動固定 id 示範商品；已過 18:00 則整批順延明日，避免一上線就過期或無時段可選。
update public.products p
   set expires_at = (
     (case when (now() at time zone 'Asia/Taipei')::time < time '18:00'
        then (now() at time zone 'Asia/Taipei')::date
        else (now() at time zone 'Asia/Taipei')::date + 1 end)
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
