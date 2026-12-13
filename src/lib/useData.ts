import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { DailyListing, Order, PlatformStats, Product, Profile, Store } from './types';

export interface AppData {
  profile: Profile | null;
  stores: Store[];
  products: Product[];
  orders: Order[];
  daily: DailyListing[];
  stats: PlatformStats | null;
  loading: boolean;
  refresh: () => Promise<void>;
  newOrderAlert: number; // 店家端：新待確認訂單提示計數
  clearNewOrderAlert: () => void;
}

/**
 * 共用資料層：兩端都連同一個 Supabase。
 * 背景同步（Realtime 訂閱 + 回到視窗重抓），畫面不顯示同步狀態。
 */
export function useData(): AppData {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [daily, setDaily] = useState<DailyListing[]>([]);
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [newOrderAlert, setNewOrderAlert] = useState(0);
  const prevPending = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    if (!supabase) { setLoading(false); return; }
    const { data: { user } } = await supabase.auth.getUser();
    let prof: Profile | null = null;
    if (user) {
      const { data } = await supabase.from('profiles').select('*').eq('id', user.id).single();
      prof = (data as Profile) ?? null;
    }
    setProfile(prof);

    const [st, pr, dl, rpc] = await Promise.all([
      supabase.from('stores').select('*').order('name'),
      supabase.from('products').select('*').order('created_at', { ascending: false }),
      supabase.from('daily_listings').select('*').order('listing_date'),
      supabase.rpc('platform_stats'),
    ]);
    if (st.data) setStores(st.data as Store[]);
    if (pr.data) setProducts(pr.data as Product[]);
    if (dl.data) setDaily(dl.data as DailyListing[]);
    if (rpc.data) setStats((Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as PlatformStats);

    if (prof) {
      // RLS 會自動限制：消費者只看自己的訂單，店家看自己門市（示範店家看全部）
      const { data } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .order('created_at', { ascending: false })
        .limit(300);
      const list = (data as Order[]) ?? [];
      setOrders(list);
      if (prof.role === 'merchant') {
        const pending = list.filter((o) => o.status === 'pending').length;
        if (prevPending.current !== null && pending > prevPending.current) {
          setNewOrderAlert((n) => n + (pending - prevPending.current!));
        }
        prevPending.current = pending;
      }
    } else {
      setOrders([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
    if (!supabase) return;
    const client = supabase;
    const channel = client
      .channel('lcafe-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => refresh())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stores' }, () => refresh())
      .subscribe();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    const { data: authSub } = client.auth.onAuthStateChange(() => refresh());
    return () => {
      client.removeChannel(channel);
      window.removeEventListener('focus', onFocus);
      authSub.subscription.unsubscribe();
    };
  }, [refresh]);

  return {
    profile, stores, products, orders, daily, stats, loading, refresh,
    newOrderAlert, clearNewOrderAlert: () => setNewOrderAlert(0),
  };
}

/** 每 30 秒跳動一次，讓取餐倒數即時更新 */
export function useMinuteTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);
  return tick;
}
