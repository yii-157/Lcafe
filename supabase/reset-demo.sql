-- 重置示範資料（demo 前執行）：刪除示範歷史訂單後，重新執行 seed.sql 即可重演。
-- 真實註冊消費者的訂單（customer_id 不為 null）會保留，不會被刪。
delete from public.orders where customer_id is null;
-- 之後重新執行 seed.sql 補回示範訂單與庫存
