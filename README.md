# L咖啡廳惜食平台

學校專題用全端網站：商家把每日剩餘的咖啡廳餐點以惜食價上架，消費者下單後於**打烊前 1 小時**到店取餐。

## 架構：兩個網站、一個資料庫

```
消費者前台（Vercel 專案 A，VITE_APP_ROLE=customer）──┐
                                                        ├── Supabase（Postgres 資料庫 + Auth + Realtime）
店家後台（Vercel 專案 B，VITE_APP_ROLE=merchant）──┘
```

- 同一份程式碼部署兩次，靠環境變數 `VITE_APP_ROLE` 決定顯示哪一端。
- 消費者網站完全沒有店家後台的連結或路由；店家網站也沒有回消費者前台的連結。
- 兩端連同一個 Supabase，店家上架消費者即時可見，消費者下單店家後台即時出現（背景自動同步，畫面不顯示同步狀態）。
- 技術：Vite + React + TypeScript、Supabase（Postgres / Auth / Realtime / Row Level Security）。

## 功能總覽

**消費者前台**：小標題、商品首屏可見、搜尋與分類置頂列、門市篩選、購物車、登入後下單、取貨碼、訂單追蹤與取消、「我的惜食」成果（拯救份數、省下金額、減少食物浪費 kg、減少碳排放 kg CO₂e、約等同種樹棵數）、本月惜食計劃永續成果卡。商品卡、購物車、訂單頁都顯示取餐時段（打烊前 1 小時）與即時倒數，接近截止會醒目標示。

**店家後台**（五分頁，資訊不刪減、分類整理）：
- 總覽：關鍵 KPI、重要提醒、處理中訂單看板（待確認／準備中／可取貨）、最新訂單折疊區
- 訂單管理：狀態篩選（含筆數）、搜尋、排序、推進狀態、取貨碼核銷、取消（庫存加回）
- 商品管理：新增／編輯／刪除、庫存增減、上下架、搜尋與狀態篩選
- 數據報表：永續成果卡、近 7 日上架 vs 售出分組長條圖與去化率、品類占比、明日備貨建議
- 消費者惜食：參與人數、累計份數、減碳、取貨完成率、消費者排行

**帳號**：消費者註冊必填姓名、手機（09 開頭 10 碼驗證）、Email、密碼；可先瀏覽、下單前必須登入，結帳不填電話。店家帳號由平台開通、不可自行註冊（資料庫 RLS 已擋下自助註冊店家）。為方便教授課堂示範，消費者登入視窗有「示範帳號一鍵登入」、店家登入頁有「示範店家一鍵登入」；部署前須依下方第 2 步建立兩個示範帳號。

**庫存安全**：下單走 Postgres RPC `place_order`，以條件式更新原子扣庫存，最後一份不會被兩個人同時買走；取消訂單自動加回庫存。

## 部署教學（照順序做，約 20 分鐘）

### 第 1 步：建立 Supabase 專案
1. 到 [supabase.com](https://supabase.com) 註冊並建立新專案（免費方案即可），記下資料庫密碼。
2. 左側選單 **SQL Editor** → New query，貼上 `supabase/schema.sql` 全部內容，執行。
3. 再開一個 query，貼上 `supabase/seed.sql` 執行（建立 3 家門市、11 項商品、近 7 日數據與歷史訂單）。
4. 左側 **Authentication → Sign In / Providers**，往下找到 **User Signups** 區塊，把 **Confirm email** 開關關閉（OFF）並儲存。這樣消費者註冊後可直接登入，教授示範時不用去信箱點確認信。注意：這個開關不在 Email provider 面板裡面。
5. 左側 **Project Settings → API**：記下 **Project URL** 與 **anon public key**，第 3 步要用。

### 第 2 步：建立示範消費者與示範店家帳號
教授示範時可直接點一鍵登入，不必現場註冊或輸入帳密。請先建立以下兩個帳號；店家帳號不能自行註冊，必須用這個方式開通：
1. Supabase 左側 **Authentication → Users → Add user → Create new user**，建立示範消費者帳號：Email `demo@lcafe.example`、密碼 `demo1234`，勾選 **Auto Confirm** 後建立。
2. 再用同樣方式建立示範店家帳號：Email `merchant@lcafe.example`、密碼 `demo1234`，勾選 **Auto Confirm** 後建立。
3. 到 **SQL Editor** 執行以下 SQL，一次把兩個帳號寫入 `profiles` 並設定身分：
   ```sql
   insert into public.profiles (id, role, name, phone, store_id)
   select
     id,
     case email
       when 'demo@lcafe.example' then 'customer'
       when 'merchant@lcafe.example' then 'merchant'
     end,
     case email
       when 'demo@lcafe.example' then '示範消費者'
       when 'merchant@lcafe.example' then '林店長'
     end,
     case email
       when 'demo@lcafe.example' then '0912345678'
       when 'merchant@lcafe.example' then '0987654321'
     end,
     null
   from auth.users
   where email in ('demo@lcafe.example', 'merchant@lcafe.example')
   on conflict (id) do update set
     role = excluded.role,
     name = excluded.name,
     phone = excluded.phone,
     store_id = excluded.store_id;
   ```
   店家的 `store_id` 為 `null`，表示平台示範店家，可管理全部門市；若要綁定單一門市，填該門市的 id（在 Table Editor → stores 查看）。

> **重要**：示範一鍵登入與預設密碼 `demo1234` 只適合課堂示範。正式使用前請移除一鍵登入按鈕，或至少更改／停用示範帳號密碼，避免任何人都能進入帳號與店家後台。

### 第 3 步：部署兩個 Vercel 專案
1. 把本專案上傳到 GitHub（或用 Vercel CLI `vercel` 直接部署）。
2. 到 [vercel.com](https://vercel.com) **Add New → Project**，匯入同一個 repo，Framework 選 Vite。
3. 在 **Environment Variables** 設定三個必要變數：
   - `VITE_SUPABASE_URL` = 第 1 步的 Project URL
   - `VITE_SUPABASE_ANON_KEY` = 第 1 步的 anon public key
   - `VITE_APP_ROLE` = `customer`（消費者前台）
   - 示範一鍵登入預設使用第 2 步的帳號，不必另外設定。若改了示範帳號，消費者專案可加 `VITE_DEMO_CUSTOMER_EMAIL`、`VITE_DEMO_CUSTOMER_PASSWORD`。
4. Deploy，得到消費者網址（例如 `lcafe-save.vercel.app`）。
5. **再 Add New 一次同一個 repo**，環境變數相同，但 `VITE_APP_ROLE` 改填 `merchant`，得到店家後台網址（例如 `lcafe-admin.vercel.app`）。後台網址不要公開給消費者。若改了示範店家帳號，店家專案可加 `VITE_DEMO_MERCHANT_EMAIL`、`VITE_DEMO_MERCHANT_PASSWORD`。

本機開發：複製 `.env.example` 為 `.env` 填入變數，`npm install` 後 `npm run dev`；改 `VITE_APP_ROLE` 即可切換兩端。

### 第 4 步：驗證跨端流程（demo 前照著演一次）
1. 開店家後台，點「示範店家一鍵登入」→ 商品管理新增一個商品上架 → 開消費者前台（不用重新整理）應即時看到新商品。
2. 消費者前台點「示範帳號一鍵登入」（或自行註冊登入）→ 選**非預設門市**（例如一中店）的商品下單 → 店家後台應即時出現新訂單提示與待確認訂單。
3. 消費者取消訂單 → 商品庫存應加回。
4. 重新下單 → 店家依序按確認訂單、完成準備 → 輸入消費者訂單頁的取貨碼核銷 → 訂單完成，永續成果數字更新。

## 永續數據換算（估算值）

每份惜食依分類乘係數：麵包糕點 0.18 kg／0.45 kg CO₂e、輕食三明治 0.25 kg／0.65 kg CO₂e、甜點蛋糕 0.15 kg／0.40 kg CO₂e、咖啡飲品 0.35 kg／0.30 kg CO₂e；一棵樹一年約吸收 12 kg CO₂。係數定義在 `src/lib/types.ts` 與 `supabase/schema.sql` 的 `platform_stats`，兩處需一致。**寫報告時請標註為估算值並附上係數來源**（可查環境部碳足跡資料庫、FAO 食物浪費報告等公開資料後替換係數）。

## 重置示範資料
Demo 前想回到乾淨狀態：SQL Editor 執行 `supabase/reset-demo.sql` 後再執行 `supabase/seed.sql`。真實註冊消費者的訂單會保留。處理中示範訂單會以重新執行 seed 的當下時間建立（等待約 10～52 分鐘），所以後台看板等待時間若顯示異常久，重跑 reset + seed 即可刷新。

## 未來展望（報告可寫）
- 店家帳號審核流程（申請表單 + 平台核准後開通），正式上線移除示範一鍵登入與示範帳號，或至少更改／停用預設密碼。
- 手機號碼登入（Supabase Phone Auth，需簡訊服務）取代 Email 登入；目前手機存於 profiles。
- 線上付款、推播通知、地圖找附近門市、會員點數與優惠券。
- 備貨建議改用歷史銷售迴歸／機器學習預測。

## 專案結構
```
src/
  main.tsx                 依 VITE_APP_ROLE 載入對應介面；未設定 Supabase 時顯示設定教學
  components/
    CustomerApp.tsx        消費者前台
    MerchantApp.tsx        店家後台（五分頁）
    shared.tsx             永續成果卡、消費者登入/註冊
  lib/
    supabase.ts            Supabase 連線與角色判斷
    useData.ts             共用資料層（Realtime 背景同步）
    logic.ts               取餐時段/倒數、惜食換算、手機驗證
    types.ts               型別、分類、換算係數
supabase/
  schema.sql               資料表、RLS、RPC（下單/取消/核銷/統計）、Realtime
  seed.sql                 示範門市、商品、近7日數據、歷史訂單
  reset-demo.sql           重置示範訂單（保留真實訂單）
```
