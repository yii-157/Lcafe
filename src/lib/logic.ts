import { COEFFICIENTS, DEFAULT_COEF, CO2_PER_TREE_YEAR, Order } from './types';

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
/** 各分類份數（份數/浪費/碳排），四分類都列出 */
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
