-- ============================================================
-- 備用取餐碼改 6 碼（QR 仍以唯一訂單 id 為主要識別）
-- 可重複執行。新訂單一律 6 碼，且同一分店未取貨訂單不重複；
-- 舊訂單既有 4 碼不更動，前端 QR 掃描與手動備案都相容。
-- 執行順序：upgrade-all.sql 第 12 段已含本檔，跑 upgrade-all.sql 一次即可。
-- ============================================================

create or replace function public.ensure_pickup_code_6()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_code text;
begin
  -- 同一分店同時下單時序列化產生備用碼，避免撞碼
  perform pg_advisory_xact_lock(hashtext('lcafe-pickup-code:' || new.store_id::text));

  v_code := new.pickup_code;
  if v_code is null or v_code !~ '^\d{6}$' or exists (
    select 1 from public.orders o
    where o.store_id = new.store_id
      and o.pickup_code = v_code
      and o.status in ('pending', 'ready', 'preparing')
  ) then
    loop
      v_code := lpad((floor(random() * 900000) + 100000)::text, 6, '0');
      exit when not exists (
        select 1 from public.orders o
        where o.store_id = new.store_id
          and o.pickup_code = v_code
          and o.status in ('pending', 'ready', 'preparing')
      );
    end loop;
    new.pickup_code := v_code;
  end if;
  return new;
end $$;

drop trigger if exists orders_pickup_code_6 on public.orders;
create trigger orders_pickup_code_6
before insert on public.orders
for each row execute function public.ensure_pickup_code_6();
