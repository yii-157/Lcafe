-- ⚠️ 歷史遷移檔：現行資料庫勿單獨執行，會覆蓋較新的函數/規則；請只跑 upgrade-all.sql。
-- ============================================================
-- 修正商品分類一致性（可重複執行；upgrade-all.sql 第 16 段已含本檔）
-- 分類規則依食用型態、不依麵包基底：
--   無夾餡烘焙（原味貝果、可頌、肉桂捲）→ 麵包糕點
--   夾餡即食（燻雞起司貝果、三明治）→ 輕食三明治
-- 只修正已知品名與示範商品，不動店家自訂品項的成分與價格。
-- ============================================================

update public.products
   set category = '麵包糕點'
 where name = '原味貝果'
   and category <> '麵包糕點';

update public.products
   set category = '輕食三明治'
 where name = '燻雞起司貝果'
   and category <> '輕食三明治';

-- 示範商品與快速上架模板對齊（成分／過敏原／熱量／品名）
update public.products
   set category = '輕食三明治',
       ingredients = '貝果、燻雞肉、起司、生菜、番茄、美乃滋',
       allergens = '麩質、蛋、奶、大豆',
       calories = 460
 where id = 'a0000000-0000-4000-8000-000000000005';

update public.products
   set name = '熱拿鐵',
       category = '咖啡飲品',
       ingredients = '咖啡豆、牛奶',
       allergens = '奶',
       calories = 150
 where id = 'a0000000-0000-4000-8000-000000000008';
