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

**消費者前台（App 樣式底部導覽：首頁／地圖／訂單／惜食／我的）**：商品圖為寫實食物攝影風格（每一分類一張統一圖）。首頁：小標題、今日日期、搜尋與分類置頂列（含「盲包」）、門市篩選、購物車、登入後下單；點商品看詳情（大圖、價格、保存時限、取餐時間、成分、過敏原、份量、熱量）。地圖頁：三家分店地址、打烊與取餐時間、今日份數，可篩選該店商品或開 Google 地圖導航。訂單頁：取貨碼、狀態時間軸、取消（折價券退回）。惜食頁：**只顯示消費者自己的成果**（本月/累計拯救份數、省下金額、減少浪費 kg、減少碳排 kg CO₂e、等於種樹棵數；未登入只引導登入，不顯示全平台數字）與集點獎勵。我的頁：帳號、點數、通知設定、登出。商品卡顯示取餐時段（打烊前 1 小時）與保存時限倒數（不到 1 小時變紅、過期不可下單）。

**集點獎勵**：完成取貨每 1 份得 10 點，50 點兌換 NT$20 折價券（效期 30 天），結帳時可選券折抵；點數與折價券存 Supabase（`customer_points`、`coupons`），下單/取消/核銷 RPC 防重複使用與重複發點，取消訂單折價券自動退回。店家後台訂單卡會顯示折價金額與已發點數。

**取餐提醒**：我的頁可開關「取貨前 30 分鐘提醒」，開啟時請求瀏覽器通知權限，取餐開始前 30 分鐘跳通知，首頁/訂單頁也有頁面內提醒。瀏覽器通知需保持頁面開啟，完全關閉瀏覽器無法保證推播（正式版需 Web Push）。

**店家後台**（五分頁，資訊不刪減、分類整理）：
- 總覽：關鍵 KPI、重要提醒、處理中訂單看板（待確認／準備中／可取貨）、最新訂單折疊區
- 訂單管理：狀態篩選（含筆數）、搜尋、排序、推進狀態、上方統一輸入取貨碼確認取貨、取消（份數加回）
- 商品管理：分店→分類兩層篩選、剩餘商品價格列表（原價／惜食價／還剩份數／保存時限倒數，可依快到期排序）、新增／編輯／刪除（上架可選分類含盲包、保存時限、成分、過敏原、份量、熱量）、可賣份數增減、開始／停止販售；成分沒填時消費者端先顯示分類常見內容提示
- 數據報表：剩食銷售收入（原價總值、促銷收入、報廢會損失、促銷挽回）、永續成果卡、惜食銷售趨勢近 7 日／近 30 日切換（上架 vs 賣出）、近 7/30 天剩食與成功售出率、各分類份數、門市惜食比較
- 消費者惜食：參加人數、累計份數、減少碳排、完成取貨比例、消費者排行

**帳號**：消費者註冊必填姓名、手機（09 開頭 10 碼驗證）、Email、密碼；可先瀏覽、下單前必須登入，結帳不填電話。店家帳號由平台開通、不可自行註冊（資料庫 RLS 已擋下自助註冊店家）。為方便教授課堂示範，消費者登入視窗有「示範帳號一鍵登入」、店家登入頁有「示範店家一鍵登入」；部署前須依下方第 2 步建立兩個示範帳號。

**庫存安全**：下單走 Postgres RPC `place_order`，以條件式更新原子扣庫存，最後一份不會被兩個人同時買走；取消訂單自動加回庫存。

## 部署教學（照順序做，約 20 分鐘）

### 第 1 步：建立 Supabase 專案
1. 到 [supabase.com](https://supabase.com) 註冊並建立新專案（免費方案即可），記下資料庫密碼。
2. 左側選單 **SQL Editor** → New query，貼上 `supabase/schema.sql` 全部內容，執行。
3. 再開一個 query，貼上 `supabase/seed.sql` 執行（建立 3 家門市、14 項商品含每店 1 項驚喜盲包與成分/過敏原、近 30 日數據與歷史訂單）。新安裝的 schema 已含集點/折價券，不必再跑升級 SQL。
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
4. 重新下單 → 店家依序按確認訂單、完成準備 → 輸入消費者訂單頁的取貨碼確認取貨 → 訂單完成，永續成果數字更新。

## 永續數據換算（估算值）

每份惜食依分類乘係數：麵包糕點 0.18 kg／0.45 kg CO₂e、輕食三明治 0.25 kg／0.65 kg CO₂e、甜點蛋糕 0.15 kg／0.40 kg CO₂e、咖啡飲品 0.35 kg／0.30 kg CO₂e、盲包 0.30 kg／0.60 kg CO₂e；一棵樹一年約吸收 12 kg CO₂。係數定義在 `src/lib/types.ts` 與 `supabase/schema.sql` 的 `platform_stats`，兩處需一致。**寫報告時請標註為估算值並附上係數來源**（可查環境部碳足跡資料庫、FAO 食物浪費報告等公開資料後替換係數）。

## 已上線資料庫升級（照順序跑）
已經部署過的專案不用重跑 schema/seed，到 Supabase **SQL Editor** 依序執行（都可重複執行）：
1. `supabase/add-blindbag.sql`（若之前已跑過可跳過）：保存時限欄位、盲包、近 30 日趨勢示範資料。
2. `supabase/add-points.sql`（本次必跑）：商品成分/過敏原/份量/熱量欄位並補示範商品成分、集點與折價券資料表、訂單折扣欄位、兌換/下單套券/取消退券/核銷發點 RPC。**一定要在 add-blindbag 之後跑**，因為它會更新下單 RPC。
3. `supabase/add-payment.sql`（付款方式）：orders 新增 payment_method/payment_status、下單 RPC 支援付款方式。**一定要在 add-points 之後跑**。行動支付只提供 LINE Pay／全支付／街口支付，選了會進模擬線上付款畫面，確認付款（示範）後才建立訂單並標示已線上付款（示範）；未串接真實金流、不會真的扣款，也不收集帳號密碼。現場支付為取餐時付款。若之前已跑過舊版 add-payment.sql，這次要重新跑更新版（付款方式值已改為 line_pay/pxpay_plus/jkopay/pay_at_store）。未跑本檔時下單會自動退回舊版（付款方式不存入，成功畫面會提示）。
4. SQL 跑完後，把新版 **`src`、`public`、`supabase` 三個資料夾**上傳 GitHub 覆蓋並 commit，兩個 Vercel 專案會自動重新部署。
5. 部署後驗證：消費者底部導覽五頁、點商品看成分/過敏原、下單→店家核銷取貨碼→消費者惜食頁點數增加、50 點換券→結帳選券折抵、店家訂單卡看到折價金額。

已賣完或已過保存時限的商品，消費者端不顯示（首頁/搜尋/分類/地圖統計只算可購買）；店家後台總覽與商品管理會跳提示橫幅，商品列也有標籤提醒補貨/調整保存時限/下架。

若示範商品都不見了（已過保存時限或已賣完）：在 Supabase SQL Editor 跑 `supabase/fix-demo-expiry.sql`（可重複執行），會把示範商品保存時限刷新到下一個打烊時刻並補回示範份數；或到店家後台重新上架／調整保存時限。add-points.sql 與 seed.sql 也已內含保存時限刷新。

程式在 add-points.sql 未跑之前也不會壞（下單自動退回舊版、集點顯示 0 並提示尚未開通），但集點/折價券功能要跑完 SQL 才會生效。

## 重置示範資料
Demo 前想回到乾淨狀態：SQL Editor 執行 `supabase/reset-demo.sql` 後再執行 `supabase/seed.sql`（近 30 日趨勢與盲包庫存會以執行當天重新產生）。真實註冊消費者的訂單會保留。處理中示範訂單會以重新執行 seed 的當下時間建立。

## 未來展望（報告可寫）
- 店家帳號審核流程（申請表單 + 平台核准後開通），正式上線移除示範一鍵登入與示範帳號，或至少更改／停用預設密碼。
- 手機號碼登入（Supabase Phone Auth，需簡訊服務）取代 Email 登入；目前手機存於 profiles。
- 線上付款、Web Push 推播（目前為頁面開啟時的瀏覽器通知）、地圖找附近門市距離排序。

## 專案結構
```
src/
  main.tsx                 依 VITE_APP_ROLE 載入對應介面；未設定 Supabase 時顯示設定教學
  components/
    CustomerApp.tsx        消費者前台（底部導覽五頁：首頁/地圖/訂單/惜食/我的）
    MerchantApp.tsx        店家後台（五分頁）
    shared.tsx             永續成果卡、消費者登入/註冊
  lib/
    supabase.ts            Supabase 連線與角色判斷
    useData.ts             共用資料層（Realtime 背景同步）
    logic.ts               取餐時段/倒數、惜食換算、手機驗證
    types.ts               型別、分類、換算係數
supabase/
  schema.sql               資料表、RLS、RPC（下單/取消/確認取貨/統計）、Realtime
  seed.sql                 示範門市、商品（含盲包）、近30日數據、歷史訂單
  add-blindbag.sql         已上線資料庫升級：盲包＋保存時限欄位＋近30日示範數據
  add-points.sql           已上線資料庫升級：集點/折價券＋成分/過敏原（在 add-blindbag 之後跑）
  add-payment.sql          已上線資料庫升級：付款方式（在 add-points 之後跑）
  fix-demo-expiry.sql      示範商品過期/賣完修復：刷新保存時限＋補份數（可重複執行）
  reset-demo.sql           重置示範訂單與趨勢數據（保留真實訂單）
```
