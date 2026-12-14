import { CATEGORY_FOOD_INFO, COEFFICIENTS, DEFAULT_COEF, DEFAULT_FOOD_INFO, CO2_PER_TREE_YEAR, DailyListing, Order, Product, Store } from './types';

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
  windowLabel: string; // 21:00–22:00
  shortLabel: string; // 21:30–22:30 取餐
  state: 'before' | 'during' | 'after';
  countdownLabel: string; // 短標籤：25分後開始／取餐中 · 剩55分／今日已結束
  urgent: boolean; // 取餐中且剩不到 15 分鐘
}

/** 取餐時段 = 打烊前 1 小時 */
export function pickupInfo(closingTime: string): PickupInfo {
  const [ch, cm] = closingTime.split(':').map(Number);
  const closeMin = ch * 60 + (cm || 0);
  const startMin = closeMin - 60;
  const fmt = (t: number) => `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  const { h, m } = taipeiNow();
  const nowMin = h * 60 + m;
  const windowLabel = `${fmt(startMin)}–${fmt(closeMin)}`;
  const shortLabel = `${windowLabel} 取餐`;
  if (nowMin < startMin) {
    const diff = startMin - nowMin;
    const h = Math.floor(diff / 60); const m = diff % 60;
    return { windowLabel, shortLabel, state: 'before', urgent: false,
      countdownLabel: h > 0 ? `${h}小時${m ? `${m}分` : ''}後開始` : `${m}分後開始` };
  }
  if (nowMin < closeMin) {
    const diff = closeMin - nowMin;
    return { windowLabel, shortLabel, state: 'during', urgent: diff <= 15,
      countdownLabel: `取餐中 · 剩${diff}分` };
  }
  return { windowLabel, shortLabel, state: 'after', urgent: false, countdownLabel: '今日已結束' };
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
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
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
    const day = byDate.get(orderTaipeiDate(o));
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

export type ShelfLifeChoice = 'closing' | '2h' | '4h' | 'tomorrow';
/** 店家選保存時限 → 存入 expires_at 的時刻 */
export function expiryFromChoice(choice: ShelfLifeChoice, closingTime: string): string {
  if (choice === '2h') return new Date(Date.now() + 2 * 3600000).toISOString();
  if (choice === '4h') return new Date(Date.now() + 4 * 3600000).toISOString();
  if (choice === 'tomorrow') return taipeiClosingInstant(closingTime, 1).toISOString();
  return taipeiClosingInstant(closingTime, 0).toISOString();
}

export interface ExpiryInfo {
  label: string; // 保存剩 2小時15分／保存剩 45分／已過保存時限
  state: 'ok' | 'soon' | 'expired'; // soon = 不到 1 小時
  minutesLeft: number;
  expiresAt: Date;
}
/** 保存時限倒數；沒有 expires_at 的舊商品預設今日打烊前 */
export function expiryInfo(product: Product, store?: Store | null): ExpiryInfo {
  const expiresAt = product.expires_at
    ? new Date(product.expires_at)
    : taipeiClosingInstant(store?.closing_time ?? '22:00', 0);
  const minutesLeft = Math.floor((expiresAt.getTime() - Date.now()) / 60000);
  if (minutesLeft <= 0) {
    return { label: '已過保存時限', state: 'expired', minutesLeft, expiresAt };
  }
  const h = Math.floor(minutesLeft / 60);
  const m = minutesLeft % 60;
  const label = h > 0 ? `保存剩 ${h}小時${m ? `${m}分` : ''}` : `保存剩 ${m}分`;
  return { label, state: minutesLeft < 60 ? 'soon' : 'ok', minutesLeft, expiresAt };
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
export function weeklyTrend30(daily: DailyListing[], storeId?: string): TrendDay[] {
  const rows = dailyTrend(daily, 30, storeId);
  const labels = ['第1週', '第2週', '第3週', '第4週', '近2天'];
  const sizes = [7, 7, 7, 7, 2];
  const out: TrendDay[] = [];
  let start = 0;
  sizes.forEach((size, i) => {
    const slice = rows.slice(start, start + size);
    out.push({
      date: slice[0]?.date ?? `week-${i + 1}`,
      label: labels[i],
      listed: slice.reduce((s, d) => s + d.listed, 0),
      sold: slice.reduce((s, d) => s + d.sold, 0),
    });
    start += size;
  });
  return out;
}

/** 成功售出率（賣出 ÷ 上架） */
export function sellThrough(daily: DailyListing[], days: number, storeId?: string) {
  const rows = dailyTrend(daily, days, storeId);
  const listed = rows.reduce((s, d) => s + d.listed, 0);
  const sold = rows.reduce((s, d) => s + d.sold, 0);
  return {
    listed, sold, left: Math.max(0, listed - sold),
    rate: listed ? Math.round((sold / listed) * 100) : 0,
  };
}

export interface LeftoverProduct {
  product: Product; stock: number; sold: number; leftoverPct: number; cut: number;
}
/** 最常剩下的商品 Top N：以目前還剩份數為主、剩下比例為輔 */
export function leftoverTop(products: Product[], n = 3): LeftoverProduct[] {
  return products
    .filter((p) => p.is_on_shelf && p.stock > 0)
    .map((p) => ({
      product: p, stock: p.stock, sold: p.sold_count,
      leftoverPct: Math.round((p.stock / Math.max(1, p.stock + p.sold_count)) * 100),
      cut: Math.max(1, Math.ceil(p.stock / 2)),
    }))
    .sort((a, b) => b.stock - a.stock || b.leftoverPct - a.leftoverPct)
    .slice(0, n);
}

export interface CategoryAdvice {
  name: string; stock: number; sold: number; advice: string; tone: 'cut' | 'keep';
}
/** 依剩食情況調整進貨：剩下多 → 下次少進；賣得好又沒剩 → 維持 */
export function categoryAdvice(products: Product[], categories: readonly string[]): CategoryAdvice[] {
  return categories.map((name) => {
    const list = products.filter((p) => p.category === name && p.is_on_shelf);
    const stock = list.reduce((s, p) => s + p.stock, 0);
    const sold = list.reduce((s, p) => s + p.sold_count, 0);
    if (stock >= 8) return { name, stock, sold, advice: `下次少進 ${Math.ceil(stock / 2)} 份`, tone: 'cut' as const };
    if (stock >= 4) return { name, stock, sold, advice: '下次少進一點', tone: 'cut' as const };
    return { name, stock, sold, advice: '維持進貨', tone: 'keep' as const };
  }).sort((a, b) => b.stock - a.stock);
}

/** 今日取餐時段開始時刻（打烊前 1 小時，台北時間） */
export function pickupStartInstant(closingTime: string): Date {
  return new Date(taipeiClosingInstant(closingTime, 0).getTime() - 60 * 60000);
}
/** 距離取餐開始還有幾分鐘（負數 = 已開始） */
export function minutesUntilPickup(closingTime: string): number {
  return Math.floor((pickupStartInstant(closingTime).getTime() - Date.now()) / 60000);
}

export interface FoodInfo { ingredients: string; allergens: string; serving: string; calories: number | null; isDefault: boolean }
/** 商品成分/過敏原/份量/熱量：店家有填用填的，沒填依分類給預設提示 */
export function foodInfo(product: Product): FoodInfo {
  const d = CATEGORY_FOOD_INFO[product.category] ?? DEFAULT_FOOD_INFO;
  const has = Boolean(product.ingredients?.trim() || product.allergens?.trim());
  return {
    ingredients: product.ingredients?.trim() || d.ingredients,
    allergens: product.allergens?.trim() || d.allergens,
    serving: product.serving?.trim() || d.serving,
    calories: product.calories ?? d.calories,
    isDefault: !has,
  };
}
