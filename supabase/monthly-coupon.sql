-- 本月滿 10 份自動送 NT$30 券（可重複執行；upgrade-all.sql 第 28 段已含本檔）
-- 已上線資料庫只跑 upgrade-all.sql 整份即可，不要逐支單獨執行。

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
