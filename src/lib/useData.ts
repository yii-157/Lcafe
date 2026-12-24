import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { supabase, withTimeout } from './supabase';
import { normalizeStoreZh } from './logic';
import { Coupon, DailyListing, Order, PlatformStats, PointsTransaction, Product, Profile, Store, TaskClaim } from './types';

export type RefreshScope = 'stores' | 'products' | 'daily' | 'stats' | 'profile' | 'orders' | 'rewards';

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
  pointsTransactions: PointsTransaction[]; // 每筆點數交易與交易後餘額（未跑 ledger SQL 時為空，前端依事件順序推算）
  pointsLedgerReady: boolean; // points_transactions 是否已開通
  loading: boolean;
  refreshing: boolean; // 任一資料刷新進行中（背景同步或手動重試）
  retrying: boolean; // 使用者按下重試後立即為 true，直到該次重試完成
  retryAttempt: number; // 連續手動重試次數，成功後歸零
  loadError: string | null; // 載入逾時/失敗的白話提示（有舊資料時保留舊資料）
  refresh: (options?: { manual?: boolean; scope?: RefreshScope | RefreshScope[] }) => Promise<boolean>;
  newOrderAlert: number; // 店家端：新待確認訂單提示計數
  clearNewOrderAlert: () => void;
}

/**
 * Supabase 每次回傳都是新物件；內容沒變時保留舊參照，
 * React 的 useMemo/memo 才不會因背景同步把整頁報表重算重畫。
 */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a as Record<string, unknown>);
  const bKeys = Object.keys(b as Record<string, unknown>);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => sameData(
    (a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

function setStable<T>(setter: Dispatch<SetStateAction<T>>, next: T) {
  setter((prev) => (sameData(prev, next) ? prev : next));
}

/**
 * 共用資料層：兩端都連同一個 Supabase。
 * 背景同步（Realtime 訂閱 + 回到視窗重抓），畫面不顯示同步狀態。
 * Realtime 只重抓受影響的資料，不再任一事件就全量重抓 496 家門市與全部報表資料。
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
  const [pointsTransactions, setPointsTransactions] = useState<PointsTransaction[]>([]);
  const [pointsLedgerReady, setPointsLedgerReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newOrderAlert, setNewOrderAlert] = useState(0);
  const profileRef = useRef<Profile | null>(null);
  const prevPending = useRef<number | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const queued = useRef<{ manual: boolean; all: boolean; scopes: Set<RefreshScope> } | null>(null);
  const retryAttemptRef = useRef(0);
  const lastRefreshAt = useRef(0);

  const refresh = useCallback((options?: {
    manual?: boolean; scope?: RefreshScope | RefreshScope[];
  }): Promise<boolean> => {
    const manual = options?.manual === true;
    const all = !options?.scope;
    const scopes = new Set<RefreshScope>(
      options?.scope ? (Array.isArray(options.scope) ? options.scope : [options.scope]) : []);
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
    // 合併重複請求：Realtime 連續事件/focus/auth 同時觸發時只跑一輪，
    // 結束後最多補跑一輪；補跑範圍取所有事件的聯集。
    if (inFlight.current) {
      if (!queued.current) queued.current = { manual, all, scopes };
      else {
        queued.current.manual ||= manual;
        queued.current.all ||= all;
        scopes.forEach((scope) => queued.current!.scopes.add(scope));
      }
      return inFlight.current;
    }
    const client = supabase;

    const run = async (
      manualRun: boolean, attempt: number, runAll: boolean, runScopes: Set<RefreshScope>,
    ): Promise<boolean> => {
      lastRefreshAt.current = Date.now();
      setRefreshing(true);
      const wants = (scope: RefreshScope) => runAll || runScopes.has(scope);
      try {
        const since = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);

        const fetchStores = async () => {
          const st = await withTimeout(client.from('stores')
            .select('id,name,address,city,closing_time,latitude,longitude')
            .order('city').order('name').range(0, 999));
          if (st.data) { setStable(setStores, (st.data as Store[]).map(normalizeStoreZh)); return; }
          if (!st.error) return;
          // 舊資料庫可能尚無座標/縣市欄位：逐級退回，附近排序會改用行政區中心近似
          const fb = await withTimeout(client.from('stores')
            .select('id,name,address,city,closing_time').order('city').order('name').range(0, 999));
          if (fb.data) { setStable(setStores, (fb.data as Store[]).map(normalizeStoreZh)); return; }
          const fb2 = await withTimeout(client.from('stores')
            .select('id,name,address,closing_time').order('name').range(0, 999));
          if (fb2.data) setStable(setStores, (fb2.data as Store[]).map(normalizeStoreZh));
        };

        const fetchProducts = async () => {
          const pr = await withTimeout(client.from('products')
            .select('id,store_id,name,category,description,original_price,rescue_price,stock,sold_count,is_on_shelf,expires_at,ingredients,allergens,calories,disposal_status,disposal_qty,disposed_at,disposal_reason,disposal_cost,created_at')
            .order('created_at', { ascending: false }));
          if (pr.data) { setStable(setProducts, pr.data as Product[]); return; }
          if (!pr.error) return;
          const fb = await withTimeout(client.from('products').select('*')
            .order('created_at', { ascending: false }));
          if (fb.data) setStable(setProducts, fb.data as Product[]);
        };

        const fetchDaily = async () => {
          // 趨勢資料走彙總 RPC（回傳單一 jsonb），避免 PostgREST 預設 1000 列上限
          // 把最早日期截斷；舊資料庫尚無 RPC 時分頁抓取。
          const rpcDaily = await withTimeout(client.rpc('daily_listings_recent', { p_days: 40 }));
          if (!rpcDaily.error && Array.isArray(rpcDaily.data)) {
            if (rpcDaily.data.length > 0) setStable(setDaily, rpcDaily.data as DailyListing[]);
            return;
          }
          const rows: DailyListing[] = [];
          for (let from = 0; ; from += 1000) {
            const page = await withTimeout(client.from('daily_listings')
              .select('id,store_id,listing_date,listed_count,sold_count')
              .gte('listing_date', since)
              .order('listing_date').order('store_id').order('id')
              .range(from, from + 999));
            if (page.error || !page.data) break;
            rows.push(...(page.data as DailyListing[]));
            if (page.data.length < 1000) break;
          }
          if (rows.length > 0) setStable(setDaily, rows);
        };

        const fetchStats = async () => {
          const rpc = await withTimeout(client.rpc('platform_stats'));
          if (rpc.data) {
            setStable<PlatformStats | null>(setStats,
              (Array.isArray(rpc.data) ? rpc.data[0] : rpc.data) as PlatformStats);
          }
        };

        const clearUserData = () => {
          setOrders((prev) => (prev.length ? [] : prev));
          setPoints(0); setLifetimePoints(0);
          setTaskClaims((prev) => (prev.length ? [] : prev));
          setRewardsReady(false);
          setCoupons((prev) => (prev.length ? [] : prev));
          setPointsTransactions((prev) => (prev.length ? [] : prev));
          setPointsLedgerReady(false);
        };

        const fetchOrders = async (prof: Profile) => {
          const orderItems = 'order_items(id,order_id,product_id,name_snapshot,category_snapshot,price,qty,expires_at_snapshot,pickup_start_at,pickup_end_at)';
          const baseFields = `id,order_no,customer_id,customer_name,store_id,status,total,discount_amount,coupon_id,points_earned,payment_method,payment_status,pickup_code,pickup_at,pickup_start_at,pickup_end_at,note,created_at,completed_at,${orderItems}`;
          // 店家報表要看近一個月全部分店訂單，分頁抓到 2000 筆，避免只剩最新 300 筆；
          // 消費者只看自己的訂單，維持 300 筆。
          const maxOrders = prof.role === 'merchant' ? 2000 : 300;
          const fetchAll = async (fields: string) => {
            const rows: Order[] = [];
            for (let from = 0; from < maxOrders; from += 1000) {
              const page = await withTimeout(client.from('orders')
                .select(fields)
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .range(from, Math.min(from + 999, maxOrders - 1)));
              if (page.error) return { data: null, error: page.error };
              const batch = (page.data as unknown as Order[]) ?? [];
              rows.push(...batch);
              if (batch.length < 1000) break;
            }
            return { data: rows, error: null };
          };
          // 舊資料庫尚未跑最新取消/退款 SQL：逐級退回舊欄位，訂單頁仍可正常顯示
          let result = await fetchAll(
            `${baseFields},cancelled_by,cancelled_at,cancellation_reason,refund_status`);
          if (result.error) {
            result = await fetchAll(`${baseFields},cancelled_by,cancelled_at`);
          }
          if (result.error) {
            result = await fetchAll(baseFields);
          }
          const list = result.data ?? [];
          setStable(setOrders, list);
          if (prof.role === 'merchant') {
            const pending = list.filter((o) => o.status === 'pending').length;
            if (prevPending.current !== null && pending > prevPending.current) {
              setNewOrderAlert((n) => n + (pending - prevPending.current!));
            }
            prevPending.current = pending;
          }
        };

        const fetchRewards = async (prof: Profile) => {
          if (prof.role !== 'customer') {
            setPoints(0); setLifetimePoints(0);
            setTaskClaims((prev) => (prev.length ? [] : prev));
            setRewardsReady(false);
            setCoupons((prev) => (prev.length ? [] : prev));
            setPointsTransactions((prev) => (prev.length ? [] : prev));
            setPointsLedgerReady(false);
            return;
          }
          const [pt, cp, tc, ledger] = await withTimeout(Promise.all([
            client.from('customer_points').select('balance, lifetime_points').eq('customer_id', prof.id).maybeSingle(),
            client.from('coupons').select('id,customer_id,title,amount,status,created_at,expires_at,used_at,used_order_id').eq('customer_id', prof.id).order('created_at', { ascending: false }),
            client.from('task_claims').select('customer_id,task_key,week_key,points,claimed_at').eq('customer_id', prof.id),
            client.from('points_transactions')
              .select('id,customer_id,delta,balance_after,source_type,source_id,created_at')
              .eq('customer_id', prof.id).order('created_at', { ascending: false }).limit(300),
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
          setStable(setTaskClaims, tc.error ? [] : ((tc.data as TaskClaim[]) ?? []));
          setStable(setCoupons, ((cp.data as Coupon[]) ?? []).filter(
            (c) => c.status !== 'available' || !c.expires_at || new Date(c.expires_at) > new Date()));
          // 舊資料庫尚無 points_transactions 時不報錯，通知改依訂單/兌換/任務事件順序推算餘額。
          setStable(setPointsTransactions,
            ledger.error ? [] : ((ledger.data as PointsTransaction[]) ?? []));
          setPointsLedgerReady(!ledger.error);
        };

        const fetchProfile = async (includeOrders: boolean, includeRewards: boolean) => {
          const { data: { user } } = await withTimeout(client.auth.getUser());
          let prof: Profile | null = null;
          if (user) {
            const { data } = await withTimeout(client.from('profiles')
              .select('id,role,name,phone,store_id').eq('id', user.id).single());
            prof = (data as Profile) ?? null;
          }
          profileRef.current = prof;
          setStable<Profile | null>(setProfile, prof);
          if (!prof) { clearUserData(); return; }
          const tasks: Promise<void>[] = [];
          if (includeOrders) tasks.push(fetchOrders(prof));
          if (includeRewards) tasks.push(fetchRewards(prof));
          await Promise.all(tasks);
        };

        const tasks: Promise<void>[] = [];
        if (wants('stores')) tasks.push(fetchStores());
        if (wants('products')) tasks.push(fetchProducts());
        if (wants('daily')) tasks.push(fetchDaily());
        if (wants('stats')) tasks.push(fetchStats());

        if (wants('profile')) {
          tasks.push(fetchProfile(wants('orders'), wants('rewards')));
        } else if (wants('orders') || wants('rewards')) {
          const prof = profileRef.current;
          if (prof) {
            if (wants('orders')) tasks.push(fetchOrders(prof));
            if (wants('rewards')) tasks.push(fetchRewards(prof));
          } else {
            tasks.push(fetchProfile(wants('orders'), wants('rewards')));
          }
        }

        // 核心資料與登入狀態平行載入；商品先到就先顯示，不等全部完成。
        await Promise.all(tasks);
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
      let runAll = all;
      let runScopes = scopes;
      let attempt = retryAttemptRef.current;
      let result = false;
      try {
        result = await run(manualRun, attempt, runAll, runScopes);
        while (queued.current) {
          manualRun = queued.current.manual;
          runAll = queued.current.all;
          runScopes = queued.current.scopes;
          queued.current = null;
          attempt = retryAttemptRef.current;
          result = await run(manualRun, attempt, runAll, runScopes);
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
    // Realtime 事件先收集受影響範圍、debounce 750ms 再重抓；
    // 一筆訂單連續觸發多表事件也只補抓相關資料，不全量重抓。
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pendingAll = false;
    const pendingScopes = new Set<RefreshScope>();
    const schedule = (scope?: RefreshScope | RefreshScope[]) => {
      if (!scope) pendingAll = true;
      else (Array.isArray(scope) ? scope : [scope]).forEach((s) => pendingScopes.add(s));
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      timer = setTimeout(() => {
        timer = null;
        const nextAll = pendingAll;
        const nextScopes = [...pendingScopes];
        pendingAll = false;
        pendingScopes.clear();
        if (nextAll) refresh();
        else if (nextScopes.length) refresh({ scope: nextScopes });
      }, 750);
    };
    const channel = client
      .channel('lcafe-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' },
        () => schedule('products'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' },
        () => schedule(['orders', 'products', 'daily', 'stats', 'rewards']))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stores' },
        () => schedule('stores'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'coupons' },
        () => schedule('rewards'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'customer_points' },
        () => schedule('rewards'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_claims' },
        () => schedule('rewards'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'points_transactions' },
        () => schedule('rewards'))
      .subscribe();
    const onFocus = () => {
      // 回到視窗才補抓，且距上次載入至少 15 秒；店家端不重抓 496 家門市。
      if (document.visibilityState !== 'visible'
        || Date.now() - lastRefreshAt.current <= 15000) return;
      if (profileRef.current?.role === 'merchant') {
        schedule(['orders', 'products', 'daily', 'stats']);
      } else schedule();
    };
    // 保險輪詢：Realtime 沒收到時，店家端每 10 秒補抓訂單，避免新訂單沒出現
    const poll = setInterval(() => {
      if (document.visibilityState === 'visible' && profileRef.current?.role === 'merchant') schedule(['orders', 'products']);
    }, 10000);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    const { data: authSub } = client.auth.onAuthStateChange(() => schedule());
    return () => {
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      client.removeChannel(channel);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      authSub.subscription.unsubscribe();
    };
  }, [refresh]);

  return {
    profile, stores, products, orders, daily, stats, points, lifetimePoints, taskClaims,
    rewardsReady, coupons, pointsTransactions, pointsLedgerReady, loading, refreshing, retrying, retryAttempt, loadError, refresh,
    newOrderAlert, clearNewOrderAlert: () => setNewOrderAlert(0),
  };
}

/** 每 30 秒跳動一次，讓取餐倒數即時更新；報表頁可停用，避免整頁重畫。 */
export function useMinuteTick(enabled = true): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    setTick((n) => n + 1);
    const t = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, [enabled]);
  return tick;
}
