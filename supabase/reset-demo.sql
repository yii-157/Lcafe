-- 重置示範資料（demo 前執行）：刪除示範歷史訂單與近 30 日示範上架數據後，
-- 重新執行 seed.sql 即可重演（日期會以執行當天重新產生，每日更新）。
-- 真實註冊消費者的訂單（customer_id 不為 null）會保留，不會被刪。
delete from public.orders where customer_id is null;
delete from public.daily_listings where listing_date >= current_date - interval '29 days';
-- 之後重新執行 seed.sql 補回示範訂單、盲包庫存與近 30 日數據；
-- 處理中示範訂單會以執行當下時間重新建立，等待時間回到合理範圍
