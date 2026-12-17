-- ============================================================
-- 點數交易流水（可重複執行；upgrade-all.sql 第 21 段已含本檔）
-- 每筆入帳/扣點都記錄 delta 與交易完成當下 balance_after，
-- 通知可顯示「+10 點・餘額 40 點」「扣除 50 點・餘額 20 點」逐筆核對，
-- 不再把目前總額套用到歷史通知。
-- 歷史資料依訂單入帳、兌換扣點、任務入帳時間與目前餘額反推回填；
-- 之後的新交易由 RPC 在同一交易內直接寫入實際餘額。
-- ============================================================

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

create index if not exists points_transactions_customer_created_idx
  on public.points_transactions (customer_id, created_at desc);

alter table public.points_transactions enable row level security;
drop policy if exists points_transactions_read on public.points_transactions;
create policy points_transactions_read on public.points_transactions
  for select using (customer_id = auth.uid());

-- 歷史回填：以目前餘額為終點，依交易順序反推每筆交易後餘額。
-- 已有流水的來源不重複寫入；重跑本檔不會改動既有流水。
with point_events as (
  select o.customer_id,
         o.points_earned as delta,
         'order'::text as source_type,
         o.id::text as source_id,
         coalesce(o.completed_at, o.created_at) as created_at
    from public.orders o
   where o.customer_id is not null
     and o.status = 'completed'
     and coalesce(o.points_earned, 0) > 0
  union all
  select c.customer_id,
         -case c.amount when 20 then 50 when 45 then 100 when 100 then 200 end as delta,
         'coupon'::text as source_type,
         c.id::text as source_id,
         c.created_at
    from public.coupons c
   where c.amount in (20, 45, 100)
  union all
  select t.customer_id,
         t.points as delta,
         'task'::text as source_type,
         t.task_key || ':' || t.week_key::text as source_id,
         t.claimed_at as created_at
    from public.task_claims t
), computed as (
  select e.customer_id,
         e.delta,
         greatest(
           coalesce(cp.balance, 0)
           - (sum(e.delta) over (
                partition by e.customer_id
                order by e.created_at, e.source_type, e.source_id
                rows between current row and unbounded following
              ) - e.delta),
           0
         ) as balance_after,
         e.source_type,
         e.source_id,
         e.created_at
    from point_events e
    left join public.customer_points cp on cp.customer_id = e.customer_id
)
insert into public.points_transactions
  (customer_id, delta, balance_after, source_type, source_id, created_at)
select customer_id, delta, balance_after, source_type, source_id, created_at
  from computed
on conflict (customer_id, source_type, source_id) where source_id is not null
do nothing;

-- 兌換折價券：扣點與流水在同一交易寫入，流水保存扣後餘額。
drop function if exists public.redeem_coupon();
create or replace function public.redeem_coupon(p_points int default 50, p_amount int default 20)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_balance int;
  v_coupon public.coupons;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'customer') then
    raise exception '請先以消費者帳號登入';
  end if;
  if (p_points, p_amount) not in ((50, 20), (100, 45), (200, 100)) then
    raise exception '兌換方案不正確（50 點換 NT$20、100 點換 NT$45、200 點換 NT$100）';
  end if;
  insert into public.customer_points (customer_id, balance, lifetime_points)
  values (auth.uid(), 0, 0)
  on conflict (customer_id) do nothing;
  select balance into v_balance from public.customer_points
   where customer_id = auth.uid() for update;
  if v_balance < p_points then
    raise exception '點數不足：目前 % 點，% 點才能換 NT$% 折價券', v_balance, p_points, p_amount;
  end if;
  update public.customer_points
     set balance = balance - p_points, updated_at = now()
   where customer_id = auth.uid();
  insert into public.coupons (customer_id, title, amount, status, expires_at)
  values (auth.uid(), '惜食折價券', p_amount, 'available', now() + interval '30 days')
  returning * into v_coupon;
  insert into public.points_transactions
    (customer_id, delta, balance_after, source_type, source_id, created_at)
  values
    (auth.uid(), -p_points, v_balance - p_points, 'coupon', v_coupon.id::text, v_coupon.created_at)
  on conflict (customer_id, source_type, source_id) where source_id is not null
  do nothing;
  return jsonb_build_object('id', v_coupon.id, 'amount', v_coupon.amount,
                            'balance', v_balance - p_points, 'expires_at', v_coupon.expires_at);
end $$;

-- 掃 QR 核銷：只發一次點，流水保存入帳後餘額。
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
  end if;
end $$;

-- 本週任務領獎：入帳與流水在同一交易寫入，並回傳入帳後餘額。
create or replace function public.claim_weekly_task(p_task_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_week date := (now() at time zone 'Asia/Taipei')::date
                 - ((extract(isodow from (now() at time zone 'Asia/Taipei'))::int) - 1);
  v_target int;
  v_reward int;
  v_progress int := 0;
  v_inserted int;
  v_balance_after int;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'customer') then
    raise exception '請先以消費者帳號登入';
  end if;
  select target, reward into v_target, v_reward from (values
    ('first_order', 1, 30),
    ('portions_10', 10, 50),
    ('streak_3', 3, 80),
    ('stores_2', 2, 40)
  ) as t(key, target, reward) where t.key = p_task_key;
  if not found then raise exception '任務不存在'; end if;

  with done as (
    select o.id, o.store_id,
           (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Taipei')::date as d,
           coalesce((select sum(qty) from public.order_items i where i.order_id = o.id), 0) as portions
      from public.orders o
     where o.customer_id = auth.uid() and o.status = 'completed'
       and (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Taipei')::date >= v_week
       and (coalesce(o.completed_at, o.created_at) at time zone 'Asia/Taipei')::date < v_week + 7
  ),
  days as (select distinct d from done),
  streak as (
    select coalesce(max(run), 0) as best from (
      select count(*) as run from (
        select d, d - (row_number() over (order by d))::int as grp from days
      ) g group by grp
    ) r
  )
  select case p_task_key
           when 'first_order' then least(1, (select count(*) from done))
           when 'portions_10' then least(10, (select coalesce(sum(portions), 0) from done))
           when 'streak_3' then least(3, (select best from streak))
           when 'stores_2' then least(2, (select count(distinct store_id) from done))
         end
    into v_progress;

  if v_progress < v_target then
    raise exception '任務尚未完成：目前 %/%', v_progress, v_target;
  end if;

  insert into public.task_claims (customer_id, task_key, week_key, points)
  values (auth.uid(), p_task_key, v_week, v_reward)
  on conflict (customer_id, task_key, week_key) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then raise exception '這個任務本週已領取過了'; end if;

  insert into public.customer_points (customer_id, balance, lifetime_points)
  values (auth.uid(), v_reward, v_reward)
  on conflict (customer_id) do update
    set balance = public.customer_points.balance + v_reward,
        lifetime_points = public.customer_points.lifetime_points + v_reward,
        updated_at = now()
  returning balance into v_balance_after;

  insert into public.points_transactions
    (customer_id, delta, balance_after, source_type, source_id)
  values
    (auth.uid(), v_reward, v_balance_after, 'task', p_task_key || ':' || v_week::text)
  on conflict (customer_id, source_type, source_id) where source_id is not null
  do nothing;

  return jsonb_build_object(
    'task_key', p_task_key, 'week_key', v_week,
    'points', v_reward, 'balance', v_balance_after);
end $$;

do $$ begin
  alter publication supabase_realtime add table public.points_transactions;
exception when duplicate_object then null; end $$;
