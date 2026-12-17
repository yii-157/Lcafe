-- ⚠️ 歷史遷移檔：現行資料庫勿單獨執行，會覆蓋較新的函數/規則；請只跑 upgrade-all.sql。
-- ============================================================
-- 剩食去向只留直接報廢（可重複執行；upgrade-all.sql 第 19 段已含本檔）
-- 時段結束沒賣掉一律直接報廢，不再提供其他去向選項；
-- 舊版其他去向紀錄統一改為報廢，報表只統計報廢份數/報廢率/真正浪費。
-- ============================================================

alter table public.products add column if not exists disposal_status text;
alter table public.products add column if not exists disposal_qty int;
alter table public.products add column if not exists disposed_at timestamptz;

alter table public.products
  drop constraint if exists products_disposal_status_check;
update public.products
   set disposal_status = 'scrap'
 where disposal_status is not null and disposal_status <> 'scrap';

alter table public.products
  add constraint products_disposal_status_check
  check (disposal_status is null or disposal_status = 'scrap');
