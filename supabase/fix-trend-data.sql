-- ⚠️ 歷史遷移檔：現行資料庫勿單獨執行，會覆蓋較新的函數/規則；請只跑 upgrade-all.sql。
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
--       4) 只重建 10 家台中示範門市近 30 日合理數據（每店每日上架 9–14 份），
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
           '84350c95-92a1-541c-b044-978b06ededa0',
           '901aaeed-2778-5fcf-94be-96976c0aebeb',
           '9d9781e7-a692-5024-ad53-ee36bf8d098f',
           '5c3168b7-5077-5d1b-ae04-3e00845827db',
           '3d055066-1796-5e58-bc07-08a0eb97f6fd',
           '0aea8352-3307-552a-8c6d-115fa6e4349e',
           'f134efca-f827-5997-8141-b61e3c943e33',
           '52cbadee-caa1-577f-b35a-6feb0028bd01')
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
         '84350c95-92a1-541c-b044-978b06ededa0',
         '901aaeed-2778-5fcf-94be-96976c0aebeb',
         '9d9781e7-a692-5024-ad53-ee36bf8d098f',
         '5c3168b7-5077-5d1b-ae04-3e00845827db',
         '3d055066-1796-5e58-bc07-08a0eb97f6fd',
         '0aea8352-3307-552a-8c6d-115fa6e4349e',
         'f134efca-f827-5997-8141-b61e3c943e33',
         '52cbadee-caa1-577f-b35a-6feb0028bd01')
   and d.listing_date >= (now() at time zone 'Asia/Taipei')::date - interval '90 days'
   and d.listed_count between 18 and 26
   and d.sold_count between 13 and 20
   and not exists (
     select 1 from real_sold r
      where r.store_id = d.store_id and r.listing_date = d.listing_date);

-- 4) 重建 10 家台中示範門市近 30 日數據（固定公式 upsert，重跑不累積）：
--    每店每日上架 9–14 份、剩下 0–5 份，救回率約 65%–96%，
--    10 家合計近 30 日上架約 3480 份、賣出約 2820 份不爆量；
--    若當日真實訂單份數更高，以真實份數為準，不被示範值蓋掉。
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
