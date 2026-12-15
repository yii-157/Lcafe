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

-- 4) 示範商品保存時限依新門市打烊時間刷新（三明治至 18:00、其他至打烊；已過 18:00 順延明日）
--    只動固定 id 示範商品，避免健行門市（21:00 打烊）的商品保存期限晚於打烊。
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
