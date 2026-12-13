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
