# L咖啡廳惜食平台

學校專題用全端網站：商家把每日剩餘的咖啡廳餐點以惜食價上架，剩食營業時間為每天 **17:00 到打烊前 1 小時**，消費者下單時自選取餐時間（每 30 分鐘一個時段，且不晚於商品保存期限），到店出示 QR Code 由店家掃描取貨。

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

**消費者前台（App 樣式底部導覽：首頁／地圖／訂單／惜食／我的）**：商品圖為寫實食物攝影風格（每一分類一張統一圖）。首頁：小標題、今日日期、搜尋與分類置頂列（含「盲包」）、門市篩選、購物車、登入後下單；點商品看詳情（大圖、價格、保存時限、取餐時間、成分、過敏原、熱量）。地圖頁：全台 496 家門市（20 縣市，名稱一律「L咖啡廳＋分店名」），縣市篩選＋關鍵字搜尋、列表上限顯示（顯示更多），每家顯示地址、打烊時間、今日份數（無商品顯示「今日尚無惜食商品」），可篩選該店商品或開 Google 地圖導航。首頁門市篩選與店家後台分店選擇同樣改搜尋式，不一次渲染幾百家。訂單頁：取貨 QR Code（不顯示取貨碼數字）、選定的取餐時間與倒數、狀態時間軸、取消（折價券退回）。惜食頁：**只顯示消費者自己的成果**（本月/累計拯救份數、省下金額、減少浪費 kg、減少碳排 kg CO₂e、等於種樹棵數；未登入只引導登入，不顯示全平台數字）與集點獎勵。我的頁：帳號、點數、通知設定、登出。商品卡與詳情顯示保存期限與可選取餐範圍（17:00 起、最晚到打烊前 1 小時與保存期限較早者；例如三明治保存到 18:00 就顯示 17:00–18:00 可取餐、麵包保存到打烊就 17:00–21:00 可取餐），保存期限不到 1 小時變紅、過期或保存期限早於 17:00 賣不了的商品消費者端不顯示。結帳分兩步：第一步購物車確認商品（門市大卡、縮圖、原價刪除線＋惜食價、數量步進、金額卡含已省金額）；第二步只做決策（取貨門市、取餐時間膠囊、付款方式縱向選項、折價券、備註、金額明細），底部固定按鈕顯示所選取餐時間與總金額。不分段、不拆單：一筆訂單自選取餐時間，超過購物車最早保存期限的膠囊會停用並一行註明原因（例如「三明治保存至 18:00，請選 18:00 前」），後端 RPC 也會擋下不合規時間；備註存入訂單、店家後台看得到。

**惜食頁（個人成果）**：只算自己已完成取貨的訂單——雙動機大卡（累計挽救份數＋減碳＋共省下＋完成訂單）、等值換算（約等於幾棵樹一年吸碳，估算）、近 7 天趨勢長條圖、本月月曆熱力圖、成就徽章牆（份數階梯 1/5/10/25/50/100＋連續 3/7 天，未解鎖灰階）、最近紀錄；未登入顯示引導＋空狀態骨架。

**集點獎勵**：完成取貨每 1 份得 10 點。等級依「累計獲得點數」判定（種子 0／幼苗 200／小樹 600／大樹 1500），換券只扣可用點數、不扣等級，兩種點數分開顯示並註明。本週任務（每週一重置）：本週第一單 +30、本週累計 10 份 +50、連續 3 天 +80、探索 2 家門市 +40，達成按領取入帳、後端驗證進度防重複領取；首頁有精簡任務卡、頂欄常駐點數膠囊。兌換階梯：50 點換 NT$20、100 點換 NT$45、200 點換 NT$100（效期 30 天、每單限用一張、折抵不超過訂單金額），結帳時可選券折抵，折價券以錢包式票券卡管理。點數/折價券/任務領取存 Supabase（`customer_points`、`coupons`、`task_claims`），下單/取消/核銷/領獎 RPC 防重複使用、重複發點與重複領取，取消訂單折價券自動退回。店家後台訂單卡會顯示折價金額與已發點數。

**通知中心**：消費者登入後頂欄右上角有點數膠囊（⭐＋數字，點擊進集點區；用戶名字只在「我的」頁）與通知鈴鐺，未讀有紅點徽章；未登入不顯示鈴鐺與未讀數。通知由現有資料推導且文案寫明關鍵資訊：訂單已確認（含門市與取餐時間）／可取貨（提醒帶 QR）／取餐前 30 分鐘（含時間與門市）、點數入帳 +N 點、任務可領 +N 點、折價券兌換扣點入帳（顯示扣除點數與兌換金額）／即將到期（含金額與天數）（只通知個人操作，不通知新上架商品）；已讀存 localStorage，點通知跳到對應頁。站內通知不是推播。

**取餐提醒**：我的頁可開關「取貨前 30 分鐘提醒」，開啟時請求瀏覽器通知權限，選定取餐時間前 30 分鐘跳通知，首頁/訂單頁也有頁面內提醒。瀏覽器通知需保持頁面開啟，完全關閉瀏覽器無法保證推播（正式版需 Web Push）。

**店家後台**（五分頁，資訊不刪減、分類整理）：
- 總覽：掃 QR 取貨（開相機掃客人 QR、先看訂單摘要確認再完成；掃不到有隱藏手動備案）、關鍵 KPI、重要提醒、處理中訂單看板（待確認／準備中／可取貨）
- 訂單管理：狀態篩選（含筆數）、搜尋、排序、推進狀態、上方統一掃 QR 確認取貨、取消（份數加回）；訂單卡顯示客人選的取餐時間與倒數、不顯示取貨碼
- 商品管理：分店→分類兩層篩選、剩餘商品價格列表（原價／惜食價／還剩份數／保存時限倒數，可依快到期排序）、新增／編輯／刪除（上架可選分類含盲包、保存時限（今日 14:00／16:00／18:00／20:00 前、打烊前、2／4 小時內、明天打烊前，表單即時預覽客人可選取餐範圍，保存期限早於 17:00 會警告剩食時段賣不了）、成分、過敏原、熱量；編輯儲存會驗證真的更新到，失敗在表單內顯示原因、不清空表單）、可賣份數增減、開始／停止販售；成分沒填時消費者端先顯示分類常見內容提示
- 數據報表：剩食銷售收入（原價總值、促銷收入、報廢會損失、促銷挽回）、永續成果卡、惜食銷售趨勢近 7 日／近 30 日切換（上架 vs 賣出）、近 7/30 天剩食與成功售出率、各分類份數、門市惜食比較
- 消費者惜食：參加人數、累計份數、減少碳排、完成取貨比例、消費者排行

**帳號**：消費者註冊必填姓名、手機（09 開頭 10 碼驗證）、Email、密碼；可先瀏覽、下單前必須登入，結帳不填電話。店家帳號由平台開通、不可自行註冊（資料庫 RLS 已擋下自助註冊店家）。為方便教授課堂示範，消費者登入視窗有「示範帳號一鍵登入」、店家登入頁有「示範店家一鍵登入」；部署前須依下方第 2 步建立兩個示範帳號。

**庫存安全**：下單走 Postgres RPC `place_order`，以條件式更新原子扣庫存，最後一份不會被兩個人同時買走；取消訂單自動加回庫存。

## 部署教學（照順序做，約 20 分鐘）

### 第 1 步：建立 Supabase 專案
1. 到 [supabase.com](https://supabase.com) 註冊並建立新專案（免費方案即可），記下資料庫密碼。
2. 左側選單 **SQL Editor** → New query，貼上 `supabase/schema.sql` 全部內容，執行。
3. 再開一個 query，貼上 `supabase/seed.sql` 執行（建立示範商品承接的 3 家台中真實分店（台中科大門市、健行門市、文心一店）、14 項商品含每店 1 項驚喜盲包與成分/過敏原、近 30 日數據與歷史訂單），接著貼上 `supabase/add-all-stores.sql` 執行匯入全台 496 家門市（20 縣市、逐店打烊時間；示範商品的 3 家門市已在清單內）。新安裝的 schema 已含集點/折價券/等級/任務，不必再跑其他升級 SQL。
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
2. 消費者前台點「示範帳號一鍵登入」（或自行註冊登入）→ 選**任一有商品的門市**（例如健行門市）的商品下單 → 店家後台應即時出現新訂單提示與待確認訂單。
3. 消費者取消訂單 → 商品庫存應加回。
4. 重新下單（可混三明治＋麵包，結帳選取餐時間看超過保存期限的時段被停用）→ 店家依序按確認訂單、完成準備 → 後台掃消費者訂單頁 QR、確認摘要完成取貨 → 訂單完成、點數入帳，永續成果數字更新。

## 永續數據換算（估算值）

每份惜食依分類乘係數：麵包糕點 0.18 kg／0.45 kg CO₂e、輕食三明治 0.25 kg／0.65 kg CO₂e、甜點蛋糕 0.15 kg／0.40 kg CO₂e、咖啡飲品 0.35 kg／0.30 kg CO₂e、盲包 0.30 kg／0.60 kg CO₂e；一棵樹一年約吸收 12 kg CO₂。係數定義在 `src/lib/types.ts` 與 `supabase/schema.sql` 的 `platform_stats`，兩處需一致。**寫報告時請標註為估算值並附上係數來源**（可查環境部碳足跡資料庫、FAO 食物浪費報告等公開資料後替換係數）。


## 附近門市與座標來源（誠實標示）

消費者首頁門市選擇器與地圖頁有「附近門市」按鈕，**點擊後才請求瀏覽器定位權限**，不一進站就跳權限；允許後依距離由近到遠排序並顯示距離，拒絕/不支援時提示並維持原本縣市＋關鍵字搜尋。定位只在使用者裝置上計算距離，不上傳、不儲存。

座標現況：原本 stores 只有分店名/地址/縣市/打烊時間，沒有經緯度。批次地理編碼評估：內政部 TGOS 全國門牌地址定位服務可回 WGS84 座標，但進階 API 需申請審核取得 APPID/APIKEY，一般批次比對也需帳號，無法在無申請下直接取得 496 家精確座標；OpenStreetMap Nominatim 公開服務不適合大量自動批次查詢；Google Geocoding 需 API 金鑰與帳務設定。因此本次先做：

- stores 新增 `latitude`/`longitude`（`supabase/add-store-coordinates.sql`，已併入 upgrade-all 第 10 段）；健行門市（24.159026, 120.682206）、文心一店（24.1494, 120.6470）寫入公開地圖資料查證座標，顯示實際距離；台中科大門市未查證到精確座標，維持近似。
- 其餘門市以行政區中心點近似（`src/lib/districtCenters.json`：20 縣市 360 個行政區中心，公開行政區列表彙整 https://gist.github.com/memochou1993/aa9b6b1185221f88a03109f10d32e5e2 ），496 家地址全數可解析到行政區；距離一律標示「約 X km」，排序為約略排序，不假裝精確。
- 日後申請 TGOS 批次比對取得全門市門牌座標後，直接 update stores 的 latitude/longitude，前端不需改版，距離標示自動由「約」改為實際距離。寫報告時請照此誠實描述為「行政區中心近似＋示範門市精確座標」。

## 已上線資料庫升級（照順序跑）
已經部署過的專案不用重跑 schema/seed。**最簡單：到 Supabase SQL Editor 貼上 `supabase/upgrade-all.sql` 一次 Run 完**——它把下面 1～10 支升級 SQL（add-blindbag → add-points → add-payment → add-rewards → add-qr-pickup → add-pickup-time → add-all-stores → remove-demo-stores → fix-demo-orders → add-store-coordinates）依序合併成一份，可重複執行（檔頭已先補 stores.city 欄位，避免舊資料庫報 column "city" does not exist）；已跑過其中幾支、或不確定跑過哪幾支，都直接跑這一份即可，不必逐支對照。函數最終版已排好順序：下單 `place_order` 以自選取餐時間版為準（折價券＋付款＋取餐時間驗證），核銷 `verify_pickup` 與兌換 `redeem_coupon` 以集點強化版為準。重跑會刷新示範資料（盲包庫存、近 30 日趨勢示範列、示範商品保存時限），不影響真實訂單、點數餘額與已領任務紀錄。

若想逐支執行，依序跑下面 1～10（都可重複執行）：
1. `supabase/add-blindbag.sql`（若之前已跑過可跳過）：保存時限欄位、盲包、近 30 日趨勢示範資料。
2. `supabase/add-points.sql`（本次必跑）：商品成分/過敏原/份量/熱量欄位並補示範商品成分、集點與折價券資料表、訂單折扣欄位、兌換/下單套券/取消退券/核銷發點 RPC。**一定要在 add-blindbag 之後跑**，因為它會更新下單 RPC。
3. `supabase/add-payment.sql`（付款方式）：orders 新增 payment_method/payment_status、下單 RPC 支援付款方式。**一定要在 add-points 之後跑**。行動支付只提供 LINE Pay／全支付／街口支付，選了會進模擬線上付款畫面，確認付款（示範）後才建立訂單並標示已線上付款（示範）；未串接真實金流、不會真的扣款，也不收集帳號密碼。現場支付為取餐時付款。若之前已跑過舊版 add-payment.sql，這次要重新跑更新版（付款方式值已改為 line_pay/pxpay_plus/jkopay/pay_at_store）。未跑本檔時下單會自動退回舊版（付款方式不存入，成功畫面會提示）。
4. `supabase/add-rewards.sql`（惜食/集點強化，**本次必跑，在 add-payment 之後**）：customer_points 新增 lifetime_points（累計點數，等級用）並回填、task_claims 任務領取紀錄表、redeem_coupon 改兌換階梯（50 換 NT$20／100 換 NT$45／200 換 NT$100）、verify_pickup 發點同步累計、claim_weekly_task 本週任務領獎 RPC。未跑本檔時前端不會壞：點數餘額與 50 點換券照常，等級以餘額估算、任務領取會提示尚未開通。
5. `supabase/add-qr-pickup.sql`（純 QR 取貨，在 add-rewards 之後）：orders/order_items 新增取餐快照欄位。分段取餐設計已被下一支取代，逐支跑時本支跑完務必再跑第 6 支。
6. `supabase/add-pickup-time.sql`（自選取餐時間，**本次必跑，在 add-qr-pickup 之後**）：orders 新增 `pickup_at` 與備註 `note`、下單 RPC 驗證取餐時間在 17:00–打烊前 1 小時且不晚於最早保存期限、示範三明治保存至 18:00／其他到打烊（已過 18:00 整批順延明日）。未跑本檔時前端仍可下單與顯示 QR，但選定的取餐時間不會存入後台，成功畫面會提醒。
7. `supabase/add-all-stores.sql`（全台門市，**本次必跑**）：stores 新增 city 縣市欄位，匯入全台 496 家門市（20 縣市，分店名/地址/逐店打烊時間，打烊以星期一營業時間為準、3 家無資料預設 21:00；名稱一律「L咖啡廳＋分店名」）。示範商品/訂單掛在台中科大門市、健行門市、文心一店 3 家真實分店；新門市預設無商品，消費者端顯示「今日尚無惜食商品」，店家後台可搜尋選店上架。
8. `supabase/remove-demo-stores.sql`（移除舊示範門市，**本次必跑，在 add-all-stores 之後**）：把舊版 3 家示範門市的商品、訂單、店家綁定與近 30 日趨勢遷移到台中科大門市、健行門市、文心一店 3 家真實分店後，刪除舊示範門市；不刪真實訂單與點數，可重複執行。
9. `supabase/fix-demo-orders.sql`（示範資料修正，**本次必跑，最後跑**）：把示範訂單（`L-DEMO-%`）取餐時間修正到 17:00–打烊前 1 小時且不晚於保存期限，並刪除後台殘留的「驗證測試可頌」測試商品；不動真實訂單，可重複執行。
10. `supabase/add-store-coordinates.sql`（附近門市，**本次必跑，最後跑**）：stores 新增 latitude/longitude 精確座標欄位，並寫入健行門市、文心一店 2 家示範門市查證座標。未跑本檔時前端不會壞，附近排序全部以行政區中心近似並標示「約」；跑完後有精確座標的門市顯示實際距離、其餘仍標示約略。
11. SQL 跑完後，把新版 **`src`、`supabase` 兩個資料夾**上傳 GitHub 覆蓋並 commit（public、package.json 沒改不必重傳；若之前真實照片還沒上傳過，public 也要一起上傳），兩個 Vercel 專案會自動重新部署。
12. 部署後驗證：附近門市（首頁門市選擇器與地圖頁點「附近門市」才跳定位權限、允許後依距離由近到遠並顯示距離、拒絕時提示並維持縣市/關鍵字搜尋）、門市搜尋（首頁/地圖/後台選縣市＋關鍵字、地圖顯示更多、無商品門市空狀態）、消費者底部導覽五頁、頂欄點數膠囊、惜食頁雙動機卡/趨勢/月曆/徽章、首頁任務卡、三明治＋麵包混車結帳選取餐時間（18:00 後時段停用）→單筆訂單 QR→店家掃 QR 確認摘要完成取貨→點數與累計增加、本週任務領取、兌換階梯換券→結帳選券折抵；店家後台編輯商品改價格/份數/保存時限（看可選取餐範圍預覽）→儲存→列表即時更新，儲存失敗時表單內會顯示原因。相機掃碼需 HTTPS 並允許相機權限；不支援 BarcodeDetector 的瀏覽器會自動改用 jsQR 解碼，仍掃不到可用後台「掃不到？手動輸入備案」。

已賣完、已過保存時限、保存期限早於 17:00 或取餐時間已過的商品，消費者端不顯示（首頁/搜尋/分類/地圖統計只算可購買）；店家後台總覽與商品管理會跳提示橫幅，商品列也有標籤提醒補貨/調整保存時限/下架。

若示範商品都不見了（已過保存時限或已賣完）：在 Supabase SQL Editor 跑 `supabase/fix-demo-expiry.sql`（可重複執行），會把示範商品保存時限刷新到下一個打烊時刻並補回示範份數；或到店家後台重新上架／調整保存時限。add-points.sql 與 seed.sql 也已內含保存時限刷新。

程式在 add-points.sql 未跑之前也不會壞（下單自動退回舊版、集點顯示 0 並提示尚未開通），但集點/折價券功能要跑完 SQL 才會生效。

## 重置示範資料
Demo 前想回到乾淨狀態：SQL Editor 執行 `supabase/reset-demo.sql` 後再執行 `supabase/seed.sql`（近 30 日趨勢與盲包庫存會以執行當天重新產生）。真實註冊消費者的訂單會保留。處理中示範訂單會以重新執行 seed 的當下時間建立。

## 未來展望（報告可寫）
- 店家帳號審核流程（申請表單 + 平台核准後開通），正式上線移除示範一鍵登入與示範帳號，或至少更改／停用預設密碼。
- 手機號碼登入（Supabase Phone Auth，需簡訊服務）取代 Email 登入；目前手機存於 profiles。
- 線上付款、Web Push 推播（目前為頁面開啟時的瀏覽器通知）、全門市精確座標（申請內政部 TGOS 門牌定位批次比對後寫入 stores.latitude/longitude，附近距離即可由約略改為精確）。

## 專案結構
```
src/
  main.tsx                 依 VITE_APP_ROLE 載入對應介面；未設定 Supabase 時顯示設定教學
  components/
    CustomerApp.tsx        消費者前台（底部導覽五頁：首頁/地圖/訂單/惜食/我的）
    MerchantApp.tsx        店家後台（五分頁）
    shared.tsx             永續成果卡、消費者登入/註冊
    qr.tsx                 本機產生取貨 QR Code（qrcode 套件，不用外部圖片服務）
  lib/
    supabase.ts            Supabase 連線與角色判斷
    useData.ts             共用資料層（Realtime 背景同步）
    logic.ts               自選取餐時間/倒數、惜食換算、手機驗證
    nearby.ts              附近門市距離排序（精確座標優先、行政區中心近似）
    districtCenters.json   20 縣市 360 個行政區中心點（約略距離用）
    types.ts               型別、分類、換算係數
supabase/
  schema.sql               資料表、RLS、RPC（下單/取消/確認取貨/統計）、Realtime
  seed.sql                 示範商品承接門市（3 家台中真實分店）、商品（含盲包）、近30日數據、歷史訂單
  add-blindbag.sql         已上線資料庫升級：盲包＋保存時限欄位＋近30日示範數據
  add-points.sql           已上線資料庫升級：集點/折價券＋成分/過敏原（在 add-blindbag 之後跑）
  add-payment.sql          已上線資料庫升級：付款方式（在 add-points 之後跑）
  add-rewards.sql          已上線資料庫升級：等級累計點數/本週任務/兌換階梯（在 add-payment 之後跑）
  add-qr-pickup.sql        已上線資料庫升級：純 QR 取貨（在 add-rewards 之後跑）
  add-pickup-time.sql      已上線資料庫升級：17:00 起自選取餐時間＋保存期限驗證（最後跑）
  add-all-stores.sql       已上線資料庫升級：全台 496 家門市匯入（在 add-pickup-time 之後跑）
  remove-demo-stores.sql   已上線資料庫升級：移除舊示範門市、遷移到真實分店（最後跑）
  fix-demo-orders.sql      示範訂單取餐時間修正＋清理驗證測試商品（可重複執行）
  add-store-coordinates.sql 附近門市座標欄位＋示範門市精確座標（最後跑，可重複執行）
  upgrade-all.sql          上面十支升級 SQL 依序合併版：已上線資料庫貼這一份一次跑完（可重複執行）
  fix-demo-expiry.sql      示範商品過期/賣完修復：刷新保存時限＋補份數（可重複執行）
  reset-demo.sql           重置示範訂單與趨勢數據（保留真實訂單）
```
