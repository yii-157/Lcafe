-- ============================================================
-- 升級：新增「盲包」分類 + 商品保存時限 + 近 30 日趨勢示範資料
-- 已上線的資料庫執行這一份即可（可重複執行）。
-- 執行順序：先跑這份、再跑 add-points.sql（集點版下單 RPC 會覆蓋這份的下單函式），
-- 然後上傳新版程式碼部署，
-- 或同一時間進行；程式在欄位還沒加之前也不會壞（保存時限會提示未存）。
-- ============================================================

-- 1) 商品保存時限欄位（null = 今日打烊前）
alter table public.products add column if not exists expires_at timestamptz;

-- 2) stores.city 縣市欄位（下方 insert 會引用，尚未跑 add-all-stores.sql 也能執行）
alter table public.stores add column if not exists city text not null default '';

-- 3) 示範盲包掛在 3 家台中市真實分店（先確保門市存在）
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
