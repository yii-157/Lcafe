import { useEffect, useMemo, useRef, useState } from 'react';
import { isTimeoutError, supabase, withTimeout } from '../lib/supabase';
import { useData, useMinuteTick } from '../lib/useData';
import { CATEGORIES, COUPON_AMOUNT, Coupon, Order, POINTS_LEVELS, POINTS_PER_COUPON, POINTS_PER_PORTION, PaymentMethod, Product, Profile, REDEEM_OPTIONS, STATUS_LABEL, Store, effectiveStatus, isActiveOrder, isOnlinePayment, paymentLabel, paymentStatusLabel } from '../lib/types';
import {
  achievements, checkoutPickupOptions, completedOrders, completedTaipeiDate, expiryInfo, foodInfo, impactFromOrders,
  last7DayPortions, listedAtLabel, minutesUntilPickupWindow, monthHeatmap, nt, oneDecimal, orderPickupInfo,
  pickupInfo, pointsLevel, productPickupRange, storeShortName, streakInfo, taipeiDateLabel, taipeiDateStr, taipeiWeekKey, validateTaiwanMobile, weeklyTasks, WeeklyTask,
} from '../lib/logic';
import { CategoryBars, ConfirmModal, CustomerAuthModal, ExpiryPill, LoadErrorBanner, LoadingSkeleton, MiniTrend, OrderTimeline, RetryButton, StatTiles, StoreSearchSelect, filterStores, storeCity, useBodyScrollLock, NearbyButton, nearbyStatusMessage, useNearbyLocation } from './shared';
import { formatDistance, sortStoresByDistance } from '../lib/nearby';
import { BackupPickupCode, PickupQrCode } from './qr';
import {
  BagIcon, BellIcon, BrandMark, DoodleIcon, CartIcon, ClockIcon, DocIcon, GlobeIcon, HeroIllustration, HomeIcon, LeafIcon, MapPinIcon, PeopleIcon,
  ProductIllustration, ReceiptIcon, SearchIcon, StoreIcon, TicketIcon, TreeIcon, UserIcon,
} from './illustrations';

type Tab = 'home' | 'map' | 'orders' | 'impact' | 'me';

const NAV: { id: Tab; label: string; icon: (size: number) => JSX.Element }[] = [
  { id: 'home', label: '首頁', icon: (s) => <HomeIcon size={s} /> },
  { id: 'map', label: '地圖', icon: (s) => <MapPinIcon size={s} /> },
  { id: 'orders', label: '訂單', icon: (s) => <ReceiptIcon size={s} /> },
  { id: 'impact', label: '惜食', icon: (s) => <LeafIcon size={s} /> },
  { id: 'me', label: '我的', icon: (s) => <UserIcon size={s} /> },
];

const CART_KEY = 'lcafe-cart';
const NOTIFY_KEY = 'lcafe-notify-pickup'; // 舊版取餐提醒開關，遷移用
const SETTINGS_KEY = 'lcafe-settings-v1';
const READ_NOTIFICATIONS_KEY = 'lcafe-read-notifications';

interface AppSettings {
  locationPriority: boolean;
  notifyOrders: boolean;
  notifyPickup: boolean;
  notifyRewards: boolean;
  pickupReminderMinutes: 15 | 30 | 60;
}
const DEFAULT_SETTINGS: AppSettings = {
  locationPriority: false,
  notifyOrders: true,
  notifyPickup: true,
  notifyRewards: true,
  pickupReminderMinutes: 30,
};
function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<AppSettings>;
      return {
        locationPriority: saved.locationPriority === true,
        notifyOrders: saved.notifyOrders !== false,
        notifyPickup: saved.notifyPickup !== false,
        notifyRewards: saved.notifyRewards !== false,
        pickupReminderMinutes: [15, 30, 60].includes(saved.pickupReminderMinutes ?? 30)
          ? saved.pickupReminderMinutes as 15 | 30 | 60 : 30,
      };
    }
    // 舊版只有取餐提醒開關：有開過就沿用，沒設定過預設開
    const legacy = localStorage.getItem(NOTIFY_KEY);
    return { ...DEFAULT_SETTINGS, notifyPickup: legacy === null ? true : legacy === '1' };
  } catch { return DEFAULT_SETTINGS; }
}

/** 購物車只保留當天（台北日期）：載入時若是隔日的舊購物車就清空 */
function loadCart(): { items: Record<string, number>; cleared: boolean } {
  try {
    const raw = localStorage.getItem(CART_KEY);
    if (!raw) return { items: {}, cleared: false };
    const saved = JSON.parse(raw) as { date?: string; items?: Record<string, number> };
    const items = saved.items ?? {};
    if (saved.date !== taipeiDateStr()) {
      localStorage.removeItem(CART_KEY);
      return { items: {}, cleared: Object.keys(items).length > 0 };
    }
    return { items, cleared: false };
  } catch { return { items: {}, cleared: false }; }
}
const NOTIFIED_KEY = 'lcafe-notified-orders';

/** 取消訂單的退款/退券/點數說明（通知中心與訂單頁共用，避免文案不一致） */
function cancellationDetails(o: Order): string[] {
  const noShow = (o.cancellation_reason ?? '').includes('逾時未取');
  const refund = noShow && isOnlinePayment(o.payment_method)
    ? `${nt(o.total)} 不退款，將全額捐出做公益`
    : noShow
      ? ''
      : isOnlinePayment(o.payment_method)
    ? `${nt(o.total)} 將退回原付款管道`
    : '現場未付款';
  const coupon = (o.discount_amount ?? 0) > 0
    ? noShow
      ? `${nt(o.discount_amount ?? 0)} 折價券逾時未取不退回`
      : `${nt(o.discount_amount ?? 0)} 折價券已退回帳戶，兌換點數不重複退回`
    : '未使用折價券';
  return [refund, coupon].filter(Boolean);
}

export default function CustomerApp() {
  const data = useData();
  const tick = useMinuteTick(); // 每 30 秒重算取餐倒數與提醒
  const { profile, stores, products, orders, points, lifetimePoints, taskClaims, rewardsReady, coupons, pointsTransactions, pointsLedgerReady } = data;
  const [tab, setTab] = useState<Tab>('home');
  const [orderView, setOrderView] = useState<'active' | 'past'>('active'); // 訂單頁預設看正在進行
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [storeFilter, setStoreFilter] = useState('all');
  const [mapCity, setMapCity] = useState('all');
  const [mapQuery, setMapQuery] = useState('');
  const [mapLimit, setMapLimit] = useState(30);
  const nearby = useNearbyLocation(); // 點「附近門市」才請求定位，不一進站就跳權限
  const [initialCart] = useState(loadCart);
  const [cart, setCart] = useState<Record<string, number>>(initialCart.items);
  const cartDateRef = useRef(taipeiDateStr());
  const [showCheckout, setShowCheckout] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [stockConflict, setStockConflict] = useState<null | {
    title: string; detail: string; storeId?: string; remaining: number;
  }>(null);
  const checkoutBusyRef = useRef(false);
  const [successOrder, setSuccessOrder] = useState<{
    id: string; orderNo: string; pickupCode: string; pickupLabel: string; itemsLabel: string;
    discount: number; points: number; paymentMethod: PaymentMethod;
    paymentSaved: boolean; pickupSaved: boolean; note: string;
  } | null>(null);
  const [pickupAt, setPickupAt] = useState(''); // 客人選定的取餐時間（ISO）
  const [checkoutStep, setCheckoutStep] = useState<1 | 2>(1); // 1 確認商品、2 結帳決策
  const [orderNote, setOrderNote] = useState('');
  const [couponId, setCouponId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pay_at_store');
  // 模擬線上付款畫面（課堂示範，不收集帳密、不真的扣款）；付款成功後才建立訂單
  const [paying, setPaying] = useState<null | { method: PaymentMethod; amount: number; count: number; storeName: string; pickupLabel: string; pickupAtIso: string; itemsLabel: string; note: string; phase: 'confirm' | 'processing' }>(null);
  const [couponMsg, setCouponMsg] = useState('');
  const [detail, setDetail] = useState<Product | null>(null);
  const [showAuth, setShowAuth] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(''), 6500);
    return () => window.clearTimeout(t);
  }, [notice]);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | undefined>(undefined);
  // 彈窗關閉瞬間的幽靈點擊防護：關閉後 400ms 內不讓後方商品卡被誤觸
  const suppressCardClickUntil = useRef(0);
  function closeDetail() {
    suppressCardClickUntil.current = Date.now() + 400;
    setDetail(null);
  }
  const productListRef = useRef<HTMLDivElement | null>(null);
  // 切換分店/分類後捲到第一項商品（等列表重繪後再捲，初次載入不觸發）
  function scrollToFirstProduct() {
    // 等選門市面板關閉、背景捲動鎖解除與新列表重繪後，再捲到第一項
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        productListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 30);
    }));
  }
  function showToast(msg: string) {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2200);
  }
  // 載入時清掉隔日購物車要告知使用者
  useEffect(() => {
    if (initialCart.cleared) showToast('購物車已清空（隔日自動清除）');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 購物車存 localStorage（附台北日期），重新整理/登入後保留
  useEffect(() => {
    try {
      const items = Object.fromEntries(Object.entries(cart).filter(([, q]) => q > 0));
      if (Object.keys(items).length === 0) localStorage.removeItem(CART_KEY);
      else localStorage.setItem(CART_KEY, JSON.stringify({ date: cartDateRef.current, items }));
    } catch { /* ignore */ }
  }, [cart]);
  // 頁面開著跨午夜（台北日期變更）也要清空購物車
  useEffect(() => {
    const today = taipeiDateStr();
    if (today === cartDateRef.current) return;
    cartDateRef.current = today;
    setCart((c) => {
      if (Object.values(c).some((q) => q > 0)) {
        window.setTimeout(() => showToast('購物車已清空（隔日自動清除）'), 0);
      }
      return {};
    });
    setCouponId('');
    setPickupAt('');
    setCheckoutStep(1);
    setOrderNote('');
    setShowCheckout(false);
    setPaying(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  // 彈窗開啟時鎖住背景捲動（iOS 有效、關閉還原位置）；登入/確認彈窗在 shared 內各自鎖定
  useBodyScrollLock(showCheckout || !!detail || !!successOrder || !!paying || showNotifications);
  const [busy, setBusy] = useState(false);
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [confirmRedeem, setConfirmRedeem] = useState<{ points: number; amount: number; fromCheckout?: boolean } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [locationMsg, setLocationMsg] = useState('');
  const [notifyPerm, setNotifyPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const [readNotificationIds, setReadNotificationIds] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(READ_NOTIFICATIONS_KEY) ?? '[]') as string[];
      return new Set(saved);
    } catch { return new Set(); }
  });

  function updateSettings(patch: Partial<AppSettings>) {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }
  // 定位優先：點開啟/附近門市才請求權限；拒絕或失敗自動關閉並提示
  async function enableLocationPriority() {
    updateSettings({ locationPriority: true });
    setLocationMsg('');
    const result = await nearby.locate();
    if (result !== 'ready') {
      updateSettings({ locationPriority: false });
      setLocationMsg(nearbyStatusMessage(result));
      setNotice(nearbyStatusMessage(result));
    }
  }
  function toggleLocationPriority(on: boolean) {
    if (on) { void enableLocationPriority(); return; }
    updateSettings({ locationPriority: false });
    setLocationMsg('');
    nearby.clear();
  }
  // 上次已開啟定位優先且瀏覽器已授權：進站自動定位（不跳權限視窗）；
  // 權限已被拒絕則自動關閉；尚未授權時等使用者點附近門市/開關才請求。
  const locationRestoreTried = useRef(false);
  useEffect(() => {
    if (locationRestoreTried.current || !settings.locationPriority || nearby.location) return;
    locationRestoreTried.current = true;
    if (!('permissions' in navigator) || !navigator.permissions?.query) return;
    navigator.permissions.query({ name: 'geolocation' as PermissionName }).then((perm) => {
      if (perm.state === 'granted') void nearby.locate();
      else if (perm.state === 'denied') {
        updateSettings({ locationPriority: false });
        setLocationMsg(nearbyStatusMessage('denied'));
      }
    }).catch(() => { /* 不支援查詢就等使用者點擊 */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.locationPriority]);
  const effectiveNearby = {
    location: settings.locationPriority ? nearby.location : null,
    status: settings.locationPriority ? nearby.status : 'idle' as const,
    locate: () => { void enableLocationPriority(); },
  };

  const storeById = useMemo(() => Object.fromEntries(stores.map((s) => [s.id, s])), [stores]);
  // 剩食時段外（未開始／已結束）、已賣完或已過保存時限：消費者端直接隱藏不顯示
  const purchasable = (x: Product) =>
    x.is_on_shelf && x.stock > 0 && productPickupRange(x, storeById[x.store_id]).visibleNow;
  const visible = products.filter((p) =>
    purchasable(p) &&
    (category === '全部' || p.category === category) &&
    (storeFilter === 'all' || p.store_id === storeFilter) &&
    (p.name.includes(query) || p.description.includes(query)));
  const onShelf = products.filter(purchasable);
  const totalPortions = onShelf.reduce((n, p) => n + p.stock, 0);

  const cartItems = Object.entries(cart)
    .map(([id, qty]) => ({ product: products.find((p) => p.id === id)!, qty }))
    .filter((x) => x.product && x.qty > 0);
  const cartCount = cartItems.reduce((s, x) => s + x.qty, 0);
  const cartTotal = cartItems.reduce((s, x) => s + x.product.rescue_price * x.qty, 0);
  const cartOriginalTotal = cartItems.reduce((s, x) => s + x.product.original_price * x.qty, 0);
  const cartSaved = Math.max(0, cartOriginalTotal - cartTotal);
  const cartStore = cartItems[0]?.product.store_id;
  const cartUnavailable = cartItems.filter(({ product }) => !purchasable(product));
  const cartShortages = cartItems.filter(({ product, qty }) => purchasable(product) && qty > product.stock);
  const availableCoupons = coupons.filter((c) => c.status === 'available' && (!c.expires_at || new Date(c.expires_at).getTime() > Date.now()));
  const selectedCoupon = availableCoupons.find((c) => c.id === couponId) ?? null;
  const discount = selectedCoupon ? Math.min(selectedCoupon.amount, cartTotal) : 0;
  const payable = Math.max(0, cartTotal - discount);
  // 取餐時間自選：打烊前 5 小時–打烊前 1 小時每 30 分鐘，超過最早保存期限的時段停用（不拆單）
  const checkoutPickup = cartStore
    ? checkoutPickupOptions(cartItems, storeById[cartStore]) : null;
  const cartCrossStore = new Set(cartItems.map((x) => x.product.store_id)).size > 1;
  const selectedPickup = checkoutPickup?.availableOptions.find((o) => o.iso === pickupAt) ?? null;
  // 已選時間過期時不靜默改時間，要求客人重選。
  const effectivePickup = pickupAt ? selectedPickup : checkoutPickup?.availableOptions[0] ?? null;
  const pickupLabel = checkoutPickup && effectivePickup
    ? `${checkoutPickup.dateLabel} ${effectivePickup.label} 取餐` : '';

  // 個人惜食成果（只算登入帳號自己「已完成取貨」的訂單）
  const myCompleted = completedOrders(orders);
  const impact = impactFromOrders(myCompleted);
  const monthImpact = impactFromOrders(myCompleted.filter((o) => completedTaipeiDate(o).slice(0, 7) === taipeiDateStr().slice(0, 7)));
  const moneySaved = myCompleted
    .reduce((s, o) => s + (o.order_items ?? []).reduce((t, it) => {
      const p = products.find((x) => x.id === it.product_id);
      return t + (p ? (p.original_price - it.price) * it.qty : 0);
    }, 0), 0);

  // 即將取餐的訂單（依設定提醒時間）：頁面內提醒，關閉取餐通知就不顯示
  const activeOrders = orders.filter((o) => isActiveOrder(o.status));
  // 已完成與已取消都歸過去訂單，依完成/取消時間新到舊排
  const pastOrders = orders.filter((o) => !isActiveOrder(o.status))
    .sort((a, b) => (b.completed_at ?? b.cancelled_at ?? b.created_at).localeCompare(a.completed_at ?? a.cancelled_at ?? a.created_at));
  const visibleOrders = orderView === 'active' ? activeOrders : pastOrders;
  const upcoming = !settings.notifyPickup ? [] : activeOrders
    .map((o) => ({ order: o, store: storeById[o.store_id], pk: orderPickupInfo(o, storeById[o.store_id], products) }))
    .filter((x) => x.store && minutesUntilPickupWindow(x.pk) <= settings.pickupReminderMinutes && x.pk.state !== 'after')
    .sort((a, b) => a.pk.startAt.getTime() - b.pk.startAt.getTime());

  // 站內通知中心：只通知個人操作（訂單狀態/取餐提醒/點數/任務/折價券），不通知新上架商品；不是推播
  interface AppNotification {
    id: string; icon: string; title: string; body: string;
    at: number; priority: number; target: Tab | 'rewards'; storeId?: string; orderView?: 'active' | 'past'; orderId?: string;
  }
  const notifications: AppNotification[] = useMemo(() => {
    if (!profile) return []; // 未登入不產生個人通知，也不會顯示未讀紅點
    const list: AppNotification[] = [];
    const now = Date.now();
    const recent = now - 14 * 86400000;
    // 每筆點數通知顯示「交易完成當下餘額」，方便逐筆核對。
    // 優先讀 points_transactions.balance_after；舊資料庫尚未跑 ledger SQL 時，
    // 依訂單入帳、兌換扣點、任務入帳的時間由新到舊，從目前餘額反推每筆交易後餘額，
    // 不把現在總額直接套到所有歷史通知。
    const ledgerBySource = new Map(pointsTransactions
      .filter((t) => t.source_id)
      .map((t) => [`${t.source_type}:${t.source_id}`, t]));
    const pointEvents = new Map<string, { delta: number; at: number }>();
    for (const o of orders) {
      if (o.status === 'completed' && (o.points_earned ?? 0) > 0) {
        pointEvents.set(`order:${o.id}`, {
          delta: o.points_earned ?? 0,
          at: new Date(o.completed_at ?? o.created_at).getTime(),
        });
      }
    }
    if (!pointsLedgerReady) {
      // ledger 未開通才依兌換階梯回推扣點；ledger 開通後沒有扣點流水的券視為贈送，不假裝扣點。
      for (const c of coupons) {
        const redeemed = REDEEM_OPTIONS.find((opt) => opt.amount === c.amount);
        if (redeemed) {
          pointEvents.set(`coupon:${c.id}`, {
            delta: -redeemed.points,
            at: new Date(c.created_at).getTime(),
          });
        }
      }
    }
    for (const t of taskClaims) {
      pointEvents.set(`task:${t.task_key}:${t.week_key}`, {
        delta: t.points,
        at: new Date(t.claimed_at).getTime(),
      });
    }
    for (const t of pointsTransactions) {
      if (!t.source_id) continue;
      pointEvents.set(`${t.source_type}:${t.source_id}`, {
        delta: t.delta,
        at: new Date(t.created_at).getTime(),
      });
    }
    const derivedBalanceAfter = new Map<string, number>();
    let runningBalance = points;
    for (const [key, event] of [...pointEvents.entries()]
      .sort((a, b) => b[1].at - a[1].at || b[0].localeCompare(a[0]))) {
      if (runningBalance >= 0) derivedBalanceAfter.set(key, runningBalance);
      runningBalance -= event.delta;
    }
    const balanceAfter = (key: string): number | null => {
      const recorded = ledgerBySource.get(key)?.balance_after;
      if (recorded !== undefined && recorded >= 0) return recorded;
      const derived = derivedBalanceAfter.get(key);
      return derived !== undefined && derived >= 0 ? derived : null;
    };
    const balanceLabel = (key: string) => {
      const balance = balanceAfter(key);
      return balance === null ? '' : `・餘額 ${balance} 點`;
    };
    let latestCompleted: {
      order: (typeof orders)[number]; store: (typeof storeById)[string] | undefined;
      itemsLabel: string; completedAt: number;
    } | null = null;
    for (const o of orders) {
      const store = storeById[o.store_id];
      const itemsLabel = (o.order_items ?? []).map((it) => `${it.name_snapshot} × ${it.qty}`).join('、');
      if (o.status === 'completed') {
        const completedAt = new Date(o.completed_at ?? o.created_at).getTime();
        if (completedAt >= recent && completedAt <= now
          && (!latestCompleted || completedAt > latestCompleted.completedAt)) {
          latestCompleted = { order: o, store, itemsLabel, completedAt };
        }
      }
      const cancelledAt = o.cancelled_at ? new Date(o.cancelled_at).getTime() : 0;
      if (settings.notifyOrders && o.status === 'cancelled' && o.cancelled_by === 'merchant'
        && cancelledAt >= recent) {
        list.push({
          id: `order-cancelled-by-merchant-${o.id}`, icon: 'alert',
          title: (o.cancellation_reason ?? '').includes('逾時未取') ? '逾時未取餐・訂單已取消' : '商家已取消訂單',
          body: `${storeShortName(store?.name) || '門市'}・${itemsLabel}・${nt(o.total)}${(o.cancellation_reason ?? '').includes('逾時未取') ? '' : `・${o.cancellation_reason?.trim() || '未填原因'}`}・${(o.cancellation_reason ?? '').includes('逾時未取') ? (isOnlinePayment(o.payment_method) ? `・${nt(o.total)} 不退款、將全額捐出做公益` : '') : isOnlinePayment(o.payment_method) ? '・退款退回原付款管道' : '・現場未付款'}`,
          at: cancelledAt, priority: 0, target: 'orders', orderView: 'past', orderId: o.id,
        });
      }
      // 消費者自己取消已完成線上付款：自動發退款通知，說明退回原付款管道。
      if (settings.notifyOrders && o.status === 'cancelled' && o.cancelled_by === 'customer'
        && isOnlinePayment(o.payment_method) && cancelledAt >= recent) {
        list.push({
          id: `order-refund-${o.id}`, icon: 'refund',
          title: `退款 ${nt(o.total)}`,
          body: `${storeShortName(store?.name) || '門市'}・${itemsLabel}・${paymentLabel(o.payment_method)}退回原付款管道`,
          at: cancelledAt, priority: 0, target: 'orders', orderView: 'past', orderId: o.id,
        });
      }
      if (settings.notifyOrders && effectiveStatus(o.status) === 'ready') {
        const pk = orderPickupInfo(o, store, products);
        list.push({
          id: `order-status-${o.id}-ready`, icon: 'bag',
          title: '可取貨・帶 QR 到店',
          body: `${storeShortName(store?.name) || '門市'}・${pk.shortLabel}・${itemsLabel}`,
          at: new Date(o.created_at).getTime(), priority: 1,
          target: 'orders', orderView: 'active', orderId: o.id,
        });
      }
      if (settings.notifyPickup && isActiveOrder(o.status)) {
        const pk = orderPickupInfo(o, store, products);
        const mins = minutesUntilPickupWindow(pk);
        if (mins <= settings.pickupReminderMinutes && pk.state !== 'after') {
          list.push({
            id: `pickup-${o.id}-${pk.startAt.toISOString()}`, icon: 'clock',
            title: mins > 0 ? `取餐提醒・還有 ${mins} 分鐘` : '取餐時間到了・帶 QR 到店',
            body: `${pk.shortLabel}・${storeShortName(store?.name) || '門市'}・${itemsLabel}`,
            at: pk.startAt.getTime(), priority: 0, target: 'orders', orderView: 'active', orderId: o.id,
          });
        }
      }
      if (settings.notifyRewards && o.status === 'completed' && (o.points_earned ?? 0) > 0
        && new Date(o.completed_at ?? o.created_at).getTime() >= recent) {
        list.push({
          id: `points-${o.id}`, icon: 'pointcoin',
          title: `點數入帳 +${o.points_earned} 點${balanceLabel(`order:${o.id}`)}`,
          body: `${storeShortName(store?.name) || '門市'}・${itemsLabel}`,
          at: new Date(o.completed_at ?? o.created_at).getTime(), priority: 4, target: 'rewards',
        });
      }
    }
    // 通知中心保留最近一筆完成訂單曾發出的可取貨/取餐提醒（歷史通知），
    // 不必為了截圖在時段外造一筆目前可取貨訂單；有目前訂單通知時不重複顯示歷史版。
    if (latestCompleted) {
      const { order: o, store, itemsLabel } = latestCompleted;
      const pk = orderPickupInfo(o, store, products);
      if (settings.notifyOrders && !list.some((n) => n.id.startsWith('order-status-'))) {
        list.push({
          id: `order-status-${o.id}-ready`, icon: 'bag',
          title: '昨日可取貨・已完成',
          body: `${storeShortName(store?.name) || '門市'}・${itemsLabel}`,
          at: new Date(o.created_at).getTime(), priority: 4,
          target: 'orders', orderView: 'past', orderId: o.id,
        });
      }
      const reminderAt = pk.startAt.getTime() - settings.pickupReminderMinutes * 60000;
      if (settings.notifyPickup && reminderAt >= recent && reminderAt <= now
        && !list.some((n) => n.id.startsWith('pickup-'))) {
        list.push({
          id: `pickup-${o.id}-${pk.startAt.toISOString()}`, icon: 'clock',
          title: '昨日取餐提醒・已完成',
          body: `${storeShortName(store?.name) || '門市'}・${itemsLabel}`,
          at: reminderAt, priority: 4, target: 'orders', orderView: 'past', orderId: o.id,
        });
      }
    }
    if (profile && settings.notifyRewards) {
      const taskNames: Record<string, string> = {
        first_order: '本週第一單', portions_10: '本週累計 10 份',
        streak_3: '連續 3 天', stores_2: '探索 2 家門市',
      };
      for (const t of taskClaims) {
        const claimedAt = new Date(t.claimed_at).getTime();
        if (claimedAt < recent) continue;
        const key = `task:${t.task_key}:${t.week_key}`;
        list.push({
          id: `task-claimed-${t.task_key}-${t.week_key}`, icon: 'pointcoin',
          title: `任務點數入帳 +${t.points} 點${balanceLabel(key)}`,
          body: `${taskNames[t.task_key] ?? '本週任務'}`,
          at: claimedAt, priority: 4, target: 'rewards',
        });
      }
      for (const t of weeklyTasks(orders, taskClaims)) {
        if (t.done && !t.claimed) {
          list.push({
            id: `task-${taipeiWeekKey()}-${t.key}`, icon: t.icon,
            title: `任務完成・可領 +${t.reward} 點`,
            body: `${t.name}・${t.progress}/${t.target}`,
            at: now, priority: 2, target: 'rewards',
          });
        }
      }
      for (const c of coupons) {
        const createdAt = new Date(c.created_at).getTime();
        if (createdAt >= recent) {
          // ledger 開通後以實際扣點流水為準；未開通才依兌換階梯回推
          // （20元=50點、45元=100點、100元=200點）。
          // 對應不到扣點的券（示範/贈送）只寫入帳金額，不假裝扣了點。
          const ledger = ledgerBySource.get(`coupon:${c.id}`);
          const redeemed = ledger && ledger.delta < 0
            ? { points: Math.abs(ledger.delta) }
            : (!pointsLedgerReady
              ? REDEEM_OPTIONS.find((opt) => opt.amount === c.amount)
              : undefined);
          list.push({
            id: `coupon-redeemed-${c.id}`, icon: 'ticket',
            title: c.title === '本月惜食獎勵券'
              ? `本月買滿 10 份・NT$${c.amount} 折價券入帳`
              : redeemed
                ? `-${redeemed.points} 點・NT$${c.amount} 折價券${balanceLabel(`coupon:${c.id}`)}`
                : `NT$${c.amount} 折價券入帳`,
            body: c.expires_at ? `期限 ${new Date(c.expires_at).toLocaleDateString('zh-TW')}` : c.title,
            at: createdAt, priority: 4, target: 'rewards',
          });
        }
        if (c.status !== 'available' || !c.expires_at) continue;
        const exp = new Date(c.expires_at).getTime();
        if (exp > now && exp - now <= 3 * 86400000) {
          const daysLeft = Math.ceil((exp - now) / 86400000);
          list.push({
            id: `coupon-expiry-${c.id}-${c.expires_at}`, icon: 'ticket',
            title: daysLeft <= 1
              ? `NT$${c.amount} 折價券今天到期`
              : `NT$${c.amount} 折價券 ${daysLeft} 天後到期`,
            body: `期限 ${new Date(c.expires_at).toLocaleDateString('zh-TW')}`,
            at: now, priority: 2, target: 'rewards',
          });
        }
      }
    }
    // 同一事件只通知一次，避免即時同步或重複訂單列造成重複通知。
    const unique = [...new Map(list.map((n) => [n.id, n])).values()];
    return unique
      .sort((a, b) => b.at - a.at) // 通知照時間排，最近的在最上面
      .slice(0, 30);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, orders, storeById, products, taskClaims, coupons, points, pointsTransactions, pointsLedgerReady, tick, settings.notifyOrders, settings.notifyPickup, settings.notifyRewards, settings.pickupReminderMinutes]);
  const unreadCount = notifications.filter((n) => !readNotificationIds.has(n.id)).length;
  function saveReadIds(next: Set<string>) {
    setReadNotificationIds(next);
    try {
      localStorage.setItem(READ_NOTIFICATIONS_KEY, JSON.stringify([...next].slice(-200)));
    } catch { /* ignore */ }
  }
  function openNotification(n: AppNotification) {
    saveReadIds(new Set([...readNotificationIds, n.id]));
    setShowNotifications(false);
    if (n.target === 'rewards') { goRewards(); return; }
    if (n.storeId) setStoreFilter(n.storeId);
    if (n.orderView) setOrderView(n.orderView);
    setTab(n.target);
    if (n.orderId) {
      window.setTimeout(() => document.getElementById(`order-${n.orderId}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    } else window.scrollTo({ top: 0, behavior: 'auto' });
    if (n.target === 'home') scrollToFirstProduct();
  }

  // 逾時未取自動取消：消費者端打開就觸發自己的訂單（後台沒開也成立），取消後通知自然出現
  const expireRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!supabase || !profile) return;
    const overdue = orders.filter((o) => isActiveOrder(o.status)
      && orderPickupInfo(o, storeById[o.store_id], products).state === 'after'
      && !expireRef.current.has(o.id));
    if (overdue.length === 0) return;
    overdue.forEach((o) => expireRef.current.add(o.id));
    void (async () => {
      for (const o of overdue) await supabase.rpc('expire_no_show_order', { p_order_id: o.id });
      await data.refresh();
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, products, storeById, profile, tick]);

  // 取餐瀏覽器通知（依設定提醒時間；頁面保持開啟時才會跳；每筆訂單每個提醒時間只提醒一次）
  const notifiedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? '[]') as string[];
      notifiedRef.current = new Set(saved);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    if (!settings.notifyPickup || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    for (const { order, store, pk } of upcoming) {
      const notifyId = `${order.id}-${settings.pickupReminderMinutes}`;
      if (notifiedRef.current.has(notifyId)) continue;
      try {
        new Notification('L咖啡廳惜食・快到取餐時間了', {
          body: `${storeShortName(store.name)} ${pk.shortLabel}，記得帶手機出示 QR Code 喔。`,
          tag: `lcafe-pickup-${order.id}`,
        });
      } catch { /* 部分瀏覽器需 service worker，失敗就靠頁面內提醒 */ }
      notifiedRef.current.add(notifyId);
      try {
        localStorage.setItem(NOTIFIED_KEY, JSON.stringify([...notifiedRef.current].slice(-50)));
      } catch { /* ignore */ }
    }
    // upcoming 每分鐘 tick 會重算；依賴 orders/stores 即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.notifyPickup, settings.pickupReminderMinutes, orders, stores, tick]);

  async function toggleNotificationSetting(key: 'notifyOrders' | 'notifyPickup' | 'notifyRewards', on: boolean) {
    updateSettings({ [key]: on } as Partial<AppSettings>);
    if (key !== 'notifyPickup') return;
    try { localStorage.setItem(NOTIFY_KEY, on ? '1' : '0'); } catch { /* ignore */ }
    if (on && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      const perm = await Notification.requestPermission();
      setNotifyPerm(perm);
      if (perm !== 'granted') {
        setNotice('瀏覽器沒有允許通知，還是會有頁面內的取餐提醒；想收到通知請到瀏覽器設定開啟。');
      }
    } else if (typeof Notification !== 'undefined') {
      setNotifyPerm(Notification.permission);
    }
  }

  function addToCart(p: Product, qty = 1): boolean {
    const range = productPickupRange(p, storeById[p.store_id]);
    if (!range.visibleNow) {
      showToast(`「${p.name}」${range.reason === 'before-window' ? '剩食時段還沒開始，現在不能下單' : range.reason === 'too-early' ? '保存期限早於剩食時段開始，賣不了' : range.reason === 'expired' ? '已過保存時限，不能下單' : '剩食時段已結束，已下架不能下單'}`);
      return false;
    }
    if (p.stock <= 0) { showToast(`「${p.name}」已賣完`); return false; }
    if (cartStore && cartStore !== p.store_id) {
      showToast('一次只能訂同一家門市，請先清空購物車');
      return false;
    }
    setNotice('');
    const added = Math.max(0, Math.min(qty, p.stock - (cart[p.id] ?? 0)));
    if (added <= 0) { showToast(`「${p.name}」購物車已達庫存上限`); return false; }
    setCart((c) => ({ ...c, [p.id]: Math.min((c[p.id] ?? 0) + qty, p.stock) }));
    showToast(`✓ 已加入購物車：${p.name} × ${added}`);
    return true;
  }

  type StockConflictInfo = {
    kind?: string; product_id?: string; name?: string;
    remaining?: number; requested?: number;
  };

  function parseStockConflict(message: string): StockConflictInfo | null {
    const marker = 'STOCK_CONFLICT:';
    const at = message.indexOf(marker);
    if (at < 0) return null;
    try {
      return JSON.parse(message.slice(at + marker.length)) as StockConflictInfo;
    } catch { return {}; }
  }

  // 下單前/失敗後向後端重抓購物車商品的最新庫存，並把購物車調到買得到的數量。
  // 回傳 true=可繼續；false=已售罄或不足，已顯示明顯提示並更新購物車。
  async function reconcileCartStock(info?: StockConflictInfo | null): Promise<boolean> {
    if (!supabase || cartItems.length === 0) return true;
    const ids = cartItems.map((x) => x.product.id);
    const { data: latestRows, error } = await withTimeout(supabase.from('products')
      .select('*')
      .in('id', ids));
    if (error || !latestRows) {
      // 查不到最新庫存時不先擋，place_order 的原子鎖列仍是最後把關。
      if (!info) return true;
    }
    const latest = new Map(((latestRows ?? []) as Product[]).map((row) => [row.id, row]));
    const adjustments: { name: string; remaining: number; requested: number }[] = [];
    const nextCart = { ...cart };
    for (const { product, qty } of cartItems) {
      const row = latest.get(product.id);
      const remaining = row && row.store_id === cartStore && purchasable(row)
        ? Math.max(0, row.stock) : 0;
      if (qty > remaining) {
        adjustments.push({ name: row?.name ?? product.name, remaining, requested: qty });
        nextCart[product.id] = remaining;
      }
    }
    if (info?.product_id && !adjustments.some((x) => x.name === info.name)) {
      const item = cartItems.find((x) => x.product.id === info.product_id);
      if (item) {
        const remaining = Math.max(0, info.remaining ?? 0);
        adjustments.push({ name: info.name ?? item.product.name, remaining, requested: info.requested ?? item.qty });
        nextCart[item.product.id] = Math.min(nextCart[item.product.id] ?? item.qty, remaining);
      }
    }
    if (adjustments.length === 0 && !info) return true;
    if (adjustments.length === 0) return true;
    setCart(nextCart);
    setCouponId('');
    setPaying(null);
    setShowCheckout(true);
    setCheckoutStep(1);
    setCheckoutError('');
    const first = adjustments[0];
    const names = adjustments.map((x) => x.remaining <= 0
      ? `「${x.name}」已售罄`
      : `「${x.name}」只剩 ${x.remaining} 份`).join('、');
    setStockConflict({
      title: first.remaining <= 0
        ? `此商品已售罄：「${first.name}」`
        : `「${first.name}」只剩 ${first.remaining} 份`,
      detail: `${names}。購物車已更新，訂單未成立、未扣款。`,
      storeId: cartStore,
      remaining: first.remaining,
    });
    void data.refresh({ scope: 'products' });
    return false;
  }

  function browseSameStore() {
    const storeId = stockConflict?.storeId ?? cartStore;
    setStockConflict(null);
    setCheckoutError('');
    setShowCheckout(false);
    setPaying(null);
    setCategory('全部');
    setQuery('');
    if (storeId) setStoreFilter(storeId);
    setTab('home');
    scrollToFirstProduct();
  }

  async function checkout() {
    if (!supabase || cartItems.length === 0 || checkoutBusyRef.current) return;
    if (cartCrossStore) {
      setCheckoutError('一次只能訂同一家門市，請先移除其他門市商品。');
      setCheckoutStep(1);
      return;
    }
    if (cartUnavailable.length > 0) {
      setCheckoutError(`「${cartUnavailable[0].product.name}」已賣完、已過保存期限或今日取餐時間已過，請先移除再結帳。`);
      return;
    }
    if (cartShortages.length > 0) {
      const x = cartShortages[0];
      setStockConflict({
        title: x.product.stock <= 0
          ? `此商品已售罄：「${x.product.name}」`
          : `「${x.product.name}」只剩 ${x.product.stock} 份`,
        detail: '購物車數量超過目前庫存，請調整後再結帳。訂單未成立、未扣款。',
        storeId: cartStore, remaining: x.product.stock,
      });
      setCheckoutStep(1);
      return;
    }
    if (!effectivePickup) {
      setCheckoutError(pickupAt ? '原選取餐時間已過，請重新選一個時間。' : checkoutPickup?.note || '沒有可選的取餐時間，請調整購物車後再試。');
      return;
    }
    if (!profile) { setShowAuth(true); return; }
    setStockConflict(null);
    // 進付款畫面前先確認最新庫存，避免已售罄還跳付款；最後仍由後端原子檢查。
    checkoutBusyRef.current = true;
    setBusy(true);
    const stockOk = await reconcileCartStock();
    checkoutBusyRef.current = false;
    setBusy(false);
    if (!stockOk) return;
    if (isOnlinePayment(paymentMethod)) {
      const store = cartStore ? storeById[cartStore] : undefined;
      setCheckoutError('');
      setPaying({
        method: paymentMethod, amount: payable, count: cartCount,
        storeName: storeShortName(store?.name) || '門市',
        pickupLabel, pickupAtIso: effectivePickup.iso,
        itemsLabel: cartItems.map((x) => `${x.product.name} × ${x.qty}`).join('、'),
        note: orderNote.trim(),
        phase: 'confirm',
      });
      return;
    }
    await placeOrder(false);
  }

  async function confirmOnlinePay() {
    if (!paying || paying.phase === 'processing' || checkoutBusyRef.current) return;
    // 按下確認付款的當下再查一次；若最後一份剛被買走，不進付款處理、不扣款。
    checkoutBusyRef.current = true;
    setBusy(true);
    const stockOk = await reconcileCartStock();
    checkoutBusyRef.current = false;
    setBusy(false);
    if (!stockOk) return;
    if (new Date(paying.pickupAtIso).getTime() < Date.now()
      || !checkoutPickup?.availableOptions.some((o) => o.iso === paying.pickupAtIso)) {
      setPaying(null); setShowCheckout(true); setCheckoutStep(2);
      setCheckoutError('原選取餐時間已過，請重新選一個時間。訂單未成立、未扣款。');
      return;
    }
    setPaying({ ...paying, phase: 'processing' });
    await new Promise((r) => window.setTimeout(r, 1000)); // 模擬付款處理中
    await placeOrder(true);
  }

  async function placeOrder(fromOnlinePay: boolean) {
    if (!supabase || cartItems.length === 0 || !effectivePickup || cartCrossStore || checkoutBusyRef.current) return;
    checkoutBusyRef.current = true;
    setBusy(true);
    setNotice('');
    setCheckoutError('');
    setStockConflict(null);
    const items = cartItems.map((x) => ({ product_id: x.product.id, qty: x.qty }));
    const { data: result, error } = await supabase.rpc('place_order', {
      p_store_id: cartStore, p_items: items, p_coupon_id: selectedCoupon?.id ?? null,
      p_payment_method: paymentMethod, p_pickup_at: fromOnlinePay && paying ? paying.pickupAtIso : effectivePickup.iso,
      p_note: orderNote.trim(),
    });
    checkoutBusyRef.current = false;
    setBusy(false);
    if (error) {
      const conflict = parseStockConflict(error.message);
      if (conflict || /庫存不足|已下架|已售罄|已賣完/.test(error.message)) {
        const reconciled = await reconcileCartStock(conflict);
        if (!reconciled) return;
      }
      setPaying(null);
      setShowCheckout(true);
      const oldRpc = /p_pickup_at|p_note|p_payment_method|place_order|schema cache/i.test(error.message);
      setCheckoutError(oldRpc
        ? '下單失敗：後端尚未更新，請先在 Supabase 跑最新 upgrade-all.sql。訂單未成立、未扣款。'
        : fromOnlinePay
          ? `下單失敗：${error.message}。訂單未成立、未扣款，請調整購物車後再試。`
          : `下單失敗：${error.message}。訂單未成立。`);
      return;
    }
    const order = Array.isArray(result) ? result[0] : result;
    setCart({});
    setCouponId('');
    setPickupAt('');
    setCheckoutStep(1);
    setDetail(null);
    setShowCheckout(false);
    setPaying(null);
    setOrderNote('');
    await data.refresh();
    setSuccessOrder({
      id: order?.id ?? '',
      orderNo: order?.order_no ?? '',
      pickupCode: order?.pickup_code ?? '',
      pickupLabel,
      itemsLabel: cartItems.map((x) => `${x.product.name} × ${x.qty}`).join('、'),
      discount, points: cartCount * POINTS_PER_PORTION,
      paymentMethod, paymentSaved: true, pickupSaved: true, note: orderNote.trim(),
    });
  }

  async function redeemCoupon(option: { points: number; amount: number } = { points: POINTS_PER_COUPON, amount: COUPON_AMOUNT }, fromCheckout = false) {
    if (!supabase || redeemBusy) return;
    if (!profile) { setShowAuth(true); return; }
    setRedeemBusy(true);
    let { data: redeemed, error } = await supabase.rpc('redeem_coupon', {
      p_points: option.points, p_amount: option.amount,
    });
    if (error && option.points === POINTS_PER_COUPON
      && /redeem_coupon|function|schema cache|p_points/i.test(error.message)) {
      // add-rewards.sql 還沒跑：退回舊版 50 點換 NT$20
      ({ data: redeemed, error } = await supabase.rpc('redeem_coupon'));
    }
    setRedeemBusy(false);
    const say = (msg: string) => { if (fromCheckout) setCouponMsg(msg); else setNotice(msg); };
    if (error) {
      say(/redeem_coupon|function|schema cache|p_points/i.test(error.message)
        ? '集點功能尚未開通：請先在 Supabase 執行 supabase/add-points.sql 與 supabase/add-rewards.sql。'
        : `兌換失敗：${error.message}`);
      return;
    }
    await data.refresh();
    const redeemedRow = (Array.isArray(redeemed) ? redeemed[0] : redeemed) as
      { id?: string; balance?: number } | null;
    const newId = redeemedRow?.id;
    const balanceText = typeof redeemedRow?.balance === 'number'
      ? `餘額 ${redeemedRow.balance} 點。` : '';
    if (fromCheckout && newId) setCouponId(newId);
    say(fromCheckout
      ? `兌換成功！已用 ${option.points} 點換到 NT$${option.amount} 折價券並自動套用。${balanceText}`
      : `兌換成功！已用 ${option.points} 點換到 NT$${option.amount} 折價券，結帳時可選用。${balanceText}`);
  }

  const [claimBusy, setClaimBusy] = useState('');
  async function claimTask(task: WeeklyTask) {
    if (!supabase || claimBusy) return;
    if (!profile) { setShowAuth(true); return; }
    setClaimBusy(task.key);
    const { data: claimed, error } = await supabase.rpc('claim_weekly_task', { p_task_key: task.key });
    setClaimBusy('');
    if (error) {
      setNotice(/claim_weekly_task|function|schema cache/i.test(error.message)
        ? '任務獎勵尚未開通：請先在 Supabase 執行 supabase/add-rewards.sql。'
        : `領取失敗：${error.message}`);
      return;
    }
    await data.refresh();
    // 只跳短暫 toast，不留常駐提示橫幅，避免「完成任務 +N」一直顯示
    const claimedRow = (Array.isArray(claimed) ? claimed[0] : claimed) as
      { balance?: number } | null;
    showToast(typeof claimedRow?.balance === 'number'
      ? `✓ 任務完成，+${task.reward} 點・餘額 ${claimedRow.balance} 點`
      : `✓ 任務完成，+${task.reward} 點`);
  }

  // 頂欄點數膠囊 → 跳到惜食頁集點區
  const rewardsRef = useRef<HTMLElement | null>(null);
  const [scrollToRewards, setScrollToRewards] = useState(false);
  useEffect(() => {
    if (tab === 'impact' && scrollToRewards) {
      setScrollToRewards(false);
      window.setTimeout(() => rewardsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    }
  }, [tab, scrollToRewards]);
  function goRewards() { setTab('impact'); setScrollToRewards(true); }

  async function cancelOrder(o: Order) {
    if (!supabase) return;
    const { error } = await supabase.rpc('cancel_order', { p_order_id: o.id, p_reason: null });
    setNotice(error
      ? (/p_reason|function.*cancel_order|schema cache/i.test(error.message)
        ? '取消失敗：請先在 Supabase 跑最新 upgrade-all.sql，退款通知才能正確送出'
        : `取消失敗：${error.message}`)
      : isOnlinePayment(o.payment_method)
        ? `訂單已取消。退款通知：${paymentLabel(o.payment_method)} ${nt(o.total)} 費用會退回原付款管道${(o.discount_amount ?? 0) > 0 ? '，折價券也已退回' : ''}。`
        : `訂單已取消，份數已加回${(o.discount_amount ?? 0) > 0 ? '，折價券也已退回' : ''}。`);
    await data.refresh();
  }

  const loginGuide = (title: string, sub: string) => (
    <div className="empty-note">
      <div className="big">{title}</div>
      <p>{sub}</p>
      <button style={{ marginTop: 14 }} onClick={() => setShowAuth(true)}>登入／註冊</button>
    </div>
  );

  return (
    <div className="cust-app">
      <header className="cust-topbar">
        <div className="inner">
          <div className="brand">
            <BrandMark />
            <div>
              <div className="brand-name">L咖啡廳惜食</div>
              <div className="brand-sub">訂購惜食餐點</div>
            </div>
          </div>
          <span className="topbar-pills">
            {profile && (
              <button className="points-capsule" aria-label={`可用點數 ${points} 點，看集點獎勵`}
                onClick={goRewards}><DoodleIcon name="pointcoin" size={20} /> {points}</button>
            )}
            {profile && (
              <button className="bell-btn"
                aria-label={unreadCount > 0 ? `通知中心，${unreadCount} 則未讀` : '通知中心'}
                onClick={() => setShowNotifications(true)}>
                <BellIcon size={20} />
                {unreadCount > 0 && (
                  <span className="bell-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>
                )}
              </button>
            )}
            {!profile && (
              <button className="brown topbar-btn" onClick={() => setShowAuth(true)}>登入／註冊</button>
            )}
          </span>
        </div>
      </header>

      {tab === 'home' && (
        <>
          <div className="hero-wrap">
            <section className="hero">
              <div>
                <h1>今天的好食物，別讓它被丟掉。</h1>
                <p>打烊前 5 小時到前 1 小時，自選取餐。</p>
                <p>提醒：都是今日剩食，只賣今天。</p>
                <div className="hero-stats">
                  <span>{taipeiDateLabel()}</span>
                  {!profile && <button className="hero-login" onClick={() => setShowAuth(true)}>登入下單</button>}
                </div>
              </div>
              <div className="hero-art" aria-hidden="true"><img src="/images/set-cafe.png" alt="" /></div>
            </section>
          </div>

          <div className="sticky-bar">
            <div className="inner">
              <div className="search-row">
                <div className="search-box">
                  <SearchIcon size={16} />
                  <input placeholder="搜尋商品…" value={query}
                    onChange={(e) => setQuery(e.target.value)} aria-label="搜尋商品" />
                </div>
                <StoreSearchSelect stores={stores} value={storeFilter} allowAll nearby={effectiveNearby}
                  onChange={(v) => { setStoreFilter(v); scrollToFirstProduct(); }} />
              </div>
              <div className="chips">
                {['全部', ...CATEGORIES].map((c) => (
                  <button key={c} className={`chip ${category === c ? 'on' : ''}`} onClick={() => { setCategory(c); scrollToFirstProduct(); }}>{c}</button>
                ))}
              </div>
            </div>
          </div>

          <main className="container">
            {data.loadError && visible.length > 0 && <LoadErrorBanner message={data.loadError} retrying={data.retrying} onRetry={() => data.refresh({ manual: true })} />}
            {notice && <div className="alert-banner">{notice}</div>}
            {upcoming.length > 0 && (
              <div className="pickup-reminder" role="status">
                <BellIcon size={18} />
                <span>
                  快到取餐時間了：{storeShortName(upcoming[0].store.name)}
                  {upcoming[0].pk.shortLabel}・{upcoming[0].pk.countdownLabel}，
                  到店出示 QR Code
                </span>
                <button className="ghost" onClick={() => { setOrderView('active'); setTab('orders'); }}>看訂單</button>
              </div>
            )}
            {data.retrying && visible.length === 0 ? (
              <div className="product-list-anchor" ref={productListRef}>
                {data.loadError && <LoadErrorBanner message={data.loadError} retrying={data.retrying} onRetry={() => data.refresh({ manual: true })} />}
                <LoadingSkeleton rows={4} label="重試載入商品中" />
              </div>
            ) : data.loadError && visible.length === 0 ? (
              <div className="empty-note product-list-anchor" ref={productListRef}>
                <div className="big">資料載入失敗</div>
                <p>{data.loadError}</p>
                <RetryButton className="" retrying={data.retrying} style={{ marginTop: 14 }}
                  onRetry={() => data.refresh({ manual: true })} />
              </div>
            ) : data.loading ? (
              <LoadingSkeleton rows={4} label="載入商品中" />
            ) : visible.length === 0 ? (
              <div className="empty-note product-list-anchor" ref={productListRef}>
                <div className="big">{storeFilter !== 'all' ? '今日尚無惜食商品' : '目前沒有符合的商品'}</div>
                <p>{storeFilter !== 'all' ? '目前不在這家門市的剩食時段，或今天還沒有上架惜食，晚一點再來看看。' : '目前不在剩食時段，或可購買的惜食都賣完、過保存時限了，晚一點再來看看。'}</p>
              </div>
            ) : (
              <>
                <div className="spread section-title product-list-anchor" ref={productListRef}>
                  <h2>今天的惜食</h2>
                  <span className="muted">共 {visible.length} 項・{visible.reduce((n, x) => n + x.stock, 0)} 份</span>
                </div>
                <div className="grid">
                  {visible.map((p) => {
                    const store = storeById[p.store_id];
                    const range = productPickupRange(p, store);
                    const pk = range.info;
                    const discountFold = p.original_price > 0 && p.rescue_price < p.original_price
                      ? Math.round((p.rescue_price / p.original_price) * 100) / 10 : 0;
                    const inCart = cart[p.id] ?? 0;
                    return (
                      <article key={p.id} className="product product-clickable" role="button" tabIndex={0}
                        aria-label={`看 ${p.name} 詳情，點進去加入購物車`}
                        onClick={(e) => {
                          if (Date.now() < suppressCardClickUntil.current) return;
                          if ((e.target as HTMLElement).closest('button, a, select, input')) return;
                          setDetail(p);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetail(p); }
                        }}>
                        <div className="thumb">
                          <ProductIllustration name={p.name} category={p.category} />
                          {discountFold > 0 && <span className="discount-badge">{discountFold}折</span>}
                          {inCart > 0 && <span className="in-cart-badge">購物車已有 {inCart} 份</span>}
                        </div>
                        <div className="product-body">
                          <div className="spread" style={{ alignItems: 'flex-start' }}>
                            <span className="product-name">{p.name}</span>
                            <span style={{ textAlign: 'right', flex: '0 0 auto' }}>
                              <span className="price">{nt(p.rescue_price)}</span>
                              <span className="was">{nt(p.original_price)}</span>
                            </span>
                          </div>
                          <div className="product-meta">
                            <span className="line"><StoreIcon />{storeShortName(store?.name)}</span>
                            <span className="line"><ExpiryPill product={p} store={store} /></span>
                            {listedAtLabel(p) && <span className="line listed-at">{listedAtLabel(p)}</span>}
                          </div>
                          <div className="detail-hint">
                            <span>{p.stock <= 3 ? `只剩 ${p.stock} 份` : `還剩 ${p.stock} 份`}</span>
                            <span className="detail-hint-go">看詳情・成分過敏原 ›</span>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}

          </main>

        </>
      )}

      {tab === 'map' && (
        <main className="container">
          <h2 style={{ margin: '16px 0 4px', fontSize: 22 }}>門市地圖</h2>
          <p className="muted">全台 {stores.length} 家門市{settings.locationPriority && nearby.location ? '，已依距離排序' : '，點附近門市依距離排序'}。</p>
          {notice && <div className="alert-banner">{notice}</div>}
          <div className="store-map-nearby">
            <NearbyButton status={effectiveNearby.status} onLocate={() => { setMapCity('all'); setMapQuery(''); setMapLimit(30); effectiveNearby.locate(); }} />
            {settings.locationPriority && nearbyStatusMessage(nearby.status) && <p className="muted nearby-msg">{nearbyStatusMessage(nearby.status)}</p>}
          </div>
          <div className="store-map-tools">
            <select value={mapCity} aria-label="縣市篩選"
              onChange={(e) => { setMapCity(e.target.value); setMapLimit(30); }}>
              <option value="all">全部縣市</option>
              {[...new Set(stores.map(storeCity))].sort((a, b) => a.localeCompare(b, 'zh-Hant'))
                .map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input placeholder="搜尋分店或地址…" value={mapQuery} aria-label="搜尋門市"
              onChange={(e) => { setMapQuery(e.target.value); setMapLimit(30); }} />
          </div>
          {data.retrying && stores.length === 0 && <LoadingSkeleton rows={3} label="重試載入門市中" />}
          <div className="store-list">
            {sortStoresByDistance(filterStores(stores, mapCity, mapQuery), effectiveNearby.location).slice(0, mapLimit).map(({ store: s, km, approximate }) => {
              const pk = pickupInfo(s.closing_time);
              const storeProducts = onShelf.filter((p) => p.store_id === s.id);
              const portions = storeProducts.reduce((n, p) => n + p.stock, 0);
              const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${storeShortName(s.name)} ${s.address}`)}`;
              return (
                <article key={s.id} className="card store-card">
                  <div className="spread">
                    <strong className="serif" style={{ fontSize: 19 }}>{storeShortName(s.name)}{km !== null && <em className="store-distance">{formatDistance(km, approximate)}</em>}</strong>
                  </div>
                  <p className="store-line"><MapPinIcon size={16} />{s.address || '地址請洽門市'}</p>
                  <p className="store-line"><ClockIcon size={16} />剩食取餐 {pk.windowLabel} 自選時間</p>
                  <p className="store-line"><LeafIcon size={16} />{storeProducts.length ? `今日惜食 ${storeProducts.length} 項・${portions} 份` : pk.state === 'before' ? '剩食時段尚未開始' : pk.state === 'after' ? '今日剩食時段已結束' : '目前尚無惜食商品'}</p>
                  <div className="row" style={{ marginTop: 12 }}>
                    <button onClick={() => { setStoreFilter(s.id); setTab('home'); scrollToFirstProduct(); }}>看這家商品</button>
                    <a className="btn-link ghost-link" href={mapsUrl} target="_blank" rel="noreferrer">
                      <MapPinIcon size={16} />導航
                    </a>
                  </div>
                </article>
              );
            })}
            {stores.length === 0 && (data.loadError
              ? <LoadErrorBanner message={data.loadError} retrying={data.retrying} onRetry={() => data.refresh({ manual: true })} />
              : <p className="muted" style={{ marginTop: 16 }}>門市資料載入中…</p>)}
            {stores.length > 0 && filterStores(stores, mapCity, mapQuery).length === 0 &&
              <p className="muted" style={{ marginTop: 16 }}>找不到門市，換個縣市或關鍵字試試。</p>}
          </div>
          {filterStores(stores, mapCity, mapQuery).length > mapLimit && (
            <button className="ghost store-more-btn" onClick={() => setMapLimit(mapLimit + 30)}>
              顯示更多門市（還有 {filterStores(stores, mapCity, mapQuery).length - mapLimit} 家）
            </button>
          )}
        </main>
      )}

      {tab === 'orders' && (
        <main className="container">
          <h2 style={{ margin: '16px 0 12px', fontSize: 22 }}>我的訂單</h2>
          {profile && orders.length > 0 && (
            <div className="order-view-tabs" role="tablist" aria-label="訂單分類">
              <button type="button" role="tab" aria-selected={orderView === 'active'}
                className={orderView === 'active' ? 'on' : ''} onClick={() => setOrderView('active')}>
                正在進行<span className="order-view-count">{activeOrders.length}</span>
              </button>
              <button type="button" role="tab" aria-selected={orderView === 'past'}
                className={orderView === 'past' ? 'on' : ''} onClick={() => setOrderView('past')}>
                已完成／過去訂單<span className="order-view-count">{pastOrders.length}</span>
              </button>
            </div>
          )}
          {data.loadError && <LoadErrorBanner message={data.loadError} retrying={data.retrying} onRetry={() => data.refresh({ manual: true })} />}
          {notice && <div className="alert-banner">{notice}</div>}
          {data.retrying && orders.length === 0 && <LoadingSkeleton rows={3} label="重試載入訂單中" />}
          {!profile ? loginGuide('登入後就能看訂單', '訂單和取貨 QR Code 都會綁在你的帳號裡。')
            : orders.length === 0 ? (
              <div className="empty-note">
                <div className="big">還沒有訂單</div>
                <p>去逛逛今日惜食，把好食物帶回家。</p>
                <button style={{ marginTop: 14 }} onClick={() => setTab('home')}>逛惜食</button>
              </div>
            ) : visibleOrders.length === 0 ? (
              <div className="empty-note">
                <div className="big">{orderView === 'active' ? '沒有正在進行的訂單' : '還沒有過去訂單'}</div>
                <p>{orderView === 'active' ? '下單後，待確認與可取貨的訂單會出現在這裡。' : '完成取貨或取消的訂單會收在這裡。'}</p>
                {orderView === 'active'
                  ? <button style={{ marginTop: 14 }} onClick={() => setTab('home')}>逛惜食</button>
                  : <button style={{ marginTop: 14 }} onClick={() => setOrderView('active')}>看正在進行</button>}
              </div>
            ) : visibleOrders.map((o) => {
              const store = storeById[o.store_id];
              const pk = orderPickupInfo(o, store, products);
              const soon = isActiveOrder(o.status)
                && minutesUntilPickupWindow(pk) <= settings.pickupReminderMinutes && pk.state !== 'after';
              return (
                <article key={o.id} id={`order-${o.id}`} className={`card ${soon ? 'order-soon' : ''}`} style={{ marginBottom: 12 }}>
                  <div className="spread">
                    <strong className="serif">{o.order_no}</strong>
                    <span className={`badge ${o.status === 'cancelled' ? 'gray' : effectiveStatus(o.status) === 'ready' ? '' : o.status === 'completed' ? 'done' : 'warn'}`}>
                      {o.status === 'cancelled' && o.cancelled_by === 'merchant' ? '商家已取消'
                        : o.status === 'cancelled' && o.cancelled_by === 'customer' ? '你已取消'
                        : STATUS_LABEL[effectiveStatus(o.status)]}
                    </span>
                  </div>
                  <p className="muted" style={{ marginTop: 4 }}>{storeShortName(store?.name)}・{new Date(o.created_at).toLocaleString('zh-TW')}</p>
                  {(o.order_items ?? []).map((it) => (
                    <div key={it.id} className="spread" style={{ marginTop: 6 }}>
                      <span>{it.name_snapshot} × {it.qty}</span><span>{nt(it.price * it.qty)}</span>
                    </div>
                  ))}
                  {(o.discount_amount ?? 0) > 0 && (
                    <div className="spread" style={{ marginTop: 6 }}>
                      <span>折價券</span><span className="coupon-off">−{nt(o.discount_amount ?? 0)}</span>
                    </div>
                  )}
                  <div className="spread" style={{ marginTop: 10 }}>
                    <span>合計 <strong>{nt(o.total)}</strong></span>
                    <span className={`pickup ${pk.urgent ? 'urgent' : pk.state === 'during' ? 'now' : ''}`}>
                      {pk.shortLabel}・{pk.countdownLabel}
                    </span>
                  </div>
                  {o.status === 'pending' && (
                    <p className="pickup soon" style={{ marginTop: 10 }}>等待店家確認，確認後這裡會出現取貨 QR Code。</p>
                  )}
                  {effectiveStatus(o.status) === 'ready' && (
                    <div className="order-qr">
                      {o.pickup_code ? <>
                        <PickupQrCode orderId={o.id} pickupCode={o.pickup_code} size={176} />
                        <span>到店出示 QR Code 掃描取貨</span>
                        <BackupPickupCode pickupCode={o.pickup_code} />
                      </> : <span>取貨碼尚未產生，請洽門市。</span>}
                    </div>
                  )}
                  <p className="muted" style={{ marginTop: 4 }}>
                    付款：{paymentLabel(o.payment_method)}・{paymentStatusLabel(o.payment_method, o.payment_status)}
                  </p>
                  {o.status === 'cancelled' && o.cancelled_by && (
                    <div className="cancelled-order-note" role="status">
                      <strong>{(o.cancellation_reason ?? '').includes('逾時未取') ? '逾時未取餐・訂單已取消' : o.cancelled_by === 'merchant' ? '商家已取消' : '你已取消'}</strong>
                      {o.cancelled_by === 'merchant' && !(o.cancellation_reason ?? '').includes('逾時未取') && <span>原因：{o.cancellation_reason?.trim() || '門市未填寫'}</span>}
                      {cancellationDetails(o).map((line) => <span key={line}>{line}</span>)}
                    </div>
                  )}
                  {o.note && <p className="muted" style={{ marginTop: 4 }}>備註：{o.note}</p>}
                  {(o.points_earned ?? 0) > 0 && (
                    <p className="muted" style={{ marginTop: 4 }}>完成取貨已得 {o.points_earned} 點</p>
                  )}
                  <OrderTimeline order={o} />
                  {o.status === 'pending' && (
                    <button className="ghost" style={{ marginTop: 12 }} onClick={() => setCancelTarget(o)}>取消訂單</button>
                  )}
                </article>
              );
            })}
        </main>
      )}

      {tab === 'impact' && (
        <main className="container">
          <h2 style={{ margin: '16px 0 4px', fontSize: 22 }}>我的惜食</h2>
          <p className="muted">這是你自己的紀錄，只算完成取貨的餐點。</p>
          {notice && <div className="alert-banner">{notice}</div>}
          {!profile && loginGuide('登入後看你的惜食成果', '成果只算你自己拯救的餐點，還能集點換折價券。下面先給你看完成後會長什麼樣。')}
          <WeeklyTasksSection profile={profile} tasks={weeklyTasks(orders, taskClaims)}
            rewardsReady={rewardsReady} claimBusy={claimBusy}
            onLogin={() => setShowAuth(true)} onClaim={claimTask} />
          <ImpactSections
            orders={profile ? myCompleted : []}
            impact={profile ? impact : impactFromOrders([])}
            moneySaved={profile ? moneySaved : 0}
            coupons={profile ? coupons : []}
          />
          <section ref={rewardsRef} className="rewards-anchor" aria-label="集點獎勵">
            <RewardsSections
              profile={profile} points={points} lifetimePoints={lifetimePoints}
              rewardsReady={rewardsReady} coupons={coupons} redeemBusy={redeemBusy}
              onLogin={() => setShowAuth(true)}
              onRedeem={(opt) => setConfirmRedeem(opt)}
            />
          </section>
        </main>
      )}


      {tab === 'me' && (
        <main className="container">
          <h2 style={{ margin: '16px 0 12px', fontSize: 22 }}>我的</h2>
          {notice && <div className="alert-banner">{notice}</div>}
          {profile ? (
            <>
              <section className="card">
                <div className="spread">
                  <div>
                    <div className="serif" style={{ fontSize: 20 }}>{profile.name}</div>
                    <div className="muted">{profile.phone}</div>
                  </div>
                  <span className="points-balance"><DoodleIcon name="pointcoin" size={22} /> {points} 點</span>
                </div>
                <div className="me-rewards-row">
                  <span><DoodleIcon name={pointsLevel(lifetimePoints).icon} size={20} /> {pointsLevel(lifetimePoints).name}等級</span>
                  <span>累計獲得 {lifetimePoints} 點</span>
                  <span>可用折價券 {availableCoupons.length} 張</span>
                  <button className="ghost" onClick={goRewards}>集點獎勵</button>
                </div>
                <div className="row" style={{ marginTop: 14 }}>
                  <button className="ghost" onClick={() => { setOrderView('active'); setTab('orders'); }}>我的訂單</button>
                  <button className="ghost" onClick={() => setTab('impact')}>惜食與集點</button>
                  <button className="ghost" onClick={() => supabase?.auth.signOut()}>登出</button>
                </div>
              </section>
              <ProfileSettings profile={profile} onSaved={async () => { await data.refresh(); showToast('✓ 個人資料已更新'); }} />
              <SettingsSections settings={settings} notifyPerm={notifyPerm}
                locationStatus={nearby.status} locationMsg={locationMsg}
                onToggleLocation={toggleLocationPriority}
                onToggleNotification={toggleNotificationSetting}
                onReminderMinutes={(m) => updateSettings({ pickupReminderMinutes: m })} />
            </>
          ) : (
            <>
              {loginGuide('登入後管理你的帳號', '訂單、取貨 QR Code、惜食成果與集點都會綁在帳號裡。')}
              <SettingsSections settings={settings} notifyPerm={notifyPerm}
                locationStatus={nearby.status} locationMsg={locationMsg}
                onToggleLocation={toggleLocationPriority}
                onToggleNotification={toggleNotificationSetting}
                onReminderMinutes={(m) => updateSettings({ pickupReminderMinutes: m })} />
            </>
          )}
        </main>
      )}

      {cartItems.length > 0 && !showCheckout && !successOrder && (
        <button key={`${cartCount}-${payable}`} className="cart-bar cart-bar-pop"
          onClick={(e) => { e.stopPropagation(); setCheckoutError(''); setCheckoutStep(1); setShowCheckout(true); }}>
          <span><CartIcon size={18} /> {cartCount} 份・{nt(payable)}</span>
          <span>查看購物車・結帳 →</span>
        </button>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
      <nav className="bottom-nav" aria-label="消費者主導覽">
        {NAV.map((n) => (
          <button key={n.id} className={`bottom-nav-item ${tab === n.id ? 'on' : ''}`}
            aria-current={tab === n.id ? 'page' : undefined}
            onClick={() => { setTab(n.id); window.scrollTo({ top: 0, behavior: 'auto' }); }}>
            <span className="bottom-nav-icon">{n.icon(22)}</span>
            <span className="bottom-nav-label">{n.label}</span>
            {n.id === 'orders' && activeOrders.length > 0 && (
              <span className="bottom-nav-badge">{activeOrders.length}</span>
            )}
          </button>
        ))}
      </nav>

      {showNotifications && (
        <div className="modal-back" onClick={() => setShowNotifications(false)}>
          <div className="modal notif-modal" role="dialog" aria-modal="true" aria-label="通知中心"
            onClick={(e) => e.stopPropagation()}>
            <button className="close-x" aria-label="關閉通知中心"
              onClick={() => setShowNotifications(false)}>✕</button>
            <div className="spread" style={{ paddingRight: 52 }}>
              <h2>通知</h2>
              {unreadCount > 0 && (
                <button className="ghost" onClick={() =>
                  saveReadIds(new Set([...readNotificationIds, ...notifications.map((n) => n.id)]))}>
                  全部已讀
                </button>
              )}
            </div>
            {notifications.length === 0 ? (
              <div className="empty-note">
                <div className="big">目前沒有通知</div>
                
              </div>
            ) : (
              <div className="notif-list">
                {notifications.map((n) => {
                  const unread = !readNotificationIds.has(n.id);
                  return (
                    <button key={n.id} className={`notif-item ${unread ? 'unread' : ''}`}
                      onClick={() => openNotification(n)}>
                      <span className="notif-icon" aria-hidden="true"><DoodleIcon name={n.icon} size={24} /></span>
                      <span className="notif-main">
                        <span className="notif-title">{n.title}</span>
                        <span className="notif-body">{n.body}</span>
                        <span className="notif-time">
                          {new Date(n.at).toLocaleString('zh-TW', {
                            month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
                          })}
                        </span>
                      </span>
                      {unread && <span className="notif-dot" aria-label="未讀" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
      {showCheckout && (
        <div className="modal-back checkout-back" onClick={() => { suppressCardClickUntil.current = Date.now() + 400; setShowCheckout(false); }}>
          <div className="modal checkout-modal" role="dialog" aria-modal="true" aria-label="結帳"
            onClick={(e) => e.stopPropagation()}>
            <button className="close-x" aria-label="關閉結帳"
              onClick={() => { suppressCardClickUntil.current = Date.now() + 400; setShowCheckout(false); }}>✕</button>
            <div className="checkout-head">
              {checkoutStep === 2 && cartItems.length > 0 && (
                <button className="ghost checkout-back-btn" aria-label="回到購物車"
                  onClick={() => setCheckoutStep(1)}>← 購物車</button>
              )}
              <h2>{checkoutStep === 1 ? '購物車' : '結帳'}</h2>
              <span className="checkout-steps" aria-label={`第 ${checkoutStep} 步，共 2 步`}>
                <span className={checkoutStep === 1 ? 'on' : ''}>1 確認商品</span>
                <span className={checkoutStep === 2 ? 'on' : ''}>2 結帳</span>
              </span>
            </div>
            {checkoutError && <div className="alert-banner" role="alert" style={{ marginTop: 12 }}>{checkoutError}</div>}
            {stockConflict && (
              <div className="stock-conflict" role="alert">
                <strong>{stockConflict.title}</strong>
                <span>{stockConflict.detail}</span>
                <div className="stock-conflict-actions">
                  <button type="button" onClick={browseSameStore}>看同門市其他商品</button>
                  {cartItems.length > 0 && (
                    <button type="button" className="ghost"
                      onClick={() => { setStockConflict(null); setCheckoutStep(1); }}>
                      回購物車確認
                    </button>
                  )}
                </div>
              </div>
            )}
            {cartUnavailable.length > 0 && (
              <div className="alert-banner" role="alert" style={{ marginTop: 12 }}>
                有商品已賣完、已過保存期限或剩食時段已結束，不能預約明日，請先移除：
                {cartUnavailable.map((x) => x.product.name).join('、')}
                <button className="ghost" style={{ marginLeft: 10 }} onClick={() =>
                  setCart((c) => {
                    const next = { ...c };
                    cartUnavailable.forEach((x) => { next[x.product.id] = 0; });
                    return next;
                  })}>一鍵移除</button>
              </div>
            )}
            {cartItems.length === 0 ? (
              <div className="empty-note">
                <div className="big">購物車是空的</div>
                <p>去逛逛今日惜食，把好食物帶回家。</p>
                <button style={{ marginTop: 14 }} onClick={() => setShowCheckout(false)}>繼續逛逛</button>
              </div>
            ) : checkoutStep === 1 ? (
              <>
                <section className="checkout-store-card" aria-label="購物車商品">
                  {cartStore && storeById[cartStore] && (
                    <div className="checkout-store-head">
                      <strong><StoreIcon />{storeShortName(storeById[cartStore].name)}</strong>
                    </div>
                  )}
                  <div className="checkout-items">
                    {cartItems.map(({ product, qty }) => (
                      <div key={product.id} className="checkout-item">
                        <span className="product-thumb checkout-thumb" aria-hidden="true">
                          <ProductIllustration name={product.name} category={product.category} />
                        </span>
                        <div className="checkout-item-main">
                          <span className="checkout-item-name">{product.name}
                            {!purchasable(product) && <span className="cart-unavailable-tag">不在剩食時段・請移除</span>}
                            {purchasable(product) && qty > product.stock && (
                              <span className="cart-unavailable-tag">只剩 {product.stock} 份・請調整</span>
                            )}
                          </span>
                          <span className="checkout-item-price">
                            <span className="was">{nt(product.original_price)}</span>
                            <strong>{nt(product.rescue_price)}</strong>
                          </span>
                        </div>
                        <div className="qty-stepper checkout-qty">
                          <button className="minus" aria-label={`減少 ${product.name}`}
                            onClick={() => setCart((c) => ({ ...c, [product.id]: Math.max(0, qty - 1) }))}>−</button>
                          <span className="qty-label">{qty}</span>
                          <button className="plus" aria-label={`增加 ${product.name}`}
                            disabled={!purchasable(product) || qty >= product.stock}
                            onClick={() => setCart((c) => ({ ...c, [product.id]: Math.min(product.stock, qty + 1) }))}>＋</button>
                        </div>
                        <span className="checkout-item-total">{nt(product.rescue_price * qty)}</span>
                        <button className="ghost checkout-remove" aria-label={`刪除 ${product.name}`}
                          onClick={() => setCart((c) => ({ ...c, [product.id]: 0 }))}>刪除</button>
                      </div>
                    ))}
                  </div>
                </section>
                <div className="checkout-totals" aria-label="金額">
                  <div className="spread"><span>原價小計</span><span>{nt(cartOriginalTotal)}</span></div>
                  <div className="spread"><span>已省金額</span><span className="coupon-off">−{nt(cartSaved)}</span></div>
                  <div className="spread checkout-payable"><span>應付總額</span><strong>{nt(cartTotal)}</strong></div>
                </div>
                <p className="muted" style={{ marginTop: 8 }}>購物車只保留當天，隔日自動清空。</p>
                <div className="checkout-actions">
                  <button className="ghost" onClick={() => setShowCheckout(false)}>繼續逛逛</button>
                  <button className="checkout-btn" disabled={busy || cartUnavailable.length > 0 || cartShortages.length > 0}
                    onClick={() => { setCheckoutError(''); setStockConflict(null); setCheckoutStep(2); }}>
                    去結帳・{cartCount} 件・{nt(cartTotal)}
                  </button>
                </div>
              </>
            ) : (
              <>
                {cartStore && storeById[cartStore] && (
                  <section className="checkout-sec" aria-label="取貨門市">
                    <h3 className="checkout-sec-title">取貨門市</h3>
                    <div className="checkout-store-card compact">
                      <strong><StoreIcon />{storeShortName(storeById[cartStore].name)}</strong>
                      <span className="muted">{storeById[cartStore].address || '地址請洽門市'}</span>
                    </div>
                  </section>
                )}
                <section className="checkout-sec" aria-label="取餐時間">
                  <div className="spread">
                    <h3 className="checkout-sec-title">取餐時間</h3>
                    {checkoutPickup && <span className="muted">{checkoutPickup.dateLabel}</span>}
                  </div>
                  <div className="pickup-capsules" role="radiogroup" aria-label="選擇取餐時間">
                    {checkoutPickup?.options.map((o) => (
                      <button key={o.iso} type="button" role="radio"
                        aria-checked={effectivePickup?.iso === o.iso}
                        aria-label={o.disabled ? `${o.label}，${o.reason}` : `${o.label} 取餐`}
                        disabled={o.disabled}
                        className={`pickup-capsule ${effectivePickup?.iso === o.iso ? 'on' : ''}`}
                        onClick={() => setPickupAt(o.iso)}>
                        {o.label}
                      </button>
                    ))}
                  </div>
                  <p className="pickup-rule">選定時間起 30 分鐘內取餐；逾時未取訂單將取消，線上付款不退款、將捐出做公益，優惠券不退回。</p>
                  {(checkoutPickup?.note || (pickupAt && !effectivePickup)) && (
                    <p className="pickup-rule" role="status">
                      {pickupAt && !effectivePickup ? '原選取餐時間已過，請重新選一個時間。' : checkoutPickup?.note}
                    </p>
                  )}
                </section>
                <section className="checkout-sec" aria-label="付款方式">
                  <h3 className="checkout-sec-title">付款方式</h3>
                  <div className="pay-rows" role="radiogroup" aria-label="選擇付款方式">
                    {([
                      { id: 'line_pay', label: 'LINE Pay', sub: '線上完成付款', cls: 'pay-line' },
                      { id: 'pxpay_plus', label: '全支付', sub: '線上完成付款', cls: 'pay-px' },
                      { id: 'jkopay', label: '街口支付', sub: '線上完成付款', cls: 'pay-jko' },
                      { id: 'pay_at_store', label: '現場支付', sub: '取餐時現金／感應', cls: 'pay-onsite' },
                    ] as { id: PaymentMethod; label: string; sub: string; cls: string }[]).map((m) => (
                      <button key={m.id} type="button" role="radio" aria-checked={paymentMethod === m.id}
                        className={`pay-row ${paymentMethod === m.id ? 'on' : ''}`}
                        onClick={() => setPaymentMethod(m.id)}>
                        <span className={`pay-badge ${m.cls}`}>{m.id === 'pay_at_store' ? <StoreIcon /> : m.label}</span>
                        <span className="pay-row-main">
                          <span className="pay-name">{m.label}</span>
                          <span className="pay-sub">{m.sub}</span>
                        </span>
                        <span className={`pay-radio ${paymentMethod === m.id ? 'on' : ''}`} aria-hidden="true">
                          {paymentMethod === m.id ? '✓' : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                  <p className="pickup-rule">
                    {paymentMethod === 'pay_at_store'
                      ? '到店取餐時付款就好。'
                      : '課堂示範模擬付款，不會真的扣款。'}
                  </p>
                </section>
                <section className="checkout-sec" aria-label="折價券">
                  <div className="spread">
                    <h3 className="checkout-sec-title">折價券</h3>
                    {profile && <span className="points-balance">{points} 點</span>}
                  </div>
                  {couponMsg && <div className="alert-banner" role="status" style={{ marginTop: 10 }}>{couponMsg}</div>}
                  {!profile ? (
                    <div className="coupon-oneline">
                      <span>登入後可用點數換券。</span>
                      <button className="ghost" onClick={() => setShowAuth(true)}>登入</button>
                    </div>
                  ) : availableCoupons.length > 0 ? (
                    <>
                      <div className="coupon-pick" role="radiogroup" aria-label="選擇折價券">
                        <button type="button" role="radio" aria-checked={couponId === ''}
                          className={`coupon-card ${couponId === '' ? 'on' : ''}`}
                          onClick={() => setCouponId('')}>
                          <span>不使用折價券</span>
                          {couponId === '' && <span className="pay-check">✓</span>}
                        </button>
                        {availableCoupons.map((c) => (
                          <button key={c.id} type="button" role="radio" aria-checked={couponId === c.id}
                            className={`coupon-card ${couponId === c.id ? 'on' : ''}`}
                            onClick={() => setCouponId(c.id)}>
                            <span><TicketIcon size={16} /> {c.title}・折 {nt(c.amount)}</span>
                            <span className="muted">
                              {c.expires_at ? `${new Date(c.expires_at).toLocaleDateString('zh-TW')} 到期` : '可使用'}
                            </span>
                            {couponId === c.id && <span className="pay-check">✓</span>}
                          </button>
                        ))}
                      </div>
                      <div className="coupon-oneline">
                        <span>{points >= POINTS_PER_COUPON
                          ? `${POINTS_PER_COUPON} 點可再換 NT$${COUPON_AMOUNT} 券`
                          : `再 ${POINTS_PER_COUPON - points} 點可換 NT$${COUPON_AMOUNT} 券`}</span>
                        <button className="ghost" disabled={redeemBusy || points < POINTS_PER_COUPON}
                          onClick={() => setConfirmRedeem({ points: POINTS_PER_COUPON, amount: COUPON_AMOUNT, fromCheckout: true })}>
                          {redeemBusy ? '兌換中…' : '點數換券'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="coupon-oneline">
                      <span>無可用券・{points >= POINTS_PER_COUPON
                        ? `${POINTS_PER_COUPON} 點可換 NT$${COUPON_AMOUNT} 券`
                        : `再 ${POINTS_PER_COUPON - points} 點可換券`}</span>
                      <button className="ghost" disabled={redeemBusy || points < POINTS_PER_COUPON}
                        onClick={() => setConfirmRedeem({ points: POINTS_PER_COUPON, amount: COUPON_AMOUNT, fromCheckout: true })}>
                        {redeemBusy ? '兌換中…' : '點數換券'}
                      </button>
                    </div>
                  )}
                </section>
                <section className="checkout-sec" aria-label="備註">
                  <h3 className="checkout-sec-title">備註</h3>
                  <input className="checkout-note-input" value={orderNote} maxLength={100}
                    placeholder="給門市的話（選填）" aria-label="備註，給門市的話，選填"
                    onChange={(e) => setOrderNote(e.target.value)} />
                </section>
                <div className="checkout-totals" aria-label="金額明細">
                  <div className="spread"><span>商品金額</span><span>{nt(cartTotal)}</span></div>
                  <div className="spread"><span>折抵</span><span className={discount > 0 ? 'coupon-off' : ''}>−{nt(discount)}</span></div>
                  <div className="spread checkout-payable"><span>應付</span><strong>{nt(payable)}</strong></div>
                </div>
                <div className="checkout-actions">
                  <button className="ghost" onClick={() => setCheckoutStep(1)}>返回</button>
                  <button className="checkout-btn" disabled={busy || cartUnavailable.length > 0 || cartShortages.length > 0 || !effectivePickup}
                    onClick={(e) => { e.stopPropagation(); checkout(); }}>
                    {busy ? '確認庫存中…'
                      : !profile ? `登入後結帳・${nt(payable)}`
                      : `${effectivePickup?.label ?? ''} 取餐・${isOnlinePayment(paymentMethod) ? '確認付款' : '確認結帳'} ${nt(payable)}`}
                  </button>
                </div>
                {!profile && <p className="muted" style={{ marginTop: 8, textAlign: 'center' }}>登入後購物車會保留，不用重選。</p>}
              </>
            )}
          </div>
        </div>
      )}
      {paying && (
        <div className="pay-screen" role="dialog" aria-modal="true" aria-label={`${paymentLabel(paying.method)} 線上付款`}>
          <div className={`pay-screen-head pay-head-${paying.method}`}>
            <span className="pay-screen-brand">{paymentLabel(paying.method)}</span>
            <span className="pay-screen-sub">線上付款</span>
          </div>
          <div className="pay-screen-body">
            <p className="muted">付款金額</p>
            <div className="pay-screen-amount">{nt(paying.amount)}</div>
            <div className="pay-screen-info">
              <div className="spread"><span>店家</span><strong>{paying.storeName}</strong></div>
              <div className="spread"><span>商品</span><strong>{paying.itemsLabel}</strong></div>
              {paying.pickupLabel && <div className="spread"><span>取餐</span><strong>{paying.pickupLabel}</strong></div>}
              {paying.note && <div className="spread"><span>備註</span><strong>{paying.note}</strong></div>}
            </div>
            {paying.phase === 'processing' ? (
              <div className="pay-processing" role="status">
                <span className="pay-spinner" aria-hidden="true" />
                <p>付款處理中…</p>
              </div>
            ) : (
              <>
                <button className={`pay-confirm-btn pay-head-${paying.method}`} disabled={busy} onClick={confirmOnlinePay}>
                  確認付款・{nt(paying.amount)}
                </button>
                <button className="ghost pay-cancel-btn" disabled={busy}
                  onClick={() => setPaying(null)}>取消付款，回到結帳</button>
              </>
            )}
            <p className="pay-demo-note">課堂示範模擬付款，不會真的扣款，也不會收集帳號密碼或卡號。</p>
          </div>
        </div>
      )}
      {successOrder && (
        <div className="modal-back" onClick={() => setSuccessOrder(null)}>
          <div className="modal success-modal" role="dialog" aria-modal="true" aria-label="下單成功"
            onClick={(e) => e.stopPropagation()}>
            <button className="close-x" aria-label="關閉" onClick={() => setSuccessOrder(null)}>✕</button>
            <h2>下單成功！</h2>
            <p className="muted" style={{ marginTop: 6 }}>
              店家確認後，訂單頁會出現取貨 QR Code。
            </p>
            <div className="success-orders">
              <section className="success-order">
                <strong>{successOrder.pickupLabel}</strong>
                <span className="muted">訂單 {successOrder.orderNo}・{successOrder.itemsLabel}</span>
                <span>等待店家確認・可取貨</span>
              </section>
            </div>
            <p style={{ textAlign: 'center', marginTop: 6, fontWeight: 800 }}>
              付款方式：{paymentLabel(successOrder.paymentMethod)}・
              {successOrder.paymentMethod === 'pay_at_store' ? '取餐時付款（現金／感應）' : '已線上付款（示範）'}
            </p>
            {(!successOrder.paymentSaved || !successOrder.pickupSaved) && (
              <p className="muted" style={{ textAlign: 'center', marginTop: 6 }}>
                提醒：資料庫尚未執行 supabase/upgrade-all.sql，
                {!successOrder.pickupSaved ? '選定的取餐時間' : ''}
                {!successOrder.pickupSaved && !successOrder.paymentSaved ? '與' : ''}
                {!successOrder.paymentSaved ? '付款方式' : ''}
                可能沒有存入店家後台。
              </p>
            )}
            {successOrder.note && <p className="muted" style={{ textAlign: 'center', marginTop: 6 }}>備註：{successOrder.note}</p>}
            {successOrder.discount > 0 && <p className="coupon-off" style={{ textAlign: 'center' }}>已折抵 {nt(successOrder.discount)}</p>}
            <p className="muted" style={{ textAlign: 'center', marginTop: 6 }}>完成取貨後可得 {successOrder.points} 點。</p>
            <div className="checkout-actions">
              <button className="ghost" onClick={() => setSuccessOrder(null)}>繼續逛逛</button>
              <button className="checkout-btn" onClick={() => { setSuccessOrder(null); setOrderView('active'); setTab('orders'); window.scrollTo({ top: 0, behavior: 'auto' }); }}>
                看我的訂單
              </button>
            </div>
          </div>
        </div>
      )}
      {detail && (() => {
        const liveDetail = products.find((x) => x.id === detail.id) ?? detail;
        return (
          <ProductDetail product={liveDetail} store={storeById[liveDetail.store_id]}
            inCart={cart[liveDetail.id] ?? 0}
            onClose={closeDetail}
            onAdd={(qty) => { if (addToCart(liveDetail, qty)) closeDetail(); }} />
        );
      })()}
      {showAuth && <CustomerAuthModal onClose={() => setShowAuth(false)} onDone={() => data.refresh()} />}
      {cancelTarget && (
        <ConfirmModal
          title="取消這筆訂單？"
          message={`確定要取消訂單 ${cancelTarget.order_no} 嗎？取消後商品份數會自動加回，取貨 QR Code 也會失效${(cancelTarget.discount_amount ?? 0) > 0 ? '，折價券會退回' : ''}。${isOnlinePayment(cancelTarget.payment_method) ? `已完成線上付款，系統會自動發送退款通知，${paymentLabel(cancelTarget.payment_method)} ${nt(cancelTarget.total)} 費用會退回原付款管道。` : ''}`}
          confirmLabel="確定取消訂單"
          busy={cancelBusy}
          onCancel={() => setCancelTarget(null)}
          onConfirm={async () => {
            setCancelBusy(true);
            await cancelOrder(cancelTarget);
            setCancelBusy(false);
            setCancelTarget(null);
          }}
        />
      )}
      {confirmRedeem && (
        <div className="modal-back" onClick={() => setConfirmRedeem(null)}>
          <div className="modal redeem-confirm" onClick={(e) => e.stopPropagation()}>
            <div className="redeem-confirm-icon"><DoodleIcon name="ticket" size={44} /></div>
            <h3>確認兌換折價券？</h3>
            <p>用 {confirmRedeem.points} 點兌換 NT$ {confirmRedeem.amount} 折價券，兌換後點數會直接扣除。</p>
            <div className="row" style={{ gap: 10 }}>
              <button type="button" className="ghost" onClick={() => setConfirmRedeem(null)}>先不要</button>
              <button type="button" className="primary" disabled={redeemBusy}
                onClick={() => { const opt = confirmRedeem; setConfirmRedeem(null); redeemCoupon(opt, opt.fromCheckout); }}>確認兌換</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** 首頁個人成果卡：只顯示自己的；未登入引導登入，不顯示全平台數字 */
function PersonalImpactCard({ profile, monthImpact, impact, onLogin, onOpen }: {
  profile: { name: string } | null;
  monthImpact: ReturnType<typeof impactFromOrders>;
  impact: ReturnType<typeof impactFromOrders>;
  onLogin: () => void; onOpen: () => void;
}) {
  if (!profile) {
    return (
      <section className="card sustain-card">
        <div className="sustain-head">
          <h2>我的本月惜食成果</h2>
          <button className="report-btn" onClick={onLogin}>登入查看</button>
        </div>
        <p className="muted" style={{ marginTop: 10 }}>
          登入後這裡會顯示你自己拯救的餐點、減少的浪費與碳排，還能集點換折價券。
        </p>
      </section>
    );
  }
  return (
    <section className="card sustain-card">
      <div className="sustain-head">
        <h2>我的本月惜食成果</h2>
        <button className="report-btn" onClick={onOpen}>看我的惜食</button>
      </div>
      <div className="sustain">
        <div className="box green">
          <div className="box-label"><LeafIcon size={18} />我拯救了</div>
          <div className="big">{monthImpact.portions} <span className="unit">份</span></div>
          <div className="box-note">減少浪費 {oneDecimal(monthImpact.foodKg)} kg</div>
        </div>
        <div className="box yellow">
          <div className="box-label"><TreeIcon size={18} />減少碳排</div>
          <div className="big">{oneDecimal(monthImpact.co2Kg)} <span className="unit">kg CO₂e</span></div>
          <div className="box-note">累計約種 {oneDecimal(impact.trees)} 棵樹</div>
        </div>
      </div>
    </section>
  );
}

/** 商品詳情彈窗：大圖、價格、保存/取餐、成分、過敏原、熱量、加入購物車 */
function ProductDetail({ product, store, inCart, onClose, onAdd }: {
  product: Product; store?: Store; inCart: number;
  onClose: () => void; onAdd: (qty: number) => void;
}) {
  const [qty, setQty] = useState(1);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const range = productPickupRange(product, store);
  const pk = range.info;
  const expired = expiryInfo(product, store).state === 'expired';
  const info = foodInfo(product);
  const discountFold = product.original_price > 0 && product.rescue_price < product.original_price
    ? Math.round((product.rescue_price / product.original_price) * 100) / 10 : 0;
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal detail-modal" role="dialog" aria-modal="true" aria-label={`${product.name} 詳情`}
        onClick={(e) => e.stopPropagation()}>
        <button className="close-x" aria-label="關閉詳情" onClick={onClose}>✕</button>
        <div className="detail-thumb">
          <ProductIllustration name={product.name} category={product.category} />
          {discountFold > 0 && <span className="discount-badge">{discountFold}折</span>}
          {expired && <span className="soldout-veil">已過保存時限</span>}
          {!expired && product.stock <= 0 && <span className="soldout-veil">已賣完</span>}
        </div>
        <div className="spread" style={{ alignItems: 'flex-start', marginTop: 14 }}>
          <div>
            <h2>{product.name}</h2>
            <p className="muted">{product.category}・{storeShortName(store?.name)}</p>
          </div>
          <span style={{ textAlign: 'right', flex: '0 0 auto' }}>
            <span className="price">{nt(product.rescue_price)}</span>
            <span className="was">{nt(product.original_price)}</span>
          </span>
        </div>
        {product.description && product.description !== '打烊前惜食價' && <p style={{ marginTop: 8 }}>{product.description}</p>}
        <div className="product-meta" style={{ marginTop: 12 }}>
          {pk ? (
            <span className={`line pickup ${pk.urgent ? 'urgent' : pk.state === 'during' ? 'now' : pk.state === 'before' ? 'soon' : ''}`}>
              <ClockIcon />{pk.shortLabel}
            </span>
          ) : (
            <span className="line pickup urgent"><ClockIcon />{range.label}</span>
          )}
          <span className="line"><ExpiryPill product={product} store={store} />
            <span>還剩 {product.stock} 份</span></span>
        </div>
        <div className="report-rows" style={{ marginTop: 14 }}>
          {listedAtLabel(product) && (
            <div className="report-row detail-row"><span>上架時間</span><strong>{listedAtLabel(product).replace(/ 上架$/, '')}</strong></div>
          )}
          <div className="report-row detail-row"><span>成分</span><strong>{info.ingredients}</strong></div>
          <div className="report-row detail-row allergen-row"><span>過敏原</span>
            <span className="allergen-tags">
              {info.allergens.split(/[、,，;；]+/).map((a) => a.trim()).filter(Boolean).map((a) => (
                <strong key={a} className="allergen-tag">{a}</strong>
              ))}
            </span>
          </div>
          <div className="report-row detail-row"><span>熱量</span>
            <strong>{info.calories != null ? `約 ${info.calories} kcal` : '—'}</strong></div>
        </div>
        {info.isDefault && (
          <p className="muted" style={{ marginTop: 8 }}>成分與過敏原為分類常見內容提示，實際以門市標示為準；有過敏疑慮請先詢問店員。</p>
        )}
        <button className="ghost" style={{ width: '100%', marginTop: 10 }} onClick={onClose}>繼續逛逛</button>
        <div className="detail-add-bar">
          {expired ? (
            <button className="soldout" disabled>已過保存時限・不能買</button>
          ) : !range.visibleNow ? (
            <button className="soldout" disabled>{range.label}・不能買</button>
          ) : product.stock <= 0 ? (
            <button className="soldout" disabled>已賣完</button>
          ) : (
            <>
              <div className="qty-stepper big detail-qty">
                <button className="minus" aria-label="減少數量" disabled={qty <= 1}
                  onClick={() => setQty((q) => Math.max(1, q - 1))}>−</button>
                <span className="qty-label">{qty} 份</span>
                <button className="plus" aria-label="增加數量" disabled={qty >= product.stock - inCart}
                  onClick={() => setQty((q) => Math.min(product.stock - inCart, q + 1))}>＋</button>
              </div>
              <button className="add-big detail-add-btn" disabled={inCart >= product.stock}
                onClick={() => onAdd(qty)}>
                {inCart >= product.stock ? `已加入 ${inCart} 份（上限）`
                  : `加入購物車・${nt(product.rescue_price * qty)}`}
              </button>
            </>
          )}
        </div>
        {inCart > 0 && range.visibleNow && product.stock > 0 && (
          <p className="muted" style={{ marginTop: 8, textAlign: 'center' }}>購物車已有 {inCart} 份</p>
        )}
      </div>
    </div>
  );
}

/** 設定列：圖示＋清楚標籤＋一行小字說明，仍保持少字 */
function SettingToggle({ icon, label, hint, on, disabled, onToggle }: {
  icon: JSX.Element; label: string; hint: string; on: boolean; disabled?: boolean; onToggle: (on: boolean) => void;
}) {
  return (
    <div className="setting-row">
      <div className="setting-main">
        <span className="setting-icon" aria-hidden="true">{icon}</span>
        <span className="setting-text"><strong>{label}</strong><small>{hint}</small></span>
      </div>
      <button type="button" className={`toggle-pill ${on ? 'on' : ''}`} aria-pressed={on}
        aria-label={`${label}${on ? '已開啟' : '已關閉'}`} disabled={disabled}
        onClick={() => onToggle(!on)}>
        {on ? '已開啟' : '已關閉'}
      </button>
    </div>
  );
}

/** 我的頁設定：定位、通知、取餐提醒時間、關於（簡潔短句） */
function SettingsSections({ settings, notifyPerm, locationStatus, locationMsg, onToggleLocation, onToggleNotification, onReminderMinutes }: {
  settings: AppSettings;
  notifyPerm: string;
  locationStatus: string;
  locationMsg: string;
  onToggleLocation: (on: boolean) => void;
  onToggleNotification: (key: 'notifyOrders' | 'notifyPickup' | 'notifyRewards', on: boolean) => void;
  onReminderMinutes: (m: 15 | 30 | 60) => void;
}) {
  return (
    <>
      <section className="card settings-card" aria-label="定位設定">
        <h3 className="settings-title"><MapPinIcon size={20} /> 定位</h3>
        <SettingToggle icon={<MapPinIcon size={20} />} label="附近門市優先" hint="依你的位置排序門市"
          on={settings.locationPriority} disabled={locationStatus === 'locating'}
          onToggle={onToggleLocation} />
        {settings.locationPriority && locationStatus === 'locating' && <p className="muted settings-note">定位中…</p>}
        {settings.locationPriority && locationStatus === 'ready' && <p className="muted settings-note">已依距離排序</p>}
        {settings.locationPriority && locationStatus !== 'ready' && locationStatus !== 'locating' && (
          <p className="muted settings-note">點「附近門市」完成定位</p>
        )}
        {locationMsg && <p className="error settings-note">{locationMsg}</p>}
      </section>

      <section className="card settings-card" aria-label="通知設定">
        <h3 className="settings-title"><BellIcon size={18} /> 通知</h3>
        <SettingToggle icon={<ReceiptIcon size={20} />} label="訂單通知" hint="店家確認、可取貨或取消訂單時通知"
          on={settings.notifyOrders} onToggle={(on) => onToggleNotification('notifyOrders', on)} />
        <SettingToggle icon={<BagIcon size={20} />} label="取餐提醒" hint="快到取餐時間時提醒你"
          on={settings.notifyPickup} onToggle={(on) => onToggleNotification('notifyPickup', on)} />
        <div className="setting-row">
          <div className="setting-main"><span className="setting-icon" aria-hidden="true"><ClockIcon size={20} /></span><span className="setting-text"><strong>提醒時間</strong><small>取餐前多久提醒</small></span></div>
          <div className="segmented" role="group" aria-label="取餐提醒時間">
            {([15, 30, 60] as const).map((m) => (
              <button key={m} type="button" disabled={!settings.notifyPickup}
                className={settings.pickupReminderMinutes === m ? 'on' : ''}
                aria-pressed={settings.pickupReminderMinutes === m}
                onClick={() => onReminderMinutes(m)}>{m} 分</button>
            ))}
          </div>
        </div>
        <SettingToggle icon={<TicketIcon size={20} />} label="點數折價券通知" hint="集點、換券、券到期時通知"
          on={settings.notifyRewards} onToggle={(on) => onToggleNotification('notifyRewards', on)} />
        {settings.notifyPickup && notifyPerm === 'denied' && (
          <p className="error settings-note">瀏覽器封鎖通知，頁面內提醒仍會顯示。</p>
        )}
        {settings.notifyPickup && notifyPerm === 'unsupported' && (
          <p className="error settings-note">此瀏覽器不支援通知，只顯示頁面內提醒。</p>
        )}
      </section>

      <section className="card settings-card" aria-label="關於這個 App">
        <h3 className="settings-title"><DocIcon size={20} /> 關於這個 App</h3>
        <p className="muted settings-note">版本、客服與隱私說明</p>
        <div className="about-rows">
          <div><span><DocIcon size={17} /> 版本</span><strong>v1.0.0・示範</strong></div>
          <div><span><PeopleIcon size={17} /> 客服</span><strong>洽門市／課堂團隊</strong></div>
          <div><span><MapPinIcon size={17} /> 定位</span><strong>裝置計算・不上傳</strong></div>
          <div><span><TicketIcon size={17} /> 付款</span><strong>模擬・不扣款</strong></div>
          <div><span><BellIcon size={17} /> 通知</span><strong>站內・開啟時更新</strong></div>
        </div>
      </section>
    </>
  );
}

/** 個人資料：名字、電話修改，寫回 profiles */
function ProfileSettings({ profile, onSaved }: { profile: Profile; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(profile.name);
  const [phone, setPhone] = useState(profile.phone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setName(profile.name); setPhone(profile.phone); }, [profile.id, profile.name, profile.phone]);
  const dirty = name.trim() !== profile.name || phone.replace(/[\s-]/g, '') !== profile.phone;
  async function save() {
    const cleanName = name.trim();
    const cleanPhone = phone.replace(/[\s-]/g, '');
    if (!cleanName) return setError('名字不能空白');
    if (cleanName.length > 30) return setError('名字太長（最多 30 字）');
    if (!validateTaiwanMobile(cleanPhone)) return setError('手機格式不正確（09 開頭共 10 碼）');
    if (!supabase) return setError('尚未連接資料庫');
    setBusy(true); setError('');
    try {
      const { data, error: updateError } = await withTimeout(supabase.from('profiles')
        .update({ name: cleanName, phone: cleanPhone }).eq('id', profile.id)
        .select('id,name,phone').single());
      if (updateError || !data) {
        setError(`儲存失敗：${updateError?.message ?? '沒有更新到資料'}`);
        return;
      }
      await onSaved();
    } catch (e) {
      setError(isTimeoutError(e) ? '連線逾時，請稍後再試' : '儲存失敗，請稍後再試');
    } finally { setBusy(false); }
  }
  return (
    <section className="card settings-card" aria-label="個人資料">
      <h3 className="settings-title"><UserIcon size={20} /> 個人資料</h3>
      <label htmlFor="profile-name"><UserIcon size={16} /> 名字</label>
      <input id="profile-name" value={name} maxLength={30} autoComplete="name"
        onChange={(e) => setName(e.target.value)} />
      <label htmlFor="profile-phone"><GlobeIcon size={16} /> 手機</label>
      <input id="profile-phone" value={phone} inputMode="tel" autoComplete="tel" placeholder="0912345678"
        onChange={(e) => setPhone(e.target.value)} />
      {error && <p className="error settings-note" role="alert">{error}</p>}
      <button type="button" className="settings-save" disabled={!dirty || busy} onClick={save}>
        {busy ? '儲存中…' : '儲存'}
      </button>
    </section>
  );
}

/** 惜食頁：雙動機大卡＋等值換算＋7 天趨勢＋月曆熱力圖＋成就徽章＋拯救分類（最近紀錄已移除，訂單紀錄看訂單頁過去訂單） */
function ImpactSections({ orders, impact, moneySaved, coupons }: {
  orders: Order[]; impact: ReturnType<typeof impactFromOrders>; moneySaved: number;
  coupons: Coupon[];
}) {
  const streak = streakInfo(orders);
  const badges = achievements(impact.portions, streak.longest);
  const unlocked = badges.filter((b) => b.unlocked).length;
  const heat = monthHeatmap(orders);
  // 本月獎勵券是否已真的入帳（後端滿 10 份自動發；標題辨識，不假裝已發）
  const monthCouponIssued = coupons.some((c) => c.title === '本月惜食獎勵券'
    && taipeiDateStr(new Date(c.created_at)).startsWith(taipeiDateStr().slice(0, 7)));
  const maxHeat = Math.max(1, ...heat.cells.map((c) => c.portions));
  const trend = last7DayPortions(orders);
  const maxTrend = Math.max(1, ...trend.map((d) => d.portions));
  return (
    <>
      <section className="card impact-hero" aria-label="累計惜食成果">
        <div className="impact-hero-main">
          <span className="impact-hero-label"><LeafIcon size={18} /> 累計挽救</span>
          <span className="impact-hero-num">{impact.portions}<span className="unit"> 份</span></span>
          <span className="muted">減少食物浪費約 {oneDecimal(impact.foodKg)} kg（估算）</span>
        </div>
        <span className="impact-hero-badge" aria-hidden="true"><TreeIcon size={40} /></span>
        <div className="impact-hero-grid">
          <div className="impact-tile t-green"><DoodleIcon name="sprout" size={30} /><strong>{oneDecimal(impact.co2Kg)} kg</strong><span>減少碳排</span></div>
          <div className="impact-tile t-pink"><DoodleIcon name="pointcoin" size={30} /><strong>{nt(moneySaved)}</strong><span>共省下</span></div>
          <div className="impact-tile t-yellow"><DoodleIcon name="bag" size={30} /><strong>{orders.length} 筆</strong><span>完成訂單</span></div>
        </div>
      </section>

      <section className="card equiv-card" aria-label="等值換算">
        <span className="equiv-icon" aria-hidden="true"><DoodleIcon name="tree" size={26} /></span>
        <div>
          <strong>約等於 {oneDecimal(impact.trees)} 棵樹一年的吸碳量</strong>
          <p className="muted">
            {impact.portions === 0
              ? '完成第一筆惜食取貨，這裡就會開始長出你的小樹林。'
              : `連續參與 ${streak.current} 天・最長連續 ${streak.longest} 天。`}
            {' '}以一棵樹一年約吸收 12 kg 碳排估算。
          </p>
        </div>
      </section>

      <section className="card" style={{ marginTop: 14 }} aria-label="近 7 天趨勢">
        <div className="spread">
          <h3 className="report-sec" style={{ margin: 0 }}>近 7 天拯救趨勢</h3>
          <span className="muted">單位：份</span>
        </div>
        <div className="trend-chart" role="img"
          aria-label={`近 7 天每日拯救份數：${trend.map((d) => `${d.label} ${d.portions} 份`).join('、')}`}>
          {trend.map((d) => (
            <div key={d.date} className="trend-day">
              <span className="trend-num">{d.portions}</span>
              <span className="trend-bar-wrap">
                <span className="trend-bar" style={{ height: `${Math.max(4, (d.portions / maxTrend) * 100)}%` }} />
              </span>
              <span className="trend-label">{d.label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="card" style={{ marginTop: 14 }} aria-label="本月月曆熱力圖">
        <div className="spread">
          <h3 className="report-sec" style={{ margin: 0 }}>{heat.label}惜食月曆</h3>
          <span className="muted">本月累計 {heat.monthPortions} 份</span>
        </div>
        <div className="heat-weekdays" aria-hidden="true">
          {['一', '二', '三', '四', '五', '六', '日'].map((w) => <span key={w}>{w}</span>)}
        </div>
        <div className="heat-grid">
          {heat.cells.map((c) => c.blank
            ? <span key={c.date} className="heat-cell blank" />
            : (
              <span key={c.date}
                className={`heat-cell ${c.portions > 0 ? 'stamped' : ''} ${c.future ? 'future' : ''} ${c.date === taipeiDateStr() ? 'today' : ''}`}
                
                title={`${c.date}：拯救 ${c.portions} 份`}>
                <span className="heat-day">{c.day}</span>
                {c.portions > 0 && <span className="heat-stamp"><DoodleIcon name="sprout" size={22} /></span>}
              </span>
            ))}
        </div>
        <p className="muted" style={{ marginTop: 8 }}>有蓋章的日子，就是你來惜食的日子。</p>
        <div className="month-reward">
          <strong>本月買滿 10 份，送 NT$ 30 折價券</strong>
          <span className="muted">目前 {heat.monthPortions} / 10 份{heat.monthPortions >= 10
              ? (monthCouponIssued ? '，NT$ 30 折價券已入帳，在下方折價券錢包' : '，已達成，折價券會自動發放')
              : `，還差 ${10 - heat.monthPortions} 份`}</span>
          <span className="month-reward-bar"><span style={{ width: `${Math.min(100, heat.monthPortions * 10)}%` }} /></span>
        </div>
      </section>

      <section className="card" style={{ marginTop: 14 }} aria-label="成就徽章">
        <div className="spread">
          <h3 className="report-sec" style={{ margin: 0 }}>成就徽章</h3>
          <span className="muted">已解鎖 {unlocked}/{badges.length}</span>
        </div>
        <div className="badge-wall">
          {badges.map((b) => (
            <div key={b.id} className={`ach-badge ${b.unlocked ? 'on' : ''}`}>
              <span className="ach-medal" aria-hidden="true"><DoodleIcon name={b.icon} size={30} /></span>
              <span className="ach-name">{b.name}</span>
              <span className="ach-cond">{b.condition}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="card impact-category-card" style={{ marginTop: 14 }} aria-label="我拯救的分類">
        <CategoryBars orders={orders} title="我拯救的分類" />
      </section>
    </>
  );
}

/** 集點區：等級＋兌換階梯＋券錢包＋規則（惜食頁下方；本週任務在惜食頁最上方） */
function RewardsSections({ profile, points, lifetimePoints, rewardsReady, coupons,
  redeemBusy, onLogin, onRedeem }: {
  profile: { name: string } | null; points: number; lifetimePoints: number;
  rewardsReady: boolean; coupons: Coupon[];
  redeemBusy: boolean;
  onLogin: () => void;
  onRedeem: (opt: { points: number; amount: number }) => void;
}) {
  const level = pointsLevel(lifetimePoints);
  const wallet = coupons.filter((c) => c.status === 'available');
  const used = coupons.filter((c) => c.status !== 'available').slice(0, 3);
  return (
    <>
      <section className="card points-hero" aria-label="點數與等級">
        <div className="spread">
          <div>
            <span className="points-hero-label">可用點數（換券用）</span>
            <div className="points-hero-num"><DoodleIcon name="pointcoin" size={38} /> {profile ? points : 0}<span className="unit"> 點</span></div>
            <span className="points-hero-sub">
              累計獲得 {profile ? lifetimePoints : 0} 點（算等級用，換券不會扣等級）
            </span>
          </div>
          <span className="points-level-badge"><DoodleIcon name={level.icon} size={20} /> {level.name}</span>
        </div>
        <div className="level-track points-level-track" aria-hidden="true">
          <div className="level-fill points-fill" style={{ width: `${level.progressPct}%` }} />
        </div>
        <p className="points-hero-sub" style={{ marginTop: 8 }}>
          {level.nextAt
            ? `再累計 ${level.toNext} 點，升級成「${POINTS_LEVELS[level.index + 1].name}」`
            : '已是最高等級，謝謝你一直守護食物。'}
        </p>
        <div className="level-nodes" aria-label="等級階梯">
          {POINTS_LEVELS.map((l, i) => (
            <span key={l.name} className={`level-node ${i <= level.index ? 'on' : ''}`}>
              <span className="level-node-icon"><DoodleIcon name={l.icon} size={24} /></span>
              <span>{l.name}</span>
              <span className="level-node-at">{l.at} 點</span>
            </span>
          ))}
        </div>
        {!profile && (
          <button style={{ marginTop: 14 }} onClick={onLogin}>登入開始集點</button>
        )}
        {profile && !rewardsReady && (
          <p className="points-hero-sub" style={{ marginTop: 10 }}>
            等級與任務獎勵尚未開通：請先在 Supabase 執行 supabase/add-rewards.sql（點數餘額與換券不受影響）。
          </p>
        )}
      </section>


      <section className="card redeem-section" aria-label="點數兌換折價券">
        <h3 className="report-sec" style={{ marginTop: 0 }}>點數換折價券</h3>
        <div className="redeem-grid">
          {REDEEM_OPTIONS.map((opt) => (
            <div key={opt.points} className="redeem-card">
              <DoodleIcon name="pointcoin" size={30} />
              <strong>折 {nt(opt.amount)}</strong>
              <span className="muted">{opt.points} 點兌換</span>
              <button disabled={!profile || redeemBusy || points < opt.points}
                onClick={() => onRedeem(opt)}>
                {redeemBusy ? '兌換中…' : points >= opt.points ? '兌換' : `還差 ${opt.points - points} 點`}
              </button>
            </div>
          ))}
        </div>
        <p className="muted redeem-note">
          換越多點、每點價值越高。折價券效期 30 天，每筆訂單限用一張，折抵金額不超過訂單金額。
        </p>
      </section>

      <section className="card" style={{ marginTop: 14 }} aria-label="折價券錢包">
        <div className="spread">
          <h3 className="report-sec" style={{ margin: 0 }}>我的折價券</h3>
          <span className="muted">可用 {wallet.length} 張</span>
        </div>
        {wallet.length === 0 && used.length === 0 && (
          <p className="muted" style={{ marginTop: 10 }}>還沒有折價券，集滿 {POINTS_PER_COUPON} 點就能換第一張。</p>
        )}
        <div className="wallet-list">
          {wallet.map((c) => (
            <div key={c.id} className={`wallet-coupon ${c.status}`}>
              <span className="wallet-amount">{nt(c.amount)}</span>
              <span className="wallet-main">
                <strong>{c.title}</strong>
                <span className="muted">
                  {c.status === 'available'
                    ? (c.expires_at ? `${new Date(c.expires_at).toLocaleDateString('zh-TW')} 到期・結帳時選用` : '可使用・結帳時選用')
                    : c.status === 'used' ? '已使用' : '已過期'}
                </span>
              </span>
              <DoodleIcon name="ticket" size={30} />
            </div>
          ))}
          {used.length > 0 && <p className="muted" style={{ marginTop: 8 }}>已使用／已過期 {used.length} 張，不再列出。</p>}
        </div>
      </section>

      <section className="card" style={{ marginTop: 14 }} aria-label="集點規則">
        <h3 className="report-sec" style={{ marginTop: 0 }}>集點規則</h3>
        <ul className="rules-list">
          <li>完成取貨：每 1 份得 {POINTS_PER_PORTION} 點，店家掃 QR 完成取貨後自動入帳。</li>
          <li>本週任務：達成後按「領取」入帳，每週一重置、同一任務每週限領一次。</li>
          <li>可用點數換券會扣點；累計獲得點數只算等級，不會因換券減少。</li>
          <li>月曆獎勵：一個月內完成取貨滿 10 份，自動送 NT$ 30 折價券一張，每月限領一次。</li>
          <li>折價券效期 30 天，每筆訂單限用一張，折抵不超過訂單金額；取消訂單會退回券。</li>
        </ul>
      </section>
    </>
  );
}

/** 本週任務：放在惜食頁最上方，進度與領取按鈕清楚可見 */
function WeeklyTasksSection({ profile, tasks, rewardsReady, claimBusy, onLogin, onClaim }: {
  profile: { name: string } | null; tasks: WeeklyTask[]; rewardsReady: boolean;
  claimBusy: string; onLogin: () => void; onClaim: (task: WeeklyTask) => void;
}) {
  const activeTasks = tasks.filter((t) => !t.claimed);
  const claimedCount = tasks.length - activeTasks.length;
  return (
    <section className="card weekly-tasks-card" aria-label="本週任務">
      <div className="spread">
        <h3 className="report-sec weekly-tasks-title">本週任務</h3>
        <span className="muted">每週一更新</span>
      </div>
      {!profile && (
        <p className="muted" style={{ marginTop: 6 }}>登入後完成取貨，就能解任務拿獎勵點數。</p>
      )}
      <div className="task-list">
        {activeTasks.map((t) => (
          <div key={t.key} className="task-row">
            <span className="task-icon" aria-hidden="true"><DoodleIcon name={t.icon} size={26} /></span>
            <div className="task-main">
              <div className="spread">
                <strong>{t.name}</strong>
                <span className="task-reward">+{t.reward} 點</span>
              </div>
              <span className="muted">{t.desc}・{t.progress}/{t.target}</span>
              <div className="level-track task-track" aria-hidden="true">
                <div className="level-fill" style={{ width: `${Math.min(100, (t.progress / t.target) * 100)}%` }} />
              </div>
            </div>
            {!profile ? (
              <button className="task-claim ghost" onClick={onLogin}>登入</button>
            ) : (
              <button className="task-claim" disabled={!t.done || claimBusy === t.key}
                onClick={() => onClaim(t)}>
                {claimBusy === t.key ? '領取中…' : t.done ? `領取 +${t.reward} 點` : '未完成'}
              </button>
            )}
          </div>
        ))}
      </div>
      {claimedCount > 0 && (
        <p className="muted" style={{ marginTop: 8 }}>
          ✓ 本週已完成 {claimedCount} 個任務{activeTasks.length === 0 ? '，下週一有新任務' : ''}
        </p>
      )}
      {profile && !rewardsReady && (
        <p className="muted" style={{ marginTop: 8 }}>任務獎勵尚未開通，領取時會提示需先執行升級 SQL。</p>
      )}
    </section>
  );
}
