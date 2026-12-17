-- ⚠️ 歷史遷移檔：現行資料庫勿單獨執行，會覆蓋較新的函數/規則；請只跑 upgrade-all.sql。
-- ============================================================
-- 商家取消訂單通知（可重複執行；upgrade-all.sql 第 15 段已含本檔）
-- 1) orders 記錄取消者與取消時間，消費者端只對商家取消發鈴鐺通知；
--    消費者自己取消不通知自己，舊訂單沒有紀錄時不推測、不誤發。
-- 2) cancel_order 依登入身分寫入 cancelled_by，庫存加回、折價券退回維持原邏輯。
-- ============================================================

alter table public.orders
  add column if not exists cancelled_by text,
  add column if not exists cancelled_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'orders_cancelled_by_check'
       and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_cancelled_by_check
      check (cancelled_by is null or cancelled_by in ('customer', 'merchant'));
  end if;
end $$;

create or replace function public.cancel_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_item record;
  v_actor_role text;
  v_is_merchant boolean;
  v_is_customer boolean;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception '找不到訂單'; end if;

  select role into v_actor_role from public.profiles where id = auth.uid();
  v_is_merchant := v_actor_role = 'merchant' and public.can_manage_store(v_order.store_id);
  v_is_customer := v_order.customer_id = auth.uid();
  if not (v_is_merchant or v_is_customer) then
    raise exception '沒有權限取消這筆訂單';
  end if;
  if v_order.status in ('completed', 'cancelled') then
    raise exception '訂單已完成或已取消';
  end if;

  for v_item in select * from public.order_items where order_id = p_order_id loop
    update public.products
       set stock = stock + v_item.qty, sold_count = greatest(0, sold_count - v_item.qty)
     where id = v_item.product_id;
    update public.daily_listings
       set sold_count = greatest(0, sold_count - v_item.qty)
     where store_id = v_order.store_id and listing_date = v_order.created_at::date;
  end loop;

  -- 折價券退回帳戶；兌換券所用的點數不另外退回，避免同一張券重複得利。
  if v_order.coupon_id is not null then
    update public.coupons
       set status = 'available', used_at = null, used_order_id = null
     where id = v_order.coupon_id and used_order_id = p_order_id;
  end if;

  update public.orders
     set status = 'cancelled',
         cancelled_by = case when v_is_merchant then 'merchant' else 'customer' end,
         cancelled_at = now()
   where id = p_order_id;
end $$;
