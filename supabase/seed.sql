-- ============================================================
-- L咖啡廳惜食平台 示範資料（schema.sql 執行完再跑這份）
-- 含 3 家門市、14 項咖啡廳惜食品項（含每店 1 項驚喜盲包、成分/過敏原）、近 30 日上架/售出、歷史訂單
-- 可重複執行：門市與商品以固定 id upsert，歷史訂單只在沒有示範訂單時建立
-- ============================================================

insert into public.stores (id, name, address, closing_time) values
  ('11111111-1111-1111-1111-111111111111', 'L咖啡廳 三民店', '台中市北區三民路三段', '22:00'),
  ('22222222-2222-2222-2222-222222222222', 'L咖啡廳 一中店', '台中市北區一中街', '22:30'),
  ('33333333-3333-3333-3333-333333333333', 'L咖啡廳 中科大店', '台中市北區三民路三段129號旁', '21:30')
on conflict (id) do update set name = excluded.name, closing_time = excluded.closing_time;

insert into public.products (id, store_id, name, category, description, original_price, rescue_price, stock, sold_count, is_on_shelf, ingredients, allergens, serving, calories) values
  ('a0000000-0000-4000-8000-000000000001', '11111111-1111-1111-1111-111111111111', '經典可頌組合', '麵包糕點', '今日現烤可頌，售完為止', 110, 65, 8, 42, true, '麵粉、奶油、雞蛋、牛奶、糖、酵母', '麩質、蛋、奶', '2 個・約 120g', 380),
  ('a0000000-0000-4000-8000-000000000002', '11111111-1111-1111-1111-111111111111', '火腿起司三明治', '輕食三明治', '火腿起司配生菜番茄，清爽剛好', 125, 75, 6, 38, true, '吐司、火腿、起司、生菜、番茄、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 180g', 420),
  ('a0000000-0000-4000-8000-000000000003', '11111111-1111-1111-1111-111111111111', '焦糖千層蛋糕', '甜點蛋糕', '冷藏保存，當日食用', 135, 80, 4, 27, true, '酥皮、奶油、牛奶、雞蛋、糖、焦糖', '麩質、蛋、奶', '1 片・約 90g', 360),
  ('a0000000-0000-4000-8000-000000000004', '11111111-1111-1111-1111-111111111111', '冰美式咖啡', '咖啡飲品', '大杯，取餐時現做', 75, 45, 10, 51, true, '咖啡豆、水、冰塊', '無常見過敏原', '大杯・約 480ml', 15),
  ('a0000000-0000-4000-8000-000000000005', '22222222-2222-2222-2222-222222222222', '燻雞起司貝果', '輕食三明治', '貝果夾燻雞與起司', 120, 70, 7, 33, true, '貝果、燻雞、起司、生菜、美乃滋', '麩質、蛋、奶、大豆', '1 個・約 190g', 450),
  ('a0000000-0000-4000-8000-000000000006', '22222222-2222-2222-2222-222222222222', '丹麥菠蘿麵包', '麵包糕點', '酥皮菠蘿，今日出爐', 80, 48, 9, 29, true, '麵粉、奶油、雞蛋、牛奶、糖', '麩質、蛋、奶', '1 個・約 100g', 340),
  ('a0000000-0000-4000-8000-000000000007', '22222222-2222-2222-2222-222222222222', '提拉米蘇', '甜點蛋糕', '冷藏甜點，當日食用', 140, 85, 3, 22, true, '馬斯卡彭起司、手指餅乾、咖啡、可可粉、雞蛋、糖', '麩質、蛋、奶', '1 片・約 95g', 380),
  ('a0000000-0000-4000-8000-000000000008', '22222222-2222-2222-2222-222222222222', '拿鐵咖啡', '咖啡飲品', '中杯，取餐時現做', 95, 55, 12, 47, true, '咖啡豆、牛奶', '奶', '中杯・約 360ml', 150),
  ('a0000000-0000-4000-8000-000000000009', '33333333-3333-3333-3333-333333333333', '香烤雞腿三明治', '輕食三明治', '雞腿排與生菜', 130, 78, 5, 31, true, '吐司、雞腿排、生菜、番茄、美乃滋', '麩質、蛋、大豆', '1 份・約 200g', 480),
  ('a0000000-0000-4000-8000-000000000010', '33333333-3333-3333-3333-333333333333', '田園蔬食三明治', '輕食三明治', '蔬食輕食，清爽無負擔', 115, 68, 6, 24, true, '吐司、生菜、番茄、小黃瓜、起司、美乃滋', '麩質、蛋、奶、大豆', '1 份・約 170g', 380),
  ('a0000000-0000-4000-8000-000000000011', '33333333-3333-3333-3333-333333333333', '肉桂捲', '麵包糕點', '肉桂香氣，今日出爐', 90, 52, 0, 36, false, '麵粉、奶油、雞蛋、牛奶、糖、肉桂', '麩質、蛋、奶', '1 個・約 110g', 390),
  ('a0000000-0000-4000-8000-000000000012', '11111111-1111-1111-1111-111111111111', '驚喜盲包', '盲包', '隨機組合：麵包＋甜點，拆開才知道', 150, 89, 6, 18, true, '隨機組合：麵包＋甜點，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 550),
  ('a0000000-0000-4000-8000-000000000013', '22222222-2222-2222-2222-222222222222', '驚喜盲包', '盲包', '隨機組合：三明治＋飲品，拆開才知道', 160, 95, 5, 15, true, '隨機組合：三明治＋飲品，內容以取餐時為準', '可能含麩質、蛋、奶、大豆，過敏者請先詢問店員', '1 袋・約 2–3 項', 550),
  ('a0000000-0000-4000-8000-000000000014', '33333333-3333-3333-3333-333333333333', '驚喜盲包', '盲包', '隨機組合：糕點＋咖啡，拆開才知道', 145, 85, 4, 12, true, '隨機組合：糕點＋咖啡，內容以取餐時為準', '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', '1 袋・約 2–3 項', 520)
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
