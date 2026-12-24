import { CATEGORIES, CATEGORY_FOOD_INFO, COEFFICIENTS, DEFAULT_COEF, DEFAULT_FOOD_INFO, CO2_PER_TREE_YEAR, DailyListing, Order, POINTS_LEVELS, Product, Store, TaskClaim } from './types';

/** 取得 Asia/Taipei 目前時間（時、分） */
export function taipeiNow(): { h: number; m: number; label: string } {
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return { h, m, label: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` };
}

export interface PickupInfo {
  windowLabel: string; // 16:00–20:00（可選範圍）或 18:00（客人選定時間）
  shortLabel: string; // 今日 16:00–18:00 可取餐／今日 18:00 取餐
  dateLabel: string; // 今日／明日／12/16
  state: 'before' | 'during' | 'after';
  countdownLabel: string;
  urgent: boolean;
  startAt: Date;
  endAt: Date;
}

/** 剩食時段：各店打烊前 5 小時到打烊前 1 小時，客人自選取餐時間（不分段、不拆單） */
export const PICKUP_START_BEFORE_CLOSING_MIN = 5 * 60;
export const PICKUP_END_BEFORE_CLOSING_MIN = 60;

function taipeiParts(d: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${String(Number(get('hour')) % 24).padStart(2, '0')}:${get('minute')}`,
  };
}
function pickupDateLabel(date: string): string {
  const today = taipeiDateStr();
  if (date === today) return '今日';
  const tomorrow = taipeiDateStr(new Date(Date.now() + 86400000));
  if (date === tomorrow) return '明日';
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}
function taipeiInstant(date: string, time: string): Date {
  const t = time.length === 5 ? `${time}:00` : time;
  return new Date(`${date}T${t}+08:00`);
}
function closingMinus(date: string, closingTime: string, minutes: number): Date {
  return new Date(taipeiInstant(date, closingTime).getTime() - minutes * 60000);
}
function closingMinusHour(date: string, closingTime: string): Date {
  return closingMinus(date, closingTime, PICKUP_END_BEFORE_CLOSING_MIN);
}
/** 某日某店剩食時段開始：打烊前 5 小時（21:00 打烊=16:00、17:30 打烊=12:30） */
export function pickupWindowStart(date: string, closingTime: string): Date {
  return closingMinus(date, closingTime, PICKUP_START_BEFORE_CLOSING_MIN);
}
/** 某日某店剩食時段結束：打烊前 1 小時（21:00 打烊=20:00、17:30 打烊=16:30） */
export function pickupWindowEnd(date: string, closingTime: string): Date {
  return closingMinusHour(date, closingTime);
}
/** Asia/Taipei 時分標籤（HH:mm），供後台依各店打烊時間顯示 */
export function taipeiTimeLabel(d: Date): string {
  return taipeiParts(d).time;
}
/** 商品上架時間標籤（以 created_at 為準，重新上架會建立新商品列）：今日只顯示時分，跨日顯示日期 */
export function listedAtLabel(product: Pick<Product, 'created_at'>): string {
  const at = new Date(product.created_at);
  if (Number.isNaN(at.getTime())) return '';
  const parts = taipeiParts(at);
  const today = taipeiDateStr();
  const yesterday = taipeiDateStr(new Date(Date.now() - 86400000));
  if (parts.date === today) return `今日 ${parts.time} 上架`;
  if (parts.date === yesterday) return `昨日 ${parts.time} 上架`;
  return `${Number(parts.date.slice(5, 7))}/${Number(parts.date.slice(8, 10))} ${parts.time} 上架`;
}
function floorHalfHour(d: Date): Date {
  return new Date(Math.floor(d.getTime() / (30 * 60000)) * 30 * 60000);
}
function ceilHalfHour(d: Date): Date {
  return new Date(Math.ceil(d.getTime() / (30 * 60000)) * 30 * 60000);
}
function durationLabel(minutes: number): string {
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60); const m = minutes % 60;
  if (d > 0) return `${d}天${h ? `${h}小時` : ''}`;
  return h > 0 ? `${h}小時${m ? `${m}分鐘` : ''}` : `${m}分鐘`;
}

/** 可選取餐範圍（打烊前 5 小時–打烊前 1 小時，且不晚於保存期限） */
function makeRangeInfo(startAt: Date, endAt: Date): PickupInfo {
  const start = taipeiParts(startAt);
  const end = taipeiParts(endAt);
  const dateLabel = pickupDateLabel(start.date);
  const windowLabel = start.time === end.time ? start.time : `${start.time}–${end.time}`;
  const shortLabel = `${dateLabel} ${windowLabel} 可取餐`;
  const now = Date.now();
  if (now < startAt.getTime()) {
    return { windowLabel, shortLabel, dateLabel, state: 'before', urgent: false, startAt, endAt,
      countdownLabel: `還有 ${durationLabel(Math.ceil((startAt.getTime() - now) / 60000))}開始` };
  }
  if (now <= endAt.getTime()) {
    const diff = Math.ceil((endAt.getTime() - now) / 60000);
    return { windowLabel, shortLabel, dateLabel, state: 'during', urgent: diff <= 30, startAt, endAt,
      countdownLabel: `剩 ${durationLabel(diff)}下架` };
  }
  return { windowLabel, shortLabel, dateLabel, state: 'after', urgent: false, startAt, endAt,
    countdownLabel: '取餐時間已過' };
}

/** 客人選定的取餐時間 */
function makeChosenInfo(at: Date): PickupInfo {
  const parts = taipeiParts(at);
  const dateLabel = pickupDateLabel(parts.date);
  const shortLabel = `${dateLabel} ${parts.time} 取餐`;
  const now = Date.now();
  const diffMin = Math.ceil((at.getTime() - now) / 60000);
  if (now < at.getTime()) {
    return { windowLabel: parts.time, shortLabel, dateLabel, state: 'before',
      urgent: diffMin <= 30, startAt: at, endAt: at,
      countdownLabel: `還有 ${durationLabel(diffMin)}` };
  }
  if (now < at.getTime() + 30 * 60000) {
    return { windowLabel: parts.time, shortLabel, dateLabel, state: 'during',
      urgent: true, startAt: at, endAt: at, countdownLabel: `訂單保留中・剩 ${durationLabel(Math.ceil((at.getTime() + 30 * 60000 - now) / 60000))}` };
  }
  return { windowLabel: parts.time, shortLabel, dateLabel, state: 'after',
    urgent: false, startAt: at, endAt: at, countdownLabel: '取餐時間已過' };
}

export interface ProductPickupRange {
  info: PickupInfo | null;
  available: boolean; // 今日剩食時段內還有可選時段（且在保存期限內）；店家可先準備上架
  visibleNow: boolean; // 現在已進入該店剩食時段，消費者現在看得到、買得到
  reason: 'ok' | 'before-window' | 'expired' | 'too-early' | 'no-slot' | 'not-today' | 'drink';
  label: string; // 今日 16:00–18:00 可取餐／保存期限太早・剩食時段賣不了
  expiresAt: Date;
  startAt: Date;
  lastSlotAt: Date;
}

/**
 * 單一商品可選取餐範圍：惜食只賣當天，保存期限必須是今日；
 * 打烊前 5 小時起，最晚選到「打烊前 1 小時」與「保存期限」較早者。
 * 時段結束還沒賣掉：available=false，前端直接下架不顯示，後台告知店家處理去向。
 * 保存期限是明日（或更晚）的商品不開放預約，消費者端不顯示。
 */
export function productPickupRange(product: Product, store?: Store | null): ProductPickupRange {
  // 門市資料缺失時 fail-closed，不用預設打烊時間把商品誤顯示為可買。
  const closing = store?.closing_time ?? '22:00';
  const expiresAt = expiryInfo(product, store).expiresAt;
  const date = taipeiDateStr();
  const startAt = pickupWindowStart(date, closing);
  const lastSlotAt = new Date(Math.min(
    closingMinusHour(date, closing).getTime(), floorHalfHour(expiresAt).getTime()));
  const base = { expiresAt, startAt, lastSlotAt, visibleNow: false };
  if (!store || !(CATEGORIES as readonly string[]).includes(product.category) || product.disposal_status) {
    return { ...base, info: null, available: false, reason: 'drink', label: !store ? '門市資料載入中' : '非惜食品項・不列入剩食' };
  }
  if (expiresAt.getTime() <= Date.now()) {
    return { ...base, info: null, available: false, reason: 'expired', label: '已過保存時限' };
  }
  if (taipeiDateStr(expiresAt) !== date) {
    return { ...base, info: null, available: false, reason: 'not-today',
      label: '非今日惜食・消費者看不到' };
  }
  if (lastSlotAt.getTime() < startAt.getTime()) {
    return { ...base, info: null, available: false, reason: 'too-early',
      label: '保存期限太早・剩食時段賣不了' };
  }
  const info = makeRangeInfo(startAt, lastSlotAt);
  const firstAvailable = new Date(Math.max(startAt.getTime(), ceilHalfHour(new Date()).getTime()));
  if (firstAvailable.getTime() > lastSlotAt.getTime()) {
    return { ...base, info, available: false, reason: 'no-slot', label: '剩食時段已結束・前端已下架，待店家處理' };
  }
  if (Date.now() < startAt.getTime()) {
    return { ...base, info, available: true, reason: 'before-window',
      label: `剩食時段未開始・今日 ${taipeiParts(startAt).time} 才顯示` };
  }
  return { ...base, info, available: true, visibleNow: true, reason: 'ok', label: info.shortLabel };
}

/** 門市今日剩食時段（地圖頁顯示用）：打烊前 5 小時–打烊前 1 小時 */
export function storePickupInfo(closingTime: string): PickupInfo {
  const today = taipeiDateStr();
  return makeRangeInfo(
    pickupWindowStart(today, closingTime), closingMinusHour(today, closingTime));
}
export const pickupInfo = storePickupInfo;

export interface PickupOption {
  at: Date; iso: string; label: string; disabled: boolean; reason: string;
}
export interface CheckoutPickup {
  dateLabel: string;
  earliestProductName: string;
  earliestExpiry: Date;
  options: PickupOption[];
  availableOptions: PickupOption[];
  note: string;
}

/**
 * 結帳取餐時間選項：只開放今日取餐，不預約明日。
 * 今日打烊前 5 小時到打烊前 1 小時每 30 分鐘一個時段；
 * 超過最早保存期限、已過的時間，或非今日保存期限的商品都停用。
 */
export function checkoutPickupOptions(
  items: { product: Product }[], store?: Store | null,
): CheckoutPickup | null {
  if (items.length === 0 || !store) return null;
  const closing = store.closing_time;
  const withExpiry = items.map(({ product }) => ({
    product, expiresAt: expiryInfo(product, store).expiresAt,
  })).sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime());
  const earliest = withExpiry[0];
  const date = taipeiDateStr();
  const notToday = withExpiry.some((x) => taipeiDateStr(x.expiresAt) !== date);
  const dateLabel = pickupDateLabel(date);
  const startAt = pickupWindowStart(date, closing);
  const lastAt = closingMinusHour(date, closing);
  const options: PickupOption[] = [];
  for (let t = startAt.getTime(); t <= lastAt.getTime(); t += 30 * 60000) {
    const at = new Date(t);
    const label = taipeiParts(at).time;
    const past = t < Date.now();
    const afterExpiry = t > earliest.expiresAt.getTime();
    options.push({
      at, iso: at.toISOString(), label,
      disabled: notToday || past || afterExpiry,
      reason: notToday ? '非今日惜食' : afterExpiry ? '超過保存期限' : past ? '時間已過' : '',
    });
  }
  const availableOptions = options.filter((o) => !o.disabled);
  const lastValid = [...options].reverse().find((o) => o.at.getTime() <= earliest.expiresAt.getTime());
  let note = '';
  if (availableOptions.length === 0) {
    note = notToday
      ? '購物車有非今日惜食商品，惜食只賣當天、不能預約明日，請先移除。'
      : earliest.expiresAt.getTime() < startAt.getTime()
        ? `「${earliest.product.name}」保存期限早於剩食時段開始，無法取餐，請移除這項商品。`
        : '剩食時段已結束，商品已下架、不能預約明日，請移除商品。';
  } else if (lastValid && lastValid.at.getTime() < lastAt.getTime()) {
    note = `請選 ${lastValid.label} 前取餐。`;
  }
  return {
    dateLabel, earliestProductName: earliest.product.name,
    earliestExpiry: earliest.expiresAt, options, availableOptions, note,
  };
}

/**
 * 訂單取餐時間：優先用客人選定的 pickup_at；
 * 舊訂單退回 pickup_start_at（新版與 pickup_at 相同），再退回保存期限推算範圍。
 */
export function orderPickupInfo(order: Order, store?: Store | null, products: Product[] = []): PickupInfo {
  const closing = store?.closing_time ?? '22:00';
  if (order.pickup_at) return makeChosenInfo(new Date(order.pickup_at));
  if (order.pickup_start_at && order.pickup_end_at
    && order.pickup_start_at === order.pickup_end_at) {
    return makeChosenInfo(new Date(order.pickup_start_at));
  }
  if (order.pickup_start_at && order.pickup_end_at) {
    // 上一版分段取餐窗的舊訂單：照舊顯示時段
    const startAt = new Date(order.pickup_start_at);
    const endAt = new Date(order.pickup_end_at);
    const info = makeRangeInfo(startAt, endAt);
    return { ...info, shortLabel: `${info.dateLabel} ${info.windowLabel} 取餐` };
  }
  const itemEnds = (order.order_items ?? [])
    .map((it) => it.expires_at_snapshot)
    .filter((x): x is string => Boolean(x))
    .map((x) => new Date(x).getTime());
  const productEnds = (order.order_items ?? [])
    .map((it) => products.find((p) => p.id === it.product_id))
    .filter((p): p is Product => Boolean(p))
    .map((p) => expiryInfo(p, store).expiresAt.getTime());
  const ends = itemEnds.length > 0 ? itemEnds : productEnds;
  if (ends.length > 0) {
    const earliest = new Date(Math.min(...ends));
    const date = taipeiDateStr(earliest);
    const lastSlot = new Date(Math.min(
      closingMinusHour(date, closing).getTime(), floorHalfHour(earliest).getTime()));
    return makeRangeInfo(pickupWindowStart(date, closing), lastSlot);
  }
  const orderDate = taipeiDateStr(new Date(order.created_at));
  return makeRangeInfo(
    pickupWindowStart(orderDate, closing), closingMinusHour(orderDate, closing));
}

/** 距離選定取餐時間還有幾分鐘（負數 = 已到） */
export function minutesUntilPickupWindow(info: PickupInfo): number {
  return Math.floor((info.startAt.getTime() - Date.now()) / 60000);
}

/** 消費者買不到且需要店家處理的原因（後台提示用）；時段未開始只是待顯示，不列待處理 */
export function productUnavailableReason(product: Product, store?: Store | null): string | null {
  if (!(CATEGORIES as readonly string[]).includes(product.category)) return '非惜食品項・不列入剩食';
  if (product.stock <= 0) return '已賣完';
  const range = productPickupRange(product, store);
  if (range.reason === 'expired') return '已過保存時限';
  if (range.reason === 'too-early') return '保存期限太早・剩食時段賣不了';
  if (range.reason === 'not-today') return '非今日惜食';
  if (range.reason === 'no-slot') return '剩食時段已結束・已自動下架，待處理報廢';
  return null;
}

/** 當日時段結束/過期且未報廢：自動下架待處理，隔天不自動上架。 */
export function isEndedUnsold(product: Product, store?: Store | null): boolean {
  if (product.stock <= 0 || product.disposal_status) return false;
  const reason = productPickupRange(product, store).reason;
  return reason === 'expired' || reason === 'no-slot' || reason === 'not-today' || reason === 'drink';
}

export interface Impact { portions: number; moneySaved: number; foodKg: number; co2Kg: number; trees: number }

/** 由訂單明細 × 分類估算值換算惜食成果（估算值） */
export function impactFromOrders(orders: Order[]): Impact {
  let portions = 0, foodKg = 0, co2Kg = 0;
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    for (const it of o.order_items ?? []) {
      const c = COEFFICIENTS[it.category_snapshot] ?? DEFAULT_COEF;
      portions += it.qty;
      foodKg += c.foodKg * it.qty;
      co2Kg += c.co2Kg * it.qty;
    }
  }
  return { portions, moneySaved: 0, foodKg, co2Kg, trees: co2Kg / CO2_PER_TREE_YEAR };
}

export function validateTaiwanMobile(phone: string): boolean {
  return /^09\d{8}$/.test(phone.replace(/[\s-]/g, ''));
}

/**
 * 門市中文顯示名。
 * 全台門市清單來自公開清單彙整，其中少數分店在來源裡只有英文拼音名
 * （如 Banqiao Chongqing Store、Dapinglin Shop），直接顯示會變英文。
 * 這裡依地址對回中文分店名；資料庫舊名稱不改也能正確顯示，
 * supabase/fix-store-names-zh.sql（upgrade-all 第 24 段）會把資料庫一併改中文。
 */
const STORE_NAME_ZH: Record<string, string> = {
  'Banqiao Chongqing Store': '板橋重慶門市',
  'Dapinglin Shop': '大坪林門市',
  'Jingping Dayong Shop': '景平大勇門市',
  'Nanshijiao Shop': '南勢角門市',
  "Yong'an Market": '永安市場門市',
  'Minquan Chenggong': '民權成功門市',
  'Neihu Sanmin': '內湖三民門市',
  '台積電12P6門市': '台積電十二廠六期門市',
  '台積電12P8門市': '台積電十二廠八期門市',
  '中壢SOGO門市': '中壢太平洋門市',
  '環球A19門市': '環球青埔門市',
  '環球A8門市': '環球林口門市',
  'TICC外貿協會門市': '外貿協會門市',
  'Y17門市': '青少年育樂中心門市',
  '內湖CityLink門市': '內湖購物中心門市',
  '南港CITYLINK門市': '南港購物中心門市',
  '景美SOHO門市': '景美門市',
};

/** 少數地址在來源清單是英文倒裝寫法，顯示時改回中文地址順序 */
const STORE_ADDRESS_ZH: Record<string, string> = {
  '1f, No. 168號信一路德義里中正區基隆市': '基隆市中正區德義里信一路168號1樓',
  '1樓, No. 1號高鐵站前東路一段青埔里中壢區桃園市': '桃園市中壢區青埔里高鐵站前東路一段1號1樓',
  '3樓, No. 11號松山路永吉里信義區臺北市': '臺北市信義區永吉里松山路11號3樓',
  '210號, No. 210號青年一路正氣里新興區高雄市': '高雄市新興區正氣里青年一路210號',
  '雲林縣斗六市龍潭里大學路三段123號雲泰表演廳 EZ Plus': '雲林縣斗六市龍潭里大學路三段123號雲泰表演廳',
};

export const storeAddressZh = (address?: string | null) =>
  STORE_ADDRESS_ZH[(address ?? '').trim()] ?? (address ?? '');

/** 門市短名：畫面只顯示分店名（如「台中科大門市」），品牌名由標題/頂欄呈現，不每列重複；英文拼音名改中文 */
export const storeShortName = (name?: string | null) => {
  const short = (name ?? '').replace(/^L咖啡廳\s*/, '').trim();
  return STORE_NAME_ZH[short] ?? short;
};

/** 門市完整顯示名（保留 L咖啡廳 前綴，英文拼音名改中文） */
export const storeDisplayName = (name?: string | null) => {
  const short = storeShortName(name);
  return short ? `L咖啡廳 ${short}` : '';
};

/** 資料載入時就把門市名/地址正規化成中文，選門市、地圖、後台、報表全部一致 */
export const normalizeStoreZh = <T extends { name: string; address?: string | null }>(store: T): T => ({
  ...store,
  name: storeDisplayName(store.name) || store.name,
  address: storeAddressZh(store.address),
});

export const nt = (n: number) => `NT$ ${n.toLocaleString('zh-TW')}`;
export const oneDecimal = (n: number) => n.toFixed(1);

/** 等待時間顯示：分鐘→小時→天，避免出現上千分鐘 */
export function formatWait(createdAt: string): string {
  const min = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000));
  if (min < 1) return '剛剛';
  if (min < 60) return `${min} 分鐘`;
  if (min < 60 * 24) {
    const h = Math.floor(min / 60); const m = min % 60;
    return m ? `${h} 小時 ${m} 分` : `${h} 小時`;
  }
  const d = Math.floor(min / (60 * 24)); const h = Math.floor((min % (60 * 24)) / 60);
  return h ? `${d} 天 ${h} 小時` : `${d} 天`;
}

/** 台北日期字串 YYYY-MM-DD */
export function taipeiDateStr(d: Date = new Date()): string {
  // 台灣固定 UTC+8；用時間位移取代 Intl 格式化，報表逐筆訂單計算日期時不卡。
  return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}
export function orderTaipeiDate(o: Order): string {
  return taipeiDateStr(new Date(o.created_at));
}
/** 本月（台北）訂單 */
export function monthOrders(orders: Order[]): Order[] {
  const ym = taipeiDateStr().slice(0, 7);
  return orders.filter((o) => orderTaipeiDate(o).slice(0, 7) === ym);
}

export interface CategoryShare { name: string; qty: number; pct: number; foodKg: number; co2Kg: number }
/** 各分類份數（份數/浪費/碳排），每個分類都列出 */
export function categoryBreakdown(orders: Order[], categories: readonly string[]): CategoryShare[] {
  const map = new Map<string, { qty: number; foodKg: number; co2Kg: number }>();
  for (const c of categories) map.set(c, { qty: 0, foodKg: 0, co2Kg: 0 });
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    for (const it of o.order_items ?? []) {
      const cur = map.get(it.category_snapshot) ?? { qty: 0, foodKg: 0, co2Kg: 0 };
      const coef = COEFFICIENTS[it.category_snapshot] ?? DEFAULT_COEF;
      cur.qty += it.qty;
      cur.foodKg += coef.foodKg * it.qty;
      cur.co2Kg += coef.co2Kg * it.qty;
      map.set(it.category_snapshot, cur);
    }
  }
  const total = [...map.values()].reduce((s, v) => s + v.qty, 0) || 1;
  return [...map.entries()]
    .map(([name, v]) => ({ name, ...v, pct: Math.round((v.qty / total) * 100) }))
    .sort((a, b) => b.qty - a.qty);
}

export interface DayPortions { date: string; label: string; portions: number }
/** 近 7 天每日拯救份數（由訂單計算，含今天） */
export function last7DayPortions(orders: Order[]): DayPortions[] {
  const days: DayPortions[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const date = taipeiDateStr(d);
    days.push({ date, label: date.slice(5).replace('-', '/'), portions: 0 });
  }
  const byDate = new Map(days.map((d) => [d.date, d]));
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    const day = byDate.get(taipeiDateStr(new Date(o.completed_at ?? o.created_at)));
    if (day) day.portions += (o.order_items ?? []).reduce((s, it) => s + it.qty, 0);
  }
  return days;
}

export interface LevelInfo { level: number; title: string; nextAt: number | null; progressPct: number; toNext: number }
/** 惜食等級：依累計拯救份數 */
export function levelFromPortions(portions: number): LevelInfo {
  const tiers = [
    { at: 0, title: '惜食新手' },
    { at: 5, title: '惜食新星' },
    { at: 20, title: '惜食達人' },
    { at: 50, title: '惜食大師' },
  ];
  let idx = 0;
  tiers.forEach((t, i) => { if (portions >= t.at) idx = i; });
  const cur = tiers[idx];
  const next = tiers[idx + 1] ?? null;
  const progressPct = next
    ? Math.min(100, Math.round(((portions - cur.at) / (next.at - cur.at)) * 100))
    : 100;
  return {
    level: idx + 1, title: cur.title,
    nextAt: next?.at ?? null, progressPct,
    toNext: next ? Math.max(0, next.at - portions) : 0,
  };
}

/** 今日日期標籤（Asia/Taipei，每日自動更新）：12月13日 星期六 */
export function taipeiDateLabel(d: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', weekday: 'long',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('month')}月${get('day')}日 ${get('weekday')}`;
}

/** 台北某日打烊時刻（台灣固定 UTC+8） */
export function taipeiClosingInstant(closingTime: string, dayOffset = 0): Date {
  const date = taipeiDateStr(new Date(Date.now() + dayOffset * 86400000));
  const time = closingTime.length === 5 ? `${closingTime}:00` : closingTime;
  return new Date(`${date}T${time}+08:00`);
}

export type ShelfLifeChoice = 'today14' | 'today16' | 'today18' | 'today20' | 'windowEndMinus2' | 'windowEndMinus1' | 'windowEnd' | 'closing' | '2h' | '4h' | 'tomorrow';
/** 店家選保存時限 → 存入 expires_at 的時刻；選項依各店打烊時間推算，不用固定鐘點。 */
export function expiryFromChoice(choice: ShelfLifeChoice, closingTime: string): string {
  if (choice === 'windowEnd') return pickupWindowEnd(taipeiDateStr(), closingTime).toISOString();
  if (choice === 'windowEndMinus1') return new Date(pickupWindowEnd(taipeiDateStr(), closingTime).getTime() - 3600000).toISOString();
  if (choice === 'windowEndMinus2') return new Date(pickupWindowEnd(taipeiDateStr(), closingTime).getTime() - 2 * 3600000).toISOString();
  if (choice === '2h') return new Date(Date.now() + 2 * 3600000).toISOString();
  if (choice === '4h') return new Date(Date.now() + 4 * 3600000).toISOString();
  if (choice === 'tomorrow') return taipeiClosingInstant(closingTime, 0).toISOString(); // 舊偏好相容：惜食只賣當天，不再順延明日
  if (choice.startsWith('today')) {
    const hour = choice.slice(5).padStart(2, '0');
    return new Date(`${taipeiDateStr()}T${hour}:00:00+08:00`).toISOString();
  }
  return taipeiClosingInstant(closingTime, 0).toISOString();
}

export interface ExpiryInfo {
  label: string; // 剩 3小時43分下架／已下架／已過保存時限
  state: 'ok' | 'soon' | 'expired'; // soon = 距下架不到 1 小時
  minutesLeft: number;
  expiresAt: Date;
}
/** 下架倒數；沒有 expires_at 的舊商品以「上架當日」打烊為準，隔天不會自動變今日再上架。 */
export function expiryInfo(product: Product, store?: Store | null): ExpiryInfo {
  const createdDate = product.created_at ? taipeiDateStr(new Date(product.created_at)) : taipeiDateStr();
  const closing = store?.closing_time ?? '22:00';
  const expiresAt = product.expires_at
    ? new Date(product.expires_at)
    : new Date(`${createdDate}T${closing.length === 5 ? `${closing}:00` : closing}+08:00`);
  const now = Date.now();
  const minutesLeft = Math.floor((expiresAt.getTime() - now) / 60000);
  if (expiresAt.getTime() <= now) {
    return { label: '已過保存時限', state: 'expired', minutesLeft, expiresAt };
  }
  // 實際下架取「保存期限」與「剩食時段結束（打烊前 1 小時）」較早者；
  // 保存期限非今日的商品不開放販售，膠囊仍只顯示距離保存期限的剩餘時間。
  const expiryDate = taipeiDateStr(expiresAt);
  const delistAt = expiryDate === taipeiDateStr()
    ? new Date(Math.min(floorHalfHour(expiresAt).getTime(), closingMinusHour(expiryDate, closing).getTime()))
    : expiresAt;
  if (delistAt.getTime() <= now) {
    return { label: '已下架', state: 'expired', minutesLeft, expiresAt };
  }
  const minutesToDelist = Math.ceil((delistAt.getTime() - now) / 60000);
  return {
    label: `剩 ${durationLabel(minutesToDelist)}下架`,
    state: minutesToDelist <= 60 ? 'soon' : 'ok',
    minutesLeft,
    expiresAt,
  };
}

export interface TrendDay { date: string; label: string; listed: number; sold: number }
/** 近 N 天上架/賣出趨勢（含今天，缺資料補 0） */
export function dailyTrend(daily: DailyListing[], days: number, storeId?: string): TrendDay[] {
  const map = new Map<string, { listed: number; sold: number }>();
  for (const d of daily) {
    if (storeId && storeId !== 'all' && d.store_id !== storeId) continue;
    const cur = map.get(d.listing_date) ?? { listed: 0, sold: 0 };
    cur.listed += d.listed_count;
    cur.sold += d.sold_count;
    map.set(d.listing_date, cur);
  }
  const out: TrendDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = taipeiDateStr(new Date(Date.now() - i * 86400000));
    const v = map.get(date) ?? { listed: 0, sold: 0 };
    out.push({ date, label: date.slice(5).replace('-', '/'), ...v });
  }
  return out;
}

/**
 * 近 30 日趨勢改以「週」彙總（第 1～4 週＋近 2 天，共 5 組），
 * 手機上 30 根每日長條太擠會跑版；週彙總一眼看懂、版面不溢出。
 */
export function weeklyTrendFromRows(rows: TrendDay[]): TrendDay[] {
  const sizes = [7, 7, 7, 7, 2];
  const fmt = (date: string) => date.slice(5).replace('-', '/');
  const out: TrendDay[] = [];
  let start = 0;
  sizes.forEach((size, i) => {
    const slice = rows.slice(start, start + size);
    out.push({
      date: slice[0]?.date ?? `week-${i + 1}`,
      label: slice.length ? `${fmt(slice[0].date)}–${fmt(slice[slice.length - 1].date)}` : '',
      listed: slice.reduce((s, d) => s + d.listed, 0),
      sold: slice.reduce((s, d) => s + d.sold, 0),
    });
    start += size;
  });
  return out;
}

export function weeklyTrend30(daily: DailyListing[], storeId?: string): TrendDay[] {
  return weeklyTrendFromRows(dailyTrend(daily, 30, storeId));
}

/** 救回率（賣出 ÷ 上架） */
export function sellThrough(daily: DailyListing[], days: number, storeId?: string) {
  const rows = dailyTrend(daily, days, storeId);
  const listed = rows.reduce((s, d) => s + d.listed, 0);
  const sold = rows.reduce((s, d) => s + d.sold, 0);
  return {
    listed, sold, left: Math.max(0, listed - sold),
    rate: listed ? Math.round((sold / listed) * 100) : 0,
  };
}

/** 今日某店剩食時段開始時刻（打烊前 5 小時） */
export function pickupStartInstant(closingTime = '22:00'): Date {
  return pickupWindowStart(taipeiDateStr(), closingTime);
}
/** 距離今日剩食時段開始還有幾分鐘（負數 = 已開始） */
export function minutesUntilPickup(closingTime = '22:00'): number {
  return Math.floor((pickupStartInstant(closingTime).getTime() - Date.now()) / 60000);
}

export interface FoodInfo { ingredients: string; allergens: string; calories: number | null; isDefault: boolean }
/** 商品成分/過敏原/熱量：店家有填用填的，沒填依分類給預設提示 */
export function foodInfo(product: Product): FoodInfo {
  const d = CATEGORY_FOOD_INFO[product.category] ?? DEFAULT_FOOD_INFO;
  const has = Boolean(product.ingredients?.trim() || product.allergens?.trim());
  return {
    ingredients: product.ingredients?.trim() || d.ingredients,
    allergens: product.allergens?.trim() || d.allergens,
    calories: product.calories ?? d.calories,
    isDefault: !has,
  };
}

/* ---------- 個人惜食 / 集點強化 ---------- */
export const completedOrders = (orders: Order[]) => orders.filter((o) => o.status === 'completed');
export const orderPortions = (o: Order) => (o.order_items ?? []).reduce((s, it) => s + it.qty, 0);
/** 完成日期（台北）：以 completed_at 為準，舊資料退回 created_at */
export const completedTaipeiDate = (o: Order) => taipeiDateStr(new Date(o.completed_at ?? o.created_at));

function addDaysStr(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00+08:00`);
  d.setDate(d.getDate() + days);
  return taipeiDateStr(d);
}
/** 本週週一（台北）日期字串，週任務週期 key */
export function taipeiWeekKey(d: Date = new Date()): string {
  const today = taipeiDateStr(d);
  const dow = new Date(`${today}T12:00:00+08:00`).getDay(); // 0=日
  return addDaysStr(today, -((dow + 6) % 7));
}

/** 連續天數：目前連續（到今天或昨天為止）與歷史最長 */
export function streakInfo(orders: Order[]): { current: number; longest: number } {
  const days = [...new Set(completedOrders(orders).map(completedTaipeiDate))].sort();
  if (days.length === 0) return { current: 0, longest: 0 };
  let longest = 1, run = 1;
  for (let i = 1; i < days.length; i++) {
    run = addDaysStr(days[i - 1], 1) === days[i] ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  const today = taipeiDateStr();
  const last = days[days.length - 1];
  let current = 0;
  if (last === today || last === addDaysStr(today, -1)) {
    current = 1;
    for (let i = days.length - 1; i > 0; i--) {
      if (addDaysStr(days[i - 1], 1) === days[i]) current += 1; else break;
    }
  }
  return { current, longest };
}

export interface HeatCell { date: string; day: number; portions: number; future: boolean; blank?: boolean }
/** 本月月曆熱力圖（週一開頭）；portions 依完成日期 */
export function monthHeatmap(orders: Order[]): { cells: HeatCell[]; monthPortions: number; label: string } {
  const today = taipeiDateStr();
  const [y, m] = today.split('-').map(Number);
  const first = `${y}-${String(m).padStart(2, '0')}-01`;
  const daysInMonth = new Date(y, m, 0).getDate();
  const byDate = new Map<string, number>();
  for (const o of completedOrders(orders)) {
    const d = completedTaipeiDate(o);
    if (d.startsWith(today.slice(0, 7))) byDate.set(d, (byDate.get(d) ?? 0) + orderPortions(o));
  }
  const lead = (new Date(`${first}T12:00:00+08:00`).getDay() + 6) % 7;
  const cells: HeatCell[] = Array.from({ length: lead }, (_, i) =>
    ({ date: `blank-${i}`, day: 0, portions: 0, future: false, blank: true }));
  let monthPortions = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const portions = byDate.get(date) ?? 0;
    monthPortions += portions;
    cells.push({ date, day: d, portions, future: date > today });
  }
  return { cells, monthPortions, label: `${m} 月` };
}

export interface Achievement { id: string; name: string; condition: string; unlocked: boolean; icon: string }
/** 成就徽章：份數階梯＋連續天數共 8 個 */
export function achievements(portions: number, longestStreak: number): Achievement[] {
  const tiers = [1, 5, 10, 25, 50, 100];
  const names = ['第一口', '小小守護', '惜食好手', '食物救援隊', '惜食達人', '百份英雄'];
  const icons = ['croissant', 'sprout', 'bread', 'basket', 'medal', 'crown'];
  return [
    ...tiers.map((t, i) => ({
      id: `portions-${t}`, name: names[i], condition: `累計 ${t} 份`,
      unlocked: portions >= t, icon: icons[i],
    })),
    { id: 'streak-3', name: '三日不間斷', condition: '連續 3 天', unlocked: longestStreak >= 3, icon: 'flame' },
    { id: 'streak-7', name: '一週習慣', condition: '連續 7 天', unlocked: longestStreak >= 7, icon: 'rainbow' },
  ];
}

export interface PointsLevelInfo {
  index: number; name: string; icon: string; nextAt: number | null;
  toNext: number; progressPct: number;
}
/** 等級依累計獲得點數（lifetime），換券不扣等級 */
export function pointsLevel(lifetime: number): PointsLevelInfo {
  let idx = 0;
  POINTS_LEVELS.forEach((l, i) => { if (lifetime >= l.at) idx = i; });
  const cur = POINTS_LEVELS[idx];
  const next = POINTS_LEVELS[idx + 1] ?? null;
  return {
    index: idx, name: cur.name, icon: cur.icon,
    nextAt: next?.at ?? null,
    toNext: next ? Math.max(0, next.at - lifetime) : 0,
    progressPct: next ? Math.min(100, Math.round(((lifetime - cur.at) / (next.at - cur.at)) * 100)) : 100,
  };
}

export interface WeeklyTask {
  key: string; name: string; desc: string; target: number; progress: number;
  reward: number; claimed: boolean; done: boolean; icon: string;
}
/** 本週任務（台北週一重置）：進度依本週已完成訂單，領取狀態依 task_claims */
export function weeklyTasks(orders: Order[], claims: TaskClaim[]): WeeklyTask[] {
  const week = taipeiWeekKey();
  const weekEnd = addDaysStr(week, 7);
  const done = completedOrders(orders).filter((o) => {
    const d = completedTaipeiDate(o);
    return d >= week && d < weekEnd;
  });
  const portions = done.reduce((s, o) => s + orderPortions(o), 0);
  const stores = new Set(done.map((o) => o.store_id)).size;
  // 本週內最長連續天數（與後端 claim_weekly_task 一致）
  const days = [...new Set(done.map(completedTaipeiDate))].sort();
  let streak = days.length ? 1 : 0, run = 1;
  for (let i = 1; i < days.length; i++) {
    run = addDaysStr(days[i - 1], 1) === days[i] ? run + 1 : 1;
    streak = Math.max(streak, run);
  }
  const claimedKeys = new Set(claims.filter((c) => c.week_key === week).map((c) => c.task_key));
  const defs = [
    { key: 'first_order', name: '本週第一單', desc: '完成 1 筆訂單', target: 1, progress: Math.min(1, done.length), reward: 30, icon: 'receipt' },
    { key: 'portions_10', name: '拯救十份', desc: '本週累計 10 份', target: 10, progress: Math.min(10, portions), reward: 50, icon: 'basket' },
    { key: 'streak_3', name: '連續三天', desc: '連續 3 天完成取貨', target: 3, progress: Math.min(3, streak), reward: 80, icon: 'flame' },
    { key: 'stores_2', name: '探索門市', desc: '在 2 家門市完成取貨', target: 2, progress: Math.min(2, stores), reward: 40, icon: 'pin' },
  ];
  return defs.map((d) => ({ ...d, claimed: claimedKeys.has(d.key), done: d.progress >= d.target }));
}
