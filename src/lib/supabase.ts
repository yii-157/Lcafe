import { createClient, SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const APP_ROLE: 'customer' | 'merchant' =
  import.meta.env.VITE_APP_ROLE === 'merchant' ? 'merchant' : 'customer';

export const isConfigured = Boolean(url && anonKey && !url.includes('your-project-ref'));

// 未設定環境變數時回傳 null，畫面顯示設定教學，不會假裝有資料
export const supabase: SupabaseClient | null = isConfigured
  ? createClient(url!, anonKey!)
  : null;

/** 請求逾時錯誤（後端沒回應時不要無限載入） */
export class TimeoutError extends Error {
  constructor() { super('連線逾時，請重新整理或稍後再試'); this.name = 'TimeoutError'; }
}

export const REQUEST_TIMEOUT_MS = 10000;

/** 給任何 Supabase 請求加上逾時：超過 ms 沒回應就丟 TimeoutError，畫面可顯示錯誤與重試 */
export function withTimeout<T>(p: PromiseLike<T>, ms = REQUEST_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new TimeoutError()), ms);
    Promise.resolve(p).then(
      (v) => { window.clearTimeout(t); resolve(v); },
      (e) => { window.clearTimeout(t); reject(e); },
    );
  });
}

export function isTimeoutError(e: unknown): boolean {
  return e instanceof TimeoutError;
}
