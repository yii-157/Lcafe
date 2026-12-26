-- 未來 50 天每日模擬上架：10 家示範門市在各自惜食時段開始時自動上架商品
-- 在 Supabase SQL Editor 執行一次即可；需要 pg_cron 擴充（Supabase 免費版可啟用）
create extension if not exists pg_cron;

create table if not exists public.simulate_config (
  id int primary key default 1,
  start_date date not null default (now() at time zone 'Asia/Taipei')::date,
  days int not null default 50
);
insert into public.simulate_config (id) values (1) on conflict (id) do update set days = 50;

create or replace function public.simulate_daily_listings()
returns void language plpgsql security definer as $$
declare
  today date := (now() at time zone 'Asia/Taipei')::date;
  cfg record;
  s record;
  items text[][] := array[
    ['原味可頌','麵包糕點','65','39'],
    ['燻雞起司三明治','輕食三明治','85','51'],
    ['巴斯克起司蛋糕','甜點蛋糕','95','57'],
    ['驚喜盲包','盲包','120','60'],
    ['藍莓貝果','麵包糕點','70','42'],
    ['鮪魚玉米三明治','輕食三明治','80','48']
  ];
  i int; idx int;
begin
  select * into cfg from public.simulate_config where id = 1;
  if today >= cfg.start_date + cfg.days then return; end if;
  for s in
    select * from public.stores
    where id in (
      'e3bb68b0-567d-5800-839a-393b61c2413b','5fd9aad6-5212-5960-8510-3af74340dbc8',
      '84350c95-92a1-541c-b044-978b06ededa0','901aaeed-2778-5fcf-94be-96976c0aebeb',
      '9d9781e7-a692-5024-ad53-ee36bf8d098f','5c3168b7-5077-5d1b-ae04-3e00845827db',
      '3d055066-1796-5e58-bc07-08a0eb97f6fd','0aea8352-3307-552a-8c6d-115fa6e4349e',
      'f134efca-f827-5997-8141-b61e3c943e33','52cbadee-caa1-577f-b35a-6feb0028bd01')
      -- 只在該店惜食時段內（打烊前 5 小時到打烊前 1 小時）上架，示範不例外
      and (now() at time zone 'Asia/Taipei')::time >= s.closing_time - interval '5 hours'
      and (now() at time zone 'Asia/Taipei')::time < s.closing_time - interval '1 hour'
      -- 今天還沒模擬過才上架，避免重複
      and not exists (
        select 1 from public.products p
        where p.store_id = s.id and p.description like '模擬上架 ' || today::text || '%')
  loop
    for i in 1..3 loop
      idx := 1 + floor(random() * array_length(items, 1))::int;
      insert into public.products
        (store_id, name, category, description, original_price, rescue_price, stock, is_on_shelf, expires_at)
      values (
        s.id,
        items[idx][1],
        items[idx][2],
        '模擬上架 ' || today::text,
        items[idx][3]::int, items[idx][4]::int,
        3 + floor(random() * 6)::int,
        true,
        ((today + s.closing_time - interval '1 hour') at time zone 'Asia/Taipei')
      );
    end loop;
  end loop;
end $$;

-- 每 30 分鐘檢查一次（UTC 時間排程，函式內用台北時間判斷時段）
select cron.unschedule('simulate-daily-listings')
where exists (select 1 from cron.job where jobname = 'simulate-daily-listings');
select cron.schedule('simulate-daily-listings', '*/30 * * * *',
  $$select public.simulate_daily_listings()$$);

-- 立刻跑一次：若現在在某店時段內，馬上就有商品
select public.simulate_daily_listings();
