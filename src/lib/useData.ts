import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, withTimeout } from './supabase';
import { Coupon, DailyListing, Order, PlatformStats, Product, Profile, Store, TaskClaim } from './types';

export interface AppData {
  profile: Profile | null;
  stores: Store[];
  products: Product[];
  orders: Order[];
  daily: DailyListing[];
  stats: PlatformStats | null;
  points: number; // 消費者可用點數餘額（未跑 add-points.sql 時為 0）
  lifetimePoints: number; // 累計獲得點數（等級用；未跑 add-rewards.sql 時退回餘額估算）
  taskClaims: TaskClaim[]; // 本週任務領取紀錄
  rewardsReady: boolean; // add-rewards.sql 是否已開通（lifetime_points + task_claims 可讀）
  coupons: Coupon[]; // 消費者折價券
  loading: boolean;
  refreshing: boolean; // 任一資料刷新進行中（背景同步或手動重試）
  retrying: boolean; // 使用者按下重試後立即為 true，直到該次重試完成
  retryAttempt: number; // 連續手動重試次數，成功後歸零
  loadError: string | null; // 載入逾時/失敗的白話提示（有舊資料時保留舊資料）
  refresh: (options?: { manual?: boolean }) => Promise<boolean>;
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
  const [points, setPoints] = useState(0);
  const [lifetimePoints, setLifetimePoints] = useState(0);
  const [taskClaims, setTaskClaims] = useState<TaskClaim[]>([]);
  const [rewardsReady, setRewardsReady] = useState(false);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newOrderAlert, setNewOrderAlert] = useState(0);
  const prevPending = useRef<number | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const queued = useRef<{ manual: boolean } | null>(null);
  const retryAttemptRef = useRef(0);
  const lastRefreshAt = useRef(0);

  const refresh = useCallback((options?: { manual?: boolean }): Promise<boolean> => {
    const manual = options?.manual === true;
    if (!supabase) {
      setLoading(false);
      setRefreshing(false);
      setRetrying(false);
      return Promise.resolve(false);
    }
    // 按下重試的當下就切換狀態，不等請求回來，畫面立刻有反應。
    if (manual) {
      retryAttemptRef.current += 1;
      setRetryAttempt(retryAttemptRef.current);
      setRetrying(true);
      setLoading(true);
    }
    // 合併重複請求：Realtime 連續事件/focus/auth 同時觸發時只跑一輪，結束後最多補跑一輪。
    // 手動重試若撞上背景刷新會排入補跑，且 retrying 會一直維持到補跑完成。
    if (inFlight.current) {
      queued.current = { manual: queued.current?.manual || manual };
      return inFlight.current;
    }
    const client = supabase;
    const run = async (manualRun: boolean, attempt: number): Promise<boolean> => {
      lastRefreshAt.current = Date.now();
      setRefreshing(true);
      try {
        // 核心資料（門市/商品）與登入狀態平行載入，不再瀑布式等待；
        // 商品先到就先顯示，訂單/點數在背景補齊。
        const since = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
        // 趨勢資料走彙總 RPC（回傳單一 jsonb），避免 PostgREST 預設 1000 列上限
        // 把最早日期截斷成「第1週超大、其他週 0」；舊資料庫尚無 RPC 時分頁抓取。
        const dailyTask = (async (): Promise<DailyListing[]> => {
          const rpcDaily = await client.rpc('daily_listings_recent', { p_days: 40 });
          if (!rpcDaily.error && Array.isArray(rpcDaily.data)) return rpcDaily.data as DailyListing[];
          const rows: DailyListing[] = [];
          for (let from = 0; ; from += 1000) {
            const page = await client.from('daily_listings')
              .select('id,store_id,listing_date,listed_count,sold_count')
              .gte('listing_date', since)
              .order('listing_date').order('store_id').order('id')
              .range(from, from + 999);
            if (page.error || !page.data) break;
            rows.push(...(page.data as DailyListing[]));
            if (page.data.length < 1000) break;
          }
          return rows;
        })();
        const coreTask = (async () => {
          const [st, pr, dl, rpc] = await withTimeout(Promise.all([
            client.from('stores').select('id,name,address,city,closing_time,latitude,longitude').order('city').order('name').range(0, 999),
            client.from('products').select('id,store_id,name,category,description,original_price,rescue_price,stock,sold_count,is_on_shelf,expires_at,ingredients,allergens,calories,created_at').order('created_at', { ascending: false }),
            dailyTask,
            client.rpc('platform_stats'),
          ]));
          if (st.data) setStores(st.data as Store[]);
          else if (st.error) {
            // 舊資料庫可能尚無座標/縣市欄位：逐級退回，附近排序會改用行政區中心近似
            const fb = await withTimeout(client.from('stores').select('id,name,address,city,closing_time').order('city').order('name').range(0, 999));
            if (fb.data) setStores(fb.data as Store[]);
            else {
              const fb2 = await withTimeout(client.from('stores').select('id,name,address,closing_time').order('name').range(0, 999));
              if (fb2.data) setStores(fb2.data as Store[]);
            }
          }
          if (pr.data) setProducts(pr.data as Product[]);
          else if (pr.error) {
            const fb = await withTimeout(client.from('products').select('*').order('created_at', { ascending: false }));
            if (fb.data) setProducts(fb.data as Product[]);
          }
          if (dl.length > 0) setDaily(dl);
          if (rpc.data) setStats((Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as PlatformStats);
          if (!manualRun) setLoading(false);
        })();

        const userTask = (async () => {
          const { data: { user } } = await withTimeout(client.auth.getUser());
          let prof: Profile | null = null;
          if (user) {
            const { data } = await withTimeout(client.from('profiles')
              .select('id,role,name,phone,store_id').eq('id', user.id).single());
            prof = (data as Profile) ?? null;
          }
          setProfile(prof);
          if (!prof) {
            setOrders([]); setPoints(0); setLifetimePoints(0);
            setTaskClaims([]); setRewardsReady(false); setCoupons([]);
            return;
          }
          const ordersTask = (async () => {
            const { data } = await withTimeout(client.from('orders')
              .select('id,order_no,customer_id,customer_name,store_id,status,total,discount_amount,coupon_id,points_earned,payment_method,payment_status,pickup_code,pickup_at,pickup_start_at,pickup_end_at,note,created_at,completed_at,order_items(id,order_id,product_id,name_snapshot,category_snapshot,price,qty,expires_at_snapshot,pickup_start_at,pickup_end_at)')
              .order('created_at', { ascending: false }).limit(300));
            const list = (data as unknown as Order[]) ?? [];
            setOrders(list);
            if (prof.role === 'merchant') {
              const pending = list.filter((o) => o.status === 'pending').length;
              if (prevPending.current !== null && pending > prevPending.current) {
                setNewOrderAlert((n) => n + (pending - prevPending.current!));
              }
              prevPending.current = pending;
            }
          })();
          const rewardsTask = prof.role === 'customer' ? (async () => {
            const [pt, cp, tc] = await withTimeout(Promise.all([
              client.from('customer_points').select('balance, lifetime_points').eq('customer_id', prof.id).maybeSingle(),
              client.from('coupons').select('id,customer_id,title,amount,status,created_at,expires_at,used_at,used_order_id').eq('customer_id', prof.id).order('created_at', { ascending: false }),
              client.from('task_claims').select('customer_id,task_key,week_key,points,claimed_at').eq('customer_id', prof.id),
            ]));
            if (pt.error) {
              const fb = await withTimeout(client.from('customer_points').select('balance')
                .eq('customer_id', prof.id).maybeSingle());
              const bal = (fb.data as { balance: number } | null)?.balance ?? 0;
              setPoints(bal); setLifetimePoints(bal); setRewardsReady(false);
            } else {
              const row = pt.data as { balance: number; lifetime_points: number } | null;
              setPoints(row?.balance ?? 0);
              setLifetimePoints(Math.max(row?.lifetime_points ?? 0, row?.balance ?? 0));
              setRewardsReady(!tc.error);
            }
            setTaskClaims(tc.error ? [] : ((tc.data as TaskClaim[]) ?? []));
            setCoupons(((cp.data as Coupon[]) ?? []).filter(
              (c) => c.status !== 'available' || !c.expires_at || new Date(c.expires_at) > new Date()));
          })() : Promise.resolve().then(() => {
            setPoints(0); setLifetimePoints(0); setTaskClaims([]); setRewardsReady(false); setCoupons([]);
          });
          await Promise.all([ordersTask, rewardsTask]);
        })();

        await Promise.all([coreTask, userTask]);
        setLoadError(null);
        retryAttemptRef.current = 0;
        setRetryAttempt(0);
        return true;
      } catch {
        const time = new Date().toLocaleTimeString('zh-TW', {
          timeZone: 'Asia/Taipei', hour12: false,
        });
        setLoadError(manualRun
          ? `連線逾時，請稍後再試（第 ${attempt} 次重試・${time}）`
          : `連線逾時，請重新整理或稍後再試（${time}）`);
        return false;
      } finally {
        setLoading(false);
      }
    };
    inFlight.current = (async () => {
      let manualRun = manual;
      let attempt = retryAttemptRef.current;
      let result = false;
      try {
        result = await run(manualRun, attempt);
        while (queued.current) {
          manualRun = queued.current.manual;
          queued.current = null;
          attempt = retryAttemptRef.current;
          result = await run(manualRun, attempt);
        }
        return result;
      } finally {
        queued.current = null;
        inFlight.current = null;
        setRefreshing(false);
        setRetrying(false);
        setLoading(false);
      }
    })();
    return inFlight.current;
  }, []);
  useEffect(() => {
    refresh();
    if (!supabase) return;
    const client = supabase;
    // Realtime 事件先 debounce 500ms 再重抓，避免一筆訂單連續觸發多表事件造成重複全量查詢
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; refresh(); }, 500);
    };
    const channel = client
      .channel('lcafe-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stores' }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'coupons' }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'customer_points' }, schedule)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_claims' }, schedule)
      .subscribe();
    const onFocus = () => {
      // 回到視窗才補抓，且距上次載入至少 15 秒，避免切換 App 反覆重抓
      if (document.visibilityState === 'visible' && Date.now() - lastRefreshAt.current > 15000) schedule();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    const { data: authSub } = client.auth.onAuthStateChange(() => schedule());
    return () => {
      if (timer) clearTimeout(timer);
      client.removeChannel(channel);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      authSub.subscription.unsubscribe();
    };
  }, [refresh]);

  return {
    profile, stores, products, orders, daily, stats, points, lifetimePoints, taskClaims, rewardsReady, coupons, loading, refreshing, retrying, retryAttempt, loadError, refresh,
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
