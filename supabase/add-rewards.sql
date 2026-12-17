-- ⚠️ 歷史遷移檔：現行資料庫勿單獨執行，會覆蓋較新的函數/規則；請只跑 upgrade-all.sql。
-- ============================================================
-- 升級：惜食/集點強化（等級累計點數＋本週任務＋兌換階梯）
-- 已上線的資料庫執行這一份即可（可重複執行）。
-- 執行順序：add-blindbag → add-points → add-payment → add-rewards（本檔最後跑）。
-- 集點規則：完成取貨每 1 份 10 點；兌換階梯 50 點換 NT$20、100 點換 NT$45、
-- 200 點換 NT$100（效期 30 天、每單限用一張、折抵不超過訂單金額）。
-- 等級依「累計獲得點數」判定，換券扣可用點數、不扣累計。
-- ============================================================

-- 1) 累計獲得點數（等級用）
alter table public.customer_points
  add column if not exists lifetime_points int not null default 0 check (lifetime_points >= 0);
-- 回填：至少不低於目前餘額，也不低於歷來完成訂單已發點數合計（只往上補，可重複執行）
update public.customer_points cp
   set lifetime_points = greatest(
     cp.lifetime_points, cp.balance,
     coalesce((select sum(o.points_earned) from public.orders o
                where o.customer_id = cp.customer_id and o.status = 'completed'), 0))
 where cp.lifetime_points < greatest(
     cp.balance,
     coalesce((select sum(o.points_earned) from public.orders o
                where o.customer_id = cp.customer_id and o.status = 'completed'), 0));

-- 2) 本週任務領取紀錄（防重複領取；week_key = 台北週一日期）
create table if not exists public.task_claims (
  customer_id uuid not null references public.profiles(id) on delete cascade,
  task_key text not null,
  week_key date not null,
  points int not null check (points > 0),
  claimed_at timestamptz not null default now(),
  primary key (customer_id, task_key, week_key)
);
alter table public.task_claims enable row level security;
drop policy if exists task_claims_read on public.task_claims;
create policy task_claims_read on public.task_claims for select using (customer_id = auth.uid());

-- 3) RPC：兌換階梯（取代舊版無參數 redeem_coupon）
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
  -- 只扣可用點數，累計獲得點數（等級）不動
  update public.customer_points
     set balance = balance - p_points, updated_at = now()
   where customer_id = auth.uid();
  insert into public.coupons (customer_id, title, amount, status, expires_at)
  values (auth.uid(), '惜食折價券', p_amount, 'available', now() + interval '30 days')
  returning * into v_coupon;
  return jsonb_build_object('id', v_coupon.id, 'amount', v_coupon.amount,
                            'balance', v_balance - p_points, 'expires_at', v_coupon.expires_at);
end $$;

-- 4) RPC：取貨碼核銷發點同步累計（覆蓋 add-points 版，只發一次的邏輯不變）
create or replace function public.verify_pickup(p_order_id uuid, p_code text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_portions int;
  v_points int;
begin
  -- 鎖定訂單列，兩台裝置同時掃碼也只會有一邊完成核銷。
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  if v_order.pickup_code <> p_code then raise exception '取貨碼不正確'; end if;
  if v_order.status = 'completed' then raise exception '訂單已完成'; end if;
  if v_order.status = 'cancelled' then raise exception '訂單已取消'; end if;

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
          updated_at = now();
  end if;
end $$;

-- 5) RPC：領取本週任務獎勵（後端驗證進度、防重複領取；台北週一重置）
create or replace function public.claim_weekly_task(p_task_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_week date := (now() at time zone 'Asia/Taipei')::date
                 - ((extract(isodow from (now() at time zone 'Asia/Taipei'))::int) - 1);
  v_target int;
  v_reward int;
  v_progress int := 0;
  v_inserted int;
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

  -- 本週已完成訂單（完成日期以台北時間計）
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
        updated_at = now();

  return jsonb_build_object('task_key', p_task_key, 'week_key', v_week, 'points', v_reward);
end $$;

-- 6) Realtime（任務領取即時更新）
do $$ begin
  alter publication supabase_realtime add table public.task_claims;
exception when duplicate_object then null; end $$;
