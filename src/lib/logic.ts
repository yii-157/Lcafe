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

/** 由訂單明細 × 分類係數換算惜食成果（估算值） */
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
