-- ============================================================
-- 第 22 段：取消退款／店家取消原因／報廢三處理／飲品不列入剩食／自動下架
-- 可重複執行。既有資料庫請跑完整 upgrade-all.sql，或只跑本檔。
-- ============================================================

-- 1) 訂單取消原因與退款狀態
alter table public.orders
  add column if not exists cancelled_by text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancellation_reason text,
  add column if not exists refund_status text;

alter table public.orders drop constraint if exists orders_cancelled_by_check;
alter table public.orders
  add constraint orders_cancelled_by_check
  check (cancelled_by is null or cancelled_by in ('customer', 'merchant'));

alter table public.orders drop constraint if exists orders_refund_status_check;
alter table public.orders
  add constraint orders_refund_status_check
  check (refund_status is null or refund_status in (
    'refund_to_original', 'no_refund_needed'
  ));

-- 已取消的線上付款舊訂單補退款狀態；消費者通知會說明退回原付款管道。
update public.orders
   set refund_status = case
         when payment_method in ('line_pay', 'pxpay_plus', 'jkopay')
           then 'refund_to_original'
         else 'no_refund_needed'
       end
 where status = 'cancelled' and refund_status is null;

-- 2) 報廢處理：丟掉 discard／員工 staff／社福 welfare；三種都計報廢成本。
alter table public.products
  add column if not exists disposal_status text,
  add column if not exists disposal_qty int,
  add column if not exists disposed_at timestamptz,
  add column if not exists disposal_reason text,
  add column if not exists disposal_cost int;

alter table public.products
  drop constraint if exists products_disposal_status_check;
update public.products
   set disposal_status = 'discard'
 where disposal_status = 'scrap';

update public.products
   set disposal_reason = coalesce(nullif(btrim(disposal_reason), ''), '未填原因（舊紀錄）'),
       disposal_cost = coalesce(disposal_cost, original_price * coalesce(disposal_qty, 0))
 where disposal_status in ('discard', 'staff', 'welfare');

alter table public.products
  add constraint products_disposal_status_check
  check (disposal_status is null or disposal_status in ('discard', 'staff', 'welfare'));

-- 3) 飲品現做、不列入剩食：移除既有咖啡飲品商品與示範商品。
--    過去訂單的 order_items 快照保留，product_id 依 FK 設為 null。
delete from public.products where category = '咖啡飲品';

update public.products
   set description = replace(replace(replace(description,
         '三明治＋飲品', '三明治＋甜點'),
         '糕點＋咖啡', '糕點＋輕食'),
         '麵包＋飲品', '麵包＋甜點'),
       ingredients = replace(replace(replace(ingredients,
         '三明治＋飲品', '三明治＋甜點'),
         '糕點＋咖啡', '糕點＋輕食'),
         '麵包＋飲品', '麵包＋甜點')
 where category = '盲包';

alter table public.products drop constraint if exists products_category_check;
alter table public.products
  add constraint products_category_check
  check (category in ('麵包糕點', '輕食三明治', '甜點蛋糕', '盲包'));

-- 4) 已過期／非今日／舊的無保存期限商品先下架，隔天不自動上架。
update public.products
   set is_on_shelf = false
 where is_on_shelf
   and (
     (expires_at is not null and (
       expires_at <= now()
       or (expires_at at time zone 'Asia/Taipei')::date
          <> (now() at time zone 'Asia/Taipei')::date
     ))
     or (expires_at is null
       and (created_at at time zone 'Asia/Taipei')::date
           < (now() at time zone 'Asia/Taipei')::date)
   );

-- 5) 取消 RPC：店家必須填原因；線上付款標記退款退回原付款管道。
drop function if exists public.cancel_order(uuid);
create or replace function public.cancel_order(
  p_order_id uuid,
  p_reason text default null
)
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
       set stock = stock + v_item.qty,
           sold_count = greatest(0, sold_count - v_item.qty)
     where id = v_item.product_id;
    update public.daily_listings
       set sold_count = greatest(0, sold_count - v_item.qty)
     where store_id = v_order.store_id
       and listing_date = (v_order.created_at at time zone 'Asia/Taipei')::date;
  end loop;

  if v_order.coupon_id is not null then
    update public.coupons
       set status = 'available', used_at = null, used_order_id = null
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
