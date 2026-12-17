-- ⚠️ 歷史遷移檔：現行資料庫勿單獨執行，會覆蓋較新的函數/規則；請只跑 upgrade-all.sql。
-- ============================================================
-- 修正點數入帳冪等（可重複執行；upgrade-all.sql 第 18 段已含本檔）
-- 問題：通知若顯示「目前共 N 點」，歷史通知會共用現在餘額而看似重複；
--       前端已改為只顯示本筆 +N 點與來源。本檔再強化後端核銷：
--       鎖定訂單列，且只在訂單第一次轉為 completed、points_earned 仍為 0
--       時發點，兩台裝置同時掃 QR 也不會重複入帳。
-- ============================================================

alter table public.customer_points
  add column if not exists lifetime_points int not null default 0 check (lifetime_points >= 0);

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
  if coalesce(v_order.points_earned, 0) > 0 then raise exception '訂單已完成'; end if;

  select coalesce(sum(qty), 0) into v_portions
    from public.order_items where order_id = p_order_id;
  v_points := case when v_order.customer_id is null then 0 else v_portions * 10 end;

  -- 條件式更新搶完成狀態：只有第一次轉 completed 且尚未發點才會成功。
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
