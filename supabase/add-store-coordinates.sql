-- ============================================================
-- 附近門市距離排序：stores 新增精確座標欄位
-- 可重複執行。前端排序優先使用 latitude/longitude；
-- 尚無精確座標的門市，前端以行政區中心近似並標示「約」距離，
-- 不會把近似距離假裝成精確距離。日後取得完整門牌座標
-- （例如內政部 TGOS 全國門牌地址定位服務批次比對，需申請審核）
-- 可直接 update 本表 latitude/longitude，前端不需改版。
-- ============================================================

alter table public.stores add column if not exists latitude double precision;
alter table public.stores add column if not exists longitude double precision;

-- 示範門市精確座標（公開地圖資料查證，2026-12-15；只更新地址相符者）
update public.stores
   set latitude = 24.159026, longitude = 120.682206
 where name = 'L咖啡廳 健行門市' and address like '%健行路391號%';

update public.stores
   set latitude = 24.1494, longitude = 120.6470
 where name = 'L咖啡廳 文心一店' and address like '%文心路一段376號%';

-- 台中科大門市尚無查證到的精確座標，維持 null，前端以北區中心近似並標示「約」。
