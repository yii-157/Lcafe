-- 全面檢查修正（可重複執行；upgrade-all.sql 第 25 段已含本檔）

-- ============================================================
-- 第 25 段：全面檢查修正（權限／報廢完整性／訂單狀態競態）
-- 可重複執行。消費者不可把自己改成店家；核銷必須先確認可取貨；
-- 取消只把仍可賣商品回庫存，過期券不再退回可用。
-- ============================================================

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid() and role = public.my_role()
              and store_id is not distinct from public.my_store());

-- 舊報廢列先補齊，再用 constraint 擋不完整報廢。
update public.products
   set disposal_qty = greatest(coalesce(disposal_qty, stock, 1), 1),
       disposed_at = coalesce(disposed_at, created_at, now()),
       disposal_reason = coalesce(nullif(btrim(disposal_reason), ''), '未填原因（舊紀錄）'),
       disposal_cost = coalesce(disposal_cost,
         original_price * greatest(coalesce(disposal_qty, stock, 1), 1)),
       is_on_shelf = false
 where disposal_status in ('discard', 'staff', 'welfare');
update public.products
   set disposal_qty = null, disposed_at = null,
       disposal_reason = null, disposal_cost = null
 where disposal_status is null;
alter table public.products drop constraint if exists products_disposal_complete_check;
alter table public.products add constraint products_disposal_complete_check check (
  (disposal_status is null and disposal_qty is null and disposed_at is null
   and disposal_reason is null and disposal_cost is null)
  or
  (disposal_status in ('discard', 'staff', 'welfare')
   and disposal_qty > 0 and disposed_at is not null
   and nullif(btrim(disposal_reason), '') is not null
   and disposal_cost >= 0)
);

drop function if exists public.cancel_order(uuid);
create or replace function public.cancel_order(p_order_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_item record;
  v_actor_role text;
  v_is_merchant boolean;
  v_is_customer boolean;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;

  select role into v_actor_role from public.profiles where id = auth.uid();
  v_is_merchant := v_actor_role = 'merchant' and public.can_manage_store(v_order.store_id);
  v_is_customer := v_order.customer_id = auth.uid();
  if not (v_is_merchant or v_is_customer) then
    raise exception '沒有權限取消這筆訂單';
  end if;
  if v_is_merchant and v_reason is null then
    raise exception '店家取消必須填寫取消原因';
  end if;
  if v_order.status in ('completed', 'cancelled') then
    raise exception '訂單已完成或已取消';
  end if;

  for v_item in select * from public.order_items where order_id = p_order_id loop
    update public.products
       set stock = case when disposal_status is null and expires_at > now()
                        then stock + v_item.qty else stock end,
           sold_count = greatest(0, sold_count - v_item.qty)
     where id = v_item.product_id;
    update public.daily_listings
       set sold_count = greatest(0, sold_count - v_item.qty)
     where store_id = v_order.store_id and listing_date = (v_order.created_at at time zone 'Asia/Taipei')::date;
  end loop;

  -- 折價券退回帳戶；兌換券所用的點數不另外退回，避免同一張券重複得利。
  if v_order.coupon_id is not null then
    update public.coupons
       set status = case when expires_at is not null and expires_at <= now()
                         then 'expired' else 'available' end,
           used_at = null, used_order_id = null
     where id = v_order.coupon_id and used_order_id = p_order_id;
  end if;

  update public.orders
     set status = 'cancelled',
         cancelled_by = case when v_is_merchant then 'merchant' else 'customer' end,
         cancelled_at = now(),
         cancellation_reason = case when v_is_merchant then v_reason else null end,
         refund_status = case
           when payment_method in ('line_pay', 'pxpay_plus', 'jkopay')
             then 'refund_to_original'
           else 'no_refund_needed'
         end
   where id = p_order_id;
end $$;
grant execute on function public.cancel_order(uuid, text) to authenticated;

create or replace function public.update_order_status(p_order_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare v_order public.orders; v_status text;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;
  if not public.can_manage_store(v_order.store_id) then raise exception '沒有權限操作這筆訂單'; end if;
  v_status := case when p_status = 'preparing' then 'ready' else p_status end;
  if v_status <> 'ready' then raise exception '狀態不正確（確認訂單後直接可取貨，完成取貨請掃 QR）'; end if;
  if v_order.status in ('completed', 'cancelled') then raise exception '訂單已完成或已取消'; end if;
  update public.orders set status = 'ready'
   where id = p_order_id and status in ('pending', 'ready');
  if not found then raise exception '訂單已完成或已取消'; end if;
end $$;
grant execute on function public.update_order_status(uuid, text) to authenticated;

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
grant execute on function public.verify_pickup(uuid, text) to authenticated;
