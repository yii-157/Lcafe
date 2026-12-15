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
