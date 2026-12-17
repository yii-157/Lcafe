-- ============================================================
-- 拿掉訂單「準備中」狀態（剩食本來就是剩下的食物，不用現做）
-- 可重複執行。訂單流程改為：待確認 →（店家確認）→ 可取貨 →（掃 QR）→ 已取貨。
-- 舊訂單若還停在 preparing，一律轉成 ready（可取貨），不會壞掉。
-- 執行順序：upgrade-all.sql 第 11 段已含本檔，跑 upgrade-all.sql 一次即可。
-- ============================================================

-- 1) 舊 preparing 訂單轉為可取貨
update public.orders set status = 'ready' where status = 'preparing';

-- 2) 店家推進狀態 RPC：只接受確認為可取貨；
--    舊版前端若還送 preparing，相容轉成 ready；已完成/已取消不可再改。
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
