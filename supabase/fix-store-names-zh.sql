-- ============================================================
-- 門市英文拼音名改中文顯示（可重複執行；upgrade-all.sql 第 24 段已含本檔）
-- ------------------------------------------------------------
-- 原因：全台門市清單來自公開清單彙整，少數分店在來源裡只有英文拼音名
-- （Banqiao Chongqing Store、Dapinglin Shop 等），匯入後選門市會顯示英文。
-- 前端已先以對照表改中文顯示（上傳 src 即生效）；本檔把資料庫名稱一併改中文，
-- 之後重跑 add-all-stores / upgrade-all 也不會變回英文。只改名稱/地址，不動訂單與商品。
-- ============================================================

update public.stores set name = 'L咖啡廳 板橋重慶門市' where name = 'L咖啡廳 Banqiao Chongqing Store';
update public.stores set name = 'L咖啡廳 大坪林門市' where name = 'L咖啡廳 Dapinglin Shop';
update public.stores set name = 'L咖啡廳 景平大勇門市' where name = 'L咖啡廳 Jingping Dayong Shop';
update public.stores set name = 'L咖啡廳 南勢角門市' where name = 'L咖啡廳 Nanshijiao Shop';
update public.stores set name = 'L咖啡廳 永安市場門市' where name = 'L咖啡廳 Yong''an Market';
update public.stores set name = 'L咖啡廳 民權成功門市' where name = 'L咖啡廳 Minquan Chenggong';
update public.stores set name = 'L咖啡廳 內湖三民門市' where name = 'L咖啡廳 Neihu Sanmin';
update public.stores set name = 'L咖啡廳 台積電十二廠六期門市' where name = 'L咖啡廳 台積電12P6門市';
update public.stores set name = 'L咖啡廳 台積電十二廠八期門市' where name = 'L咖啡廳 台積電12P8門市';
update public.stores set name = 'L咖啡廳 中壢太平洋門市' where name = 'L咖啡廳 中壢SOGO門市';
update public.stores set name = 'L咖啡廳 環球青埔門市' where name = 'L咖啡廳 環球A19門市';
update public.stores set name = 'L咖啡廳 環球林口門市' where name = 'L咖啡廳 環球A8門市';
update public.stores set name = 'L咖啡廳 外貿協會門市' where name = 'L咖啡廳 TICC外貿協會門市';
update public.stores set name = 'L咖啡廳 青少年育樂中心門市' where name = 'L咖啡廳 Y17門市';
update public.stores set name = 'L咖啡廳 內湖購物中心門市' where name = 'L咖啡廳 內湖CityLink門市';
update public.stores set name = 'L咖啡廳 南港購物中心門市' where name = 'L咖啡廳 南港CITYLINK門市';
update public.stores set name = 'L咖啡廳 景美門市' where name = 'L咖啡廳 景美SOHO門市';

update public.stores set address = '基隆市中正區德義里信一路168號1樓' where address = '1f, No. 168號信一路德義里中正區基隆市';
update public.stores set address = '桃園市中壢區青埔里高鐵站前東路一段1號1樓' where address = '1樓, No. 1號高鐵站前東路一段青埔里中壢區桃園市';
update public.stores set address = '臺北市信義區永吉里松山路11號3樓' where address = '3樓, No. 11號松山路永吉里信義區臺北市';
update public.stores set address = '高雄市新興區正氣里青年一路210號' where address = '210號, No. 210號青年一路正氣里新興區高雄市';
update public.stores set address = '雲林縣斗六市龍潭里大學路三段123號雲泰表演廳' where address = '雲林縣斗六市龍潭里大學路三段123號雲泰表演廳 EZ Plus';
