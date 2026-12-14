import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useData, useMinuteTick } from '../lib/useData';
import { CATEGORIES, COUPON_AMOUNT, Order, POINTS_PER_COUPON, POINTS_PER_PORTION, PaymentMethod, Product, STATUS_LABEL, Store, isOnlinePayment, paymentLabel, paymentStatusLabel } from '../lib/types';
import {
  expiryInfo, foodInfo, impactFromOrders, last7DayPortions, levelFromPortions,
  minutesUntilPickup, monthOrders, nt, oneDecimal, pickupInfo, taipeiDateLabel, taipeiDateStr,
} from '../lib/logic';
import { CategoryBars, ConfirmModal, CustomerAuthModal, ExpiryPill, MiniTrend, OrderTimeline, StatTiles, useBodyScrollLock } from './shared';
import {
  BellIcon, CartIcon, ClockIcon, HeroIllustration, HomeIcon, LeafIcon, MapPinIcon,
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
const NOTIFY_KEY = 'lcafe-notify-pickup';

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

export default function CustomerApp() {
  const data = useData();
  const tick = useMinuteTick(); // 每 30 秒重算取餐倒數與提醒
  const { profile, stores, products, orders, points, coupons } = data;
  const [tab, setTab] = useState<Tab>('home');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [storeFilter, setStoreFilter] = useState('all');
  const [initialCart] = useState(loadCart);
  const [cart, setCart] = useState<Record<string, number>>(initialCart.items);
  const cartDateRef = useRef(taipeiDateStr());
  const [showCheckout, setShowCheckout] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [successOrder, setSuccessOrder] = useState<{ orderNo: string; pickupCode: string; discount: number; points: number; paymentMethod: PaymentMethod; paymentSaved: boolean } | null>(null);
  const [couponId, setCouponId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pay_at_store');
  // 模擬線上付款畫面（課堂示範，不收集帳密、不真的扣款）；付款成功後才建立訂單
  const [paying, setPaying] = useState<null | { method: PaymentMethod; amount: number; count: number; storeName: string; pickupLabel: string; itemsLabel: string; phase: 'confirm' | 'processing' }>(null);
  const [couponMsg, setCouponMsg] = useState('');
  const [detail, setDetail] = useState<Product | null>(null);
  const [showAuth, setShowAuth] = useState(false);
  const [notice, setNotice] = useState('');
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
    window.setTimeout(() => {
      productListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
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
    setShowCheckout(false);
    setPaying(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  // 彈窗開啟時鎖住背景捲動（iOS 有效、關閉還原位置）；登入/確認彈窗在 shared 內各自鎖定
  useBodyScrollLock(showCheckout || !!detail || !!successOrder || !!paying);
  const [busy, setBusy] = useState(false);
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [notifyOn, setNotifyOn] = useState(() => {
    try { return localStorage.getItem(NOTIFY_KEY) === '1'; } catch { return false; }
  });
  const [notifyPerm, setNotifyPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');

  const storeById = useMemo(() => Object.fromEntries(stores.map((s) => [s.id, s])), [stores]);
  // 已賣完／已過保存時限：消費者端直接不顯示（首頁/搜尋/分類/地圖統計都只算可購買）
  const purchasable = (x: Product) =>
    x.is_on_shelf && x.stock > 0 && expiryInfo(x, storeById[x.store_id]).state !== 'expired';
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
  const cartStore = cartItems[0]?.product.store_id;
  const cartUnavailable = cartItems.filter(({ product }) => !purchasable(product));
  const availableCoupons = coupons.filter((c) => c.status === 'available');
  const selectedCoupon = availableCoupons.find((c) => c.id === couponId) ?? null;
  const discount = selectedCoupon ? Math.min(selectedCoupon.amount, cartTotal) : 0;
  const payable = Math.max(0, cartTotal - discount);

  // 個人惜食成果（只算登入帳號自己的訂單）
  const impact = impactFromOrders(orders);
  const monthImpact = impactFromOrders(monthOrders(orders));
  const moneySaved = orders.filter((o) => o.status !== 'cancelled')
    .reduce((s, o) => s + (o.order_items ?? []).reduce((t, it) => {
      const p = products.find((x) => x.id === it.product_id);
      return t + (p ? (p.original_price - it.price) * it.qty : 0);
    }, 0), 0);

  // 即將取餐的訂單（取餐開始前 30 分鐘內或取餐中）：頁面內提醒
  const activeOrders = orders.filter((o) => ['pending', 'preparing', 'ready'].includes(o.status));
  const upcoming = activeOrders
    .map((o) => ({ order: o, store: storeById[o.store_id] }))
    .filter((x) => x.store && minutesUntilPickup(x.store.closing_time) <= 30
      && pickupInfo(x.store.closing_time).state !== 'after');

  // 取貨前 30 分鐘瀏覽器通知（頁面保持開啟時才會跳；每筆訂單只提醒一次）
  const notifiedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? '[]') as string[];
      notifiedRef.current = new Set(saved);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    if (!notifyOn || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    for (const { order, store } of upcoming) {
      if (notifiedRef.current.has(order.id)) continue;
      const pk = pickupInfo(store.closing_time);
      try {
        new Notification('L咖啡廳惜食・快到取餐時間了', {
          body: `${store.name} ${pk.windowLabel} 取餐，取貨碼 ${order.pickup_code}，記得帶手機出示喔。`,
          tag: `lcafe-pickup-${order.id}`,
        });
      } catch { /* 部分瀏覽器需 service worker，失敗就靠頁面內提醒 */ }
      notifiedRef.current.add(order.id);
      try {
        localStorage.setItem(NOTIFIED_KEY, JSON.stringify([...notifiedRef.current].slice(-50)));
      } catch { /* ignore */ }
    }
    // upcoming 每分鐘 tick 會重算；依賴 orders/stores 即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifyOn, orders, stores, tick]);

  async function toggleNotify(on: boolean) {
    setNotifyOn(on);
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
    if (expiryInfo(p, storeById[p.store_id]).state === 'expired') {
      showToast(`「${p.name}」已過保存時限，不能下單`);
      return false;
    }
    if (p.stock <= 0) { showToast(`「${p.name}」已賣完`); return false; }
    if (cartStore && cartStore !== p.store_id) {
      showToast('一次只能訂同一家門市，請先清空購物車');
      return false;
    }
    setNotice('');
    setCart((c) => ({ ...c, [p.id]: Math.min((c[p.id] ?? 0) + qty, p.stock) }));
    showToast(`✓ 已加入購物車：${p.name} × ${qty}`);
    return true;
  }

  async function checkout() {
    if (!supabase || cartItems.length === 0) return;
    if (cartUnavailable.length > 0) {
      setCheckoutError(`「${cartUnavailable[0].product.name}」已賣完或已過保存時限，請先移除再結帳。`);
      return;
    }
    if (!profile) { setShowAuth(true); return; }
    if (isOnlinePayment(paymentMethod)) {
      // 線上付款：先進模擬付款畫面，確認付款成功後才建立訂單（避免未付款佔庫存）
      const store = cartStore ? storeById[cartStore] : undefined;
      setCheckoutError('');
      setPaying({
        method: paymentMethod, amount: payable, count: cartCount,
        storeName: store?.name ?? 'L咖啡廳',
        pickupLabel: store ? pickupInfo(store.closing_time).shortLabel : '',
        itemsLabel: cartItems.map((x) => `${x.product.name} × ${x.qty}`).join('、'),
        phase: 'confirm',
      });
      return;
    }
    await placeOrder(false);
  }

  async function confirmOnlinePay() {
    if (!paying || paying.phase === 'processing') return;
    setPaying({ ...paying, phase: 'processing' });
    await new Promise((r) => window.setTimeout(r, 1000)); // 模擬付款處理中
    await placeOrder(true);
  }

  async function placeOrder(fromOnlinePay: boolean) {
    if (!supabase || cartItems.length === 0) return;
    setBusy(true);
    setNotice('');
    setCheckoutError('');
    const items = cartItems.map((x) => ({ product_id: x.product.id, qty: x.qty }));
    let paymentSaved = true;
    let { data: result, error } = await supabase.rpc('place_order', {
      p_store_id: cartStore, p_items: items, p_coupon_id: selectedCoupon?.id ?? null,
      p_payment_method: paymentMethod,
    });
    if (error && /place_order|function|schema cache|p_payment_method/i.test(error.message)) {
      // 資料庫還沒跑 add-payment.sql：退回上一版下單（付款方式不會存入，成功畫面會提示）
      paymentSaved = false;
      ({ data: result, error } = await supabase.rpc('place_order', {
        p_store_id: cartStore, p_items: items, p_coupon_id: selectedCoupon?.id ?? null,
      }));
      if (error && !selectedCoupon && /place_order|function|schema cache/i.test(error.message)) {
        // 資料庫還沒跑 add-points.sql：退回舊版下單（無折價券）
        ({ data: result, error } = await supabase.rpc('place_order', {
          p_store_id: cartStore, p_items: items,
        }));
      }
    }
    setBusy(false);
    if (error) {
      setPaying(null); // 回到結帳視窗，購物車保留
      setCheckoutError(fromOnlinePay
        ? `下單失敗：${error.message}。這是課堂示範模擬付款，不會真的扣款，請調整購物車後再試。`
        : `下單失敗：${error.message}`);
      return;
    }
    const order = Array.isArray(result) ? result[0] : result;
    const earned = cartCount * POINTS_PER_PORTION;
    setCart({});
    setCouponId('');
    setDetail(null);
    setShowCheckout(false);
    setPaying(null);
    await data.refresh();
    setSuccessOrder({
      orderNo: order?.order_no ?? '', pickupCode: order?.pickup_code ?? '',
      discount, points: earned, paymentMethod, paymentSaved,
    });
  }

  async function redeemCoupon(fromCheckout = false) {
    if (!supabase || redeemBusy) return;
    if (!profile) { setShowAuth(true); return; }
    setRedeemBusy(true);
    const { data: redeemed, error } = await supabase.rpc('redeem_coupon');
    setRedeemBusy(false);
    const say = (msg: string) => { if (fromCheckout) setCouponMsg(msg); else setNotice(msg); };
    if (error) {
      say(/redeem_coupon|function|schema cache/i.test(error.message)
        ? '集點功能尚未開通：請先在 Supabase 執行 supabase/add-points.sql。'
        : `兌換失敗：${error.message}`);
      return;
    }
    await data.refresh();
    const newId = (Array.isArray(redeemed) ? redeemed[0] : redeemed)?.id as string | undefined;
    if (fromCheckout && newId) setCouponId(newId);
    say(fromCheckout
      ? `兌換成功！已用 ${POINTS_PER_COUPON} 點換到 NT$${COUPON_AMOUNT} 折價券並自動套用。`
      : `兌換成功！已用 ${POINTS_PER_COUPON} 點換到 NT$${COUPON_AMOUNT} 折價券，結帳時可選用。`);
  }

  async function cancelOrder(o: Order) {
    if (!supabase) return;
    const { error } = await supabase.rpc('cancel_order', { p_order_id: o.id });
    setNotice(error ? `取消失敗：${error.message}`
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
            <span className="brand-mark">L</span>
            <div>
              <div className="brand-name">L咖啡廳惜食</div>
              <div className="brand-sub">訂購惜食餐點</div>
            </div>
          </div>
          {profile ? (
            <button className="user-pill user-pill-btn" onClick={() => setTab('me')}>
              {profile.name}・{points} 點
            </button>
          ) : (
            <button className="brown topbar-btn" onClick={() => setShowAuth(true)}>登入／註冊</button>
          )}
        </div>
      </header>

      {tab === 'home' && (
        <>
          <div className="hero-wrap">
            <section className="hero">
              <div>
                <h1>今天的好食物，別讓它被丟掉。</h1>
                <p>打烊前 1 小時取餐。</p>
                <div className="hero-stats">
                  <span>{taipeiDateLabel()}</span>
                  <span>今日 {onShelf.length} 項・{totalPortions} 份</span>
                  {profile
                    ? <span>本月我拯救 {monthImpact.portions} 份</span>
                    : <button className="hero-login" onClick={() => setShowAuth(true)}>登入看我的惜食成果</button>}
                </div>
              </div>
              <div className="hero-art" aria-hidden="true"><HeroIllustration /></div>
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
                <select className="store-select" value={storeFilter} onChange={(e) => { setStoreFilter(e.target.value); scrollToFirstProduct(); }} aria-label="選擇門市">
                  <option value="all">全部門市</option>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div className="chips">
                {['全部', ...CATEGORIES].map((c) => (
                  <button key={c} className={`chip ${category === c ? 'on' : ''}`} onClick={() => { setCategory(c); scrollToFirstProduct(); }}>{c}</button>
                ))}
              </div>
            </div>
          </div>

          <main className="container">
            {notice && <div className="alert-banner">{notice}</div>}
            {upcoming.length > 0 && (
              <div className="pickup-reminder" role="status">
                <BellIcon size={18} />
                <span>
                  快到取餐時間了：{upcoming[0].store.name}
                  {pickupInfo(upcoming[0].store.closing_time).shortLabel}・
                  {pickupInfo(upcoming[0].store.closing_time).countdownLabel}，
                  取貨碼 <strong>{upcoming[0].order.pickup_code}</strong>
                </span>
                <button className="ghost" onClick={() => setTab('orders')}>看訂單</button>
              </div>
            )}
            {data.loading ? <p className="muted" style={{ marginTop: 20 }}>載入中…</p> : visible.length === 0 ? (
              <div className="empty-note product-list-anchor" ref={productListRef}>
                <div className="big">目前沒有符合的商品</div>
                <p>可購買的惜食都賣完或過保存時限了，晚一點再來看看。</p>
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
                    const pk = store ? pickupInfo(store.closing_time) : null;
                    const discountPct = p.original_price > 0
                      ? Math.round((1 - p.rescue_price / p.original_price) * 100) : 0;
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
                          {discountPct > 0 && <span className="discount-badge">-{discountPct}%</span>}
                          {p.stock > 0 && p.stock <= 3 && <span className="left-badge">只剩 {p.stock} 份</span>}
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
                            <span className="line"><StoreIcon />{store?.name.replace('L咖啡廳 ', '')}</span>
                            {pk && (
                              <span className={`line pickup ${pk.urgent ? 'urgent' : pk.state === 'during' ? 'now' : pk.state === 'before' ? 'soon' : ''}`}>
                                <ClockIcon />{pk.shortLabel}<span className={`pickup-pill ${pk.state}`}>{pk.countdownLabel}</span>
                              </span>
                            )}
                            <span className="line"><ExpiryPill product={p} store={store} /></span>
                          </div>
                          <div className="detail-hint">
                            <span>還剩 {p.stock} 份</span>
                            <span className="detail-hint-go">看詳情・成分過敏原 ›</span>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}

            <PersonalImpactCard profile={profile} monthImpact={monthImpact} impact={impact}
              onLogin={() => setShowAuth(true)} onOpen={() => setTab('impact')} />
          </main>

        </>
      )}

      {tab === 'map' && (
        <main className="container">
          <h2 style={{ margin: '16px 0 4px', fontSize: 22 }}>門市地圖</h2>
          <p className="muted">選一家門市看今天的惜食，或開 Google 地圖導航過去。</p>
          {notice && <div className="alert-banner">{notice}</div>}
          <div className="store-list">
            {stores.map((s) => {
              const pk = pickupInfo(s.closing_time);
              const storeProducts = onShelf.filter((p) => p.store_id === s.id);
              const portions = storeProducts.reduce((n, p) => n + p.stock, 0);
              const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name} ${s.address}`)}`;
              return (
                <article key={s.id} className="card store-card">
                  <div className="spread">
                    <strong className="serif" style={{ fontSize: 19 }}>{s.name}</strong>
                    <span className={`pickup-pill ${pk.state}`}>{pk.countdownLabel}</span>
                  </div>
                  <p className="store-line"><MapPinIcon size={16} />{s.address || '地址請洽門市'}</p>
                  <p className="store-line"><ClockIcon size={16} />打烊 {s.closing_time.slice(0, 5)}・{pk.shortLabel}</p>
                  <p className="store-line"><LeafIcon size={16} />今日惜食 {storeProducts.length} 項・{portions} 份</p>
                  <div className="row" style={{ marginTop: 12 }}>
                    <button onClick={() => { setStoreFilter(s.id); setTab('home'); scrollToFirstProduct(); }}>看這家商品</button>
                    <a className="btn-link ghost-link" href={mapsUrl} target="_blank" rel="noreferrer">
                      <MapPinIcon size={16} />導航
                    </a>
                  </div>
                </article>
              );
            })}
            {stores.length === 0 && <p className="muted" style={{ marginTop: 16 }}>門市資料載入中…</p>}
          </div>
        </main>
      )}

      {tab === 'orders' && (
        <main className="container">
          <h2 style={{ margin: '16px 0 12px', fontSize: 22 }}>我的訂單</h2>
          {notice && <div className="alert-banner">{notice}</div>}
          {upcoming.length > 0 && (
            <div className="pickup-reminder" role="status">
              <BellIcon size={18} />
              <span>
                快到取餐時間了：{upcoming[0].store.name}
                {pickupInfo(upcoming[0].store.closing_time).shortLabel}・
                {pickupInfo(upcoming[0].store.closing_time).countdownLabel}，
                取貨碼 <strong>{upcoming[0].order.pickup_code}</strong>
              </span>
            </div>
          )}
          {!profile ? loginGuide('登入後就能看訂單', '訂單和取貨碼都會綁在你的帳號裡。')
            : orders.length === 0 ? (
              <div className="empty-note">
                <div className="big">還沒有訂單</div>
                <p>去逛逛今日惜食，把好食物帶回家。</p>
                <button style={{ marginTop: 14 }} onClick={() => setTab('home')}>逛惜食</button>
              </div>
            ) : orders.map((o) => {
              const store = storeById[o.store_id];
              const pk = store ? pickupInfo(store.closing_time) : null;
              const soon = store && ['pending', 'preparing', 'ready'].includes(o.status)
                && minutesUntilPickup(store.closing_time) <= 30 && pk?.state !== 'after';
              return (
                <article key={o.id} className={`card ${soon ? 'order-soon' : ''}`} style={{ marginBottom: 12 }}>
                  <div className="spread">
                    <strong className="serif">{o.order_no}</strong>
                    <span className={`badge ${o.status === 'cancelled' ? 'gray' : o.status === 'ready' ? '' : o.status === 'completed' ? 'done' : o.status === 'pending' ? 'warn' : 'amber'}`}>
                      {STATUS_LABEL[o.status]}
                    </span>
                  </div>
                  <p className="muted" style={{ marginTop: 4 }}>{store?.name}・{new Date(o.created_at).toLocaleString('zh-TW')}</p>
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
                    <span>取貨碼 <strong className="serif" style={{ fontSize: 22 }}>{o.pickup_code}</strong></span>
                  </div>
                  <p className="muted" style={{ marginTop: 4 }}>
                    付款：{paymentLabel(o.payment_method)}・{paymentStatusLabel(o.payment_method, o.payment_status)}
                  </p>
                  {(o.points_earned ?? 0) > 0 && (
                    <p className="muted" style={{ marginTop: 4 }}>完成取貨已得 {o.points_earned} 點</p>
                  )}
                  <OrderTimeline order={o} />
                  {pk && o.status !== 'completed' && o.status !== 'cancelled' && (
                    <p className={`pickup ${pk.urgent ? 'urgent' : pk.state === 'during' ? 'now' : ''}`} style={{ marginTop: 6 }}>
                      {soon ? '快到取餐時間了・' : ''}{pk.shortLabel}・{pk.countdownLabel}
                    </p>
                  )}
                  {(o.status === 'pending' || o.status === 'preparing') && (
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
          {notice && <div className="alert-banner">{notice}</div>}
          {!profile ? loginGuide('登入後看你的惜食成果', '成果只算你自己拯救的餐點，還能集點換折價券。')
            : (() => {
              const level = levelFromPortions(impact.portions);
              const doneCount = orders.filter((o) => o.status === 'completed').length;
              const toCoupon = Math.max(0, POINTS_PER_COUPON - points);
              return (
                <>
                  <section className="card level-card">
                    <div className="level-head">
                      <span className="level-badge"><LeafIcon size={18} /> Lv.{level.level}</span>
                      <span className="level-title">{level.title}</span>
                      <span className="muted">{level.nextAt ? `再 ${level.toNext} 份升級` : '最高等級'}</span>
                    </div>
                    <div className="level-track"><div className="level-fill" style={{ width: `${level.progressPct}%` }} /></div>
                    <div className="tree-row" aria-hidden="true">
                      {Array.from({ length: Math.min(10, Math.max(1, Math.round(impact.trees))) }).map((_, i) => (
                        <TreeIcon key={i} size={22} />
                      ))}
                      <span className="muted">約種 {oneDecimal(impact.trees)} 棵樹</span>
                    </div>
                  </section>

                  <section className="card points-card">
                    <div className="spread">
                      <h3 style={{ fontSize: 18 }}><TicketIcon size={18} /> 集點獎勵</h3>
                      <span className="points-balance">{points} 點</span>
                    </div>
                    <p className="muted" style={{ marginTop: 6 }}>
                      完成取貨每 1 份得 {POINTS_PER_PORTION} 點，{POINTS_PER_COUPON} 點換 NT${COUPON_AMOUNT} 折價券，結帳時可折抵。
                    </p>
                    <div className="level-track" aria-hidden="true">
                      <div className="level-fill points-fill"
                        style={{ width: `${Math.min(100, (points / POINTS_PER_COUPON) * 100)}%` }} />
                    </div>
                    <div className="spread" style={{ marginTop: 12 }}>
                      <span className="muted">{toCoupon > 0 ? `再 ${toCoupon} 點就能換券` : '可以換券了！'}</span>
                      <button disabled={redeemBusy || points < POINTS_PER_COUPON} onClick={() => redeemCoupon()}>
                        {redeemBusy ? '兌換中…' : `${POINTS_PER_COUPON} 點換 NT$${COUPON_AMOUNT} 券`}
                      </button>
                    </div>
                    {coupons.length > 0 && (
                      <div className="coupon-list">
                        {coupons.map((c) => (
                          <div key={c.id} className={`coupon-row ${c.status}`}>
                            <span><TicketIcon size={16} /> {c.title}・折 {nt(c.amount)}</span>
                            <span className="muted">
                              {c.status === 'available'
                                ? (c.expires_at ? `${new Date(c.expires_at).toLocaleDateString('zh-TW')} 到期` : '可使用')
                                : c.status === 'used' ? '已使用' : '已過期'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <h3 className="report-sec">本月我的成果</h3>
                  <StatTiles tiles={[
                    { label: '拯救', value: `${monthImpact.portions} 份`, tone: 'leaf' },
                    { label: '減少浪費', value: `${oneDecimal(monthImpact.foodKg)} kg` },
                    { label: '減少碳排', value: `${oneDecimal(monthImpact.co2Kg)} kg`, sub: 'CO₂e' },
                    { label: '等於種樹', value: `${oneDecimal(monthImpact.trees)} 棵`, tone: 'sun' },
                  ]} />

                  <h3 className="report-sec">累計我的成果</h3>
                  <StatTiles tiles={[
                    { label: '拯救', value: `${impact.portions} 份`, tone: 'leaf' },
                    { label: '共省下', value: nt(moneySaved) },
                    { label: '減少浪費', value: `${oneDecimal(impact.foodKg)} kg` },
                    { label: '減少碳排', value: `${oneDecimal(impact.co2Kg)} kg`, sub: 'CO₂e' },
                    { label: '完成訂單', value: `${doneCount} 筆` },
                    { label: '等於種樹', value: `${oneDecimal(impact.trees)} 棵`, tone: 'sun' },
                  ]} />

                  <section className="card" style={{ marginTop: 16 }}>
                    <CategoryBars orders={orders} title="我拯救的分類" />
                    <MiniTrend title="近 7 天拯救趨勢（份）"
                      points={last7DayPortions(orders).map((d) => ({ label: d.label, value: d.portions }))} />
                    <p className="muted" style={{ marginTop: 10 }}>用每份的估算值計算，只算你自己的訂單。</p>
                  </section>
                </>
              );
            })()}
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
                  <span className="points-balance">{points} 點</span>
                </div>
                <div className="row" style={{ marginTop: 14 }}>
                  <button className="ghost" onClick={() => setTab('orders')}>我的訂單</button>
                  <button className="ghost" onClick={() => setTab('impact')}>惜食與集點</button>
                  <button className="ghost" onClick={() => supabase?.auth.signOut()}>登出</button>
                </div>
              </section>
              <NotifySettings notifyOn={notifyOn} notifyPerm={notifyPerm} onToggle={toggleNotify} />
            </>
          ) : (
            <>
              {loginGuide('登入後管理你的帳號', '訂單、取貨碼、惜食成果與集點都會綁在帳號裡。')}
              <NotifySettings notifyOn={notifyOn} notifyPerm={notifyPerm} onToggle={toggleNotify} />
            </>
          )}
        </main>
      )}

      {cartItems.length > 0 && !showCheckout && !successOrder && (
        <button key={`${cartCount}-${payable}`} className="cart-bar cart-bar-pop"
          onClick={(e) => { e.stopPropagation(); setCheckoutError(''); setShowCheckout(true); }}>
          <span><CartIcon size={18} /> {cartCount} 份・{nt(payable)}</span>
          <span>查看購物車・結帳 →</span>
        </button>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
      <nav className="bottom-nav" aria-label="消費者主導覽">
        {NAV.map((n) => (
          <button key={n.id} className={`bottom-nav-item ${tab === n.id ? 'on' : ''}`}
            aria-current={tab === n.id ? 'page' : undefined}
            onClick={() => { setTab(n.id); window.scrollTo({ top: 0 }); }}>
            <span className="bottom-nav-icon">{n.icon(22)}</span>
            <span className="bottom-nav-label">{n.label}</span>
            {n.id === 'orders' && activeOrders.length > 0 && (
              <span className="bottom-nav-badge">{activeOrders.length}</span>
            )}
          </button>
        ))}
      </nav>

      {showCheckout && (
        <div className="modal-back checkout-back" onClick={() => { suppressCardClickUntil.current = Date.now() + 400; setShowCheckout(false); }}>
          <div className="modal checkout-modal" role="dialog" aria-modal="true" aria-label="結帳"
            onClick={(e) => e.stopPropagation()}>
            <button className="close-x" aria-label="關閉結帳"
              onClick={() => { suppressCardClickUntil.current = Date.now() + 400; setShowCheckout(false); }}>✕</button>
            <h2>結帳</h2>
            {cartStore && storeById[cartStore] && (
              <p className="checkout-store">
                <StoreIcon />{storeById[cartStore].name}・
                {pickupInfo(storeById[cartStore].closing_time).shortLabel}・
                {pickupInfo(storeById[cartStore].closing_time).countdownLabel}
              </p>
            )}
            {checkoutError && <div className="alert-banner" role="alert" style={{ marginTop: 12 }}>{checkoutError}</div>}
            {cartUnavailable.length > 0 && (
              <div className="alert-banner" role="alert" style={{ marginTop: 12 }}>
                有商品已賣完或已過保存時限，請先移除：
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
            ) : (
              <>
                <div className="checkout-items">
                  {cartItems.map(({ product, qty }) => (
                    <div key={product.id} className="checkout-item">
                      <div className="checkout-item-main">
                        <span className="checkout-item-name">{product.name}
                          {!purchasable(product) && <span className="cart-unavailable-tag">已賣完/過期・請移除</span>}
                        </span>
                        <span className="muted">{nt(product.rescue_price)} / 份</span>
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
                      <button className="ghost checkout-remove" aria-label={`移除 ${product.name}`}
                        onClick={() => setCart((c) => ({ ...c, [product.id]: 0 }))}>移除</button>
                    </div>
                  ))}
                </div>
                <section className="checkout-sec" aria-label="付款方式">
                  <h3 className="checkout-sec-title">付款方式</h3>
                  <div className="pay-grid" role="radiogroup" aria-label="選擇付款方式">
                    {([
                      { id: 'line_pay', label: 'LINE Pay', sub: '線上付款', cls: 'pay-line' },
                      { id: 'pxpay_plus', label: '全支付', sub: '線上付款', cls: 'pay-px' },
                      { id: 'jkopay', label: '街口支付', sub: '線上付款', cls: 'pay-jko' },
                      { id: 'pay_at_store', label: '現場支付', sub: '現金／感應・取餐時付款', cls: 'pay-onsite' },
                    ] as { id: PaymentMethod; label: string; sub: string; cls: string }[]).map((m) => (
                      <button key={m.id} type="button" role="radio" aria-checked={paymentMethod === m.id}
                        className={`pay-card ${paymentMethod === m.id ? 'on' : ''}`}
                        onClick={() => setPaymentMethod(m.id)}>
                        <span className={`pay-badge ${m.cls}`}>{m.id === 'pay_at_store' ? <StoreIcon /> : m.label}</span>
                        <span className="pay-name">{m.label}</span>
                        <span className="pay-sub">{m.sub}</span>
                        {paymentMethod === m.id && <span className="pay-check">✓</span>}
                      </button>
                    ))}
                  </div>
                  <p className="muted" style={{ marginTop: 8 }}>
                    {paymentMethod === 'pay_at_store'
                      ? '到店取餐時用現金或感應支付（Apple Pay 等）付款就好。'
                      : '按下確認結帳會進入線上付款畫面，付款完成才建立訂單。課堂示範模擬付款，不會真的扣款。'}
                  </p>
                </section>
                <section className="checkout-sec" aria-label="優惠券兌換">
                  <div className="spread">
                    <h3 className="checkout-sec-title"><TicketIcon size={18} /> 優惠券</h3>
                    {profile && <span className="points-balance">{points} 點</span>}
                  </div>
                  {couponMsg && <div className="alert-banner" role="status" style={{ marginTop: 10 }}>{couponMsg}</div>}
                  {!profile ? (
                    <div className="coupon-empty">
                      <span>登入後可用點數換券、套用折價券。</span>
                      <button className="ghost" onClick={() => setShowAuth(true)}>登入</button>
                    </div>
                  ) : (
                    <>
                      {availableCoupons.length > 0 ? (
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
                      ) : (
                        <p className="muted" style={{ marginTop: 8 }}>目前沒有可用的折價券。</p>
                      )}
                      <div className="spread" style={{ marginTop: 12 }}>
                        <span className="muted">
                          {points >= POINTS_PER_COUPON
                            ? `可用 ${POINTS_PER_COUPON} 點換 NT$${COUPON_AMOUNT} 券`
                            : `再 ${POINTS_PER_COUPON - points} 點可換 NT$${COUPON_AMOUNT} 券`}
                        </span>
                        <button className="ghost" disabled={redeemBusy || points < POINTS_PER_COUPON}
                          onClick={() => redeemCoupon(true)}>
                          {redeemBusy ? '兌換中…' : '點數換券'}
                        </button>
                      </div>
                    </>
                  )}
                </section>
                <div className="checkout-totals">
                  <div className="spread"><span>小計</span><span>{nt(cartTotal)}</span></div>
                  {discount > 0 && (
                    <div className="spread"><span>折價券折抵</span><span className="coupon-off">−{nt(discount)}</span></div>
                  )}
                  <div className="spread checkout-payable"><span>實付</span><strong>{nt(payable)}</strong></div>
                </div>
                <p className="muted" style={{ marginTop: 8 }}>
                  完成取貨每 1 份得 {POINTS_PER_PORTION} 點，{POINTS_PER_COUPON} 點可換 NT${COUPON_AMOUNT} 折價券。
                  購物車只保留當天，隔日自動清空。
                </p>
                <div className="checkout-actions">
                  <button className="ghost" onClick={() => setShowCheckout(false)}>繼續逛逛</button>
                  <button className="checkout-btn" disabled={busy || cartUnavailable.length > 0}
                    onClick={(e) => { e.stopPropagation(); checkout(); }}>
                    {busy ? '下單中…' : !profile ? '登入後結帳' : isOnlinePayment(paymentMethod) ? `前往付款・${nt(payable)}` : `確認結帳・${nt(payable)}`}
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
              <div className="spread"><span>共</span><strong>{paying.count} 份</strong></div>
              {paying.pickupLabel && <div className="spread"><span>取餐</span><strong>{paying.pickupLabel}</strong></div>}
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
            <p className="muted" style={{ marginTop: 6 }}>訂單 {successOrder.orderNo}，請於取餐時段到店取貨。</p>
            <div className="success-code">
              <span>取貨碼</span>
              <strong>{successOrder.pickupCode}</strong>
            </div>
            <p style={{ textAlign: 'center', marginTop: 6, fontWeight: 800 }}>
              付款方式：{paymentLabel(successOrder.paymentMethod)}・
              {successOrder.paymentMethod === 'pay_at_store' ? '取餐時付款（現金／感應）' : '已線上付款（示範）'}
            </p>
            {!successOrder.paymentSaved && (
              <p className="muted" style={{ textAlign: 'center', marginTop: 6 }}>
                提醒：資料庫尚未執行 supabase/add-payment.sql，這筆訂單的付款方式沒有存入店家後台。
              </p>
            )}
            {successOrder.discount > 0 && <p className="coupon-off" style={{ textAlign: 'center' }}>已折抵 {nt(successOrder.discount)}</p>}
            <p className="muted" style={{ textAlign: 'center', marginTop: 6 }}>完成取貨可得 {successOrder.points} 點。</p>
            <div className="checkout-actions">
              <button className="ghost" onClick={() => setSuccessOrder(null)}>繼續逛逛</button>
              <button className="checkout-btn" onClick={() => { setSuccessOrder(null); setTab('orders'); window.scrollTo({ top: 0 }); }}>
                看我的訂單
              </button>
            </div>
          </div>
        </div>
      )}
      {detail && (
        <ProductDetail product={detail} store={storeById[detail.store_id]}
          inCart={cart[detail.id] ?? 0}
          onClose={closeDetail}
          onAdd={(qty) => { if (addToCart(detail, qty)) closeDetail(); }} />
      )}
      {showAuth && <CustomerAuthModal onClose={() => setShowAuth(false)} onDone={() => data.refresh()} />}
      {cancelTarget && (
        <ConfirmModal
          title="取消這筆訂單？"
          message={`確定要取消訂單 ${cancelTarget.order_no} 嗎？取消後商品份數會自動加回，取貨碼也會失效${(cancelTarget.discount_amount ?? 0) > 0 ? '，折價券會退回' : ''}。`}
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

/** 商品詳情彈窗：大圖、價格、保存/取餐、成分、過敏原、份量/熱量、加入購物車 */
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
  const pk = store ? pickupInfo(store.closing_time) : null;
  const expired = expiryInfo(product, store).state === 'expired';
  const info = foodInfo(product);
  const discountPct = product.original_price > 0
    ? Math.round((1 - product.rescue_price / product.original_price) * 100) : 0;
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal detail-modal" role="dialog" aria-modal="true" aria-label={`${product.name} 詳情`}
        onClick={(e) => e.stopPropagation()}>
        <button className="close-x" aria-label="關閉詳情" onClick={onClose}>✕</button>
        <div className="detail-thumb">
          <ProductIllustration name={product.name} category={product.category} />
          {discountPct > 0 && <span className="discount-badge">-{discountPct}%</span>}
          {expired && <span className="soldout-veil">已過保存時限</span>}
          {!expired && product.stock <= 0 && <span className="soldout-veil">已賣完</span>}
        </div>
        <div className="spread" style={{ alignItems: 'flex-start', marginTop: 14 }}>
          <div>
            <h2>{product.name}</h2>
            <p className="muted">{product.category}・{store?.name}</p>
          </div>
          <span style={{ textAlign: 'right', flex: '0 0 auto' }}>
            <span className="price">{nt(product.rescue_price)}</span>
            <span className="was">{nt(product.original_price)}</span>
          </span>
        </div>
        {product.description && product.description !== '打烊前惜食價' && <p style={{ marginTop: 8 }}>{product.description}</p>}
        <div className="product-meta" style={{ marginTop: 12 }}>
          {pk && (
            <span className={`line pickup ${pk.urgent ? 'urgent' : pk.state === 'during' ? 'now' : pk.state === 'before' ? 'soon' : ''}`}>
              <ClockIcon />{pk.shortLabel}<span className={`pickup-pill ${pk.state}`}>{pk.countdownLabel}</span>
            </span>
          )}
          <span className="line"><ExpiryPill product={product} store={store} />
            <span>還剩 {product.stock} 份</span></span>
        </div>
        <div className="report-rows" style={{ marginTop: 14 }}>
          <div className="report-row detail-row"><span>成分</span><strong>{info.ingredients}</strong></div>
          <div className="report-row detail-row"><span>過敏原</span><strong>{info.allergens}</strong></div>
          <div className="report-row detail-row"><span>份量</span><strong>{info.serving}</strong></div>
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
        {inCart > 0 && !expired && product.stock > 0 && (
          <p className="muted" style={{ marginTop: 8, textAlign: 'center' }}>購物車已有 {inCart} 份</p>
        )}
      </div>
    </div>
  );
}

/** 通知設定：取貨前 30 分鐘提醒（瀏覽器通知 + 頁面內提醒） */
function NotifySettings({ notifyOn, notifyPerm, onToggle }: {
  notifyOn: boolean; notifyPerm: string; onToggle: (on: boolean) => void;
}) {
  return (
    <section className="card" style={{ marginTop: 14 }}>
      <div className="spread">
        <h3 style={{ fontSize: 18 }}><BellIcon size={18} /> 通知設定</h3>
        <button className={`toggle-pill ${notifyOn ? 'on' : ''}`} aria-pressed={notifyOn}
          onClick={() => onToggle(!notifyOn)}>
          {notifyOn ? '已開啟' : '已關閉'}
        </button>
      </div>
      <p style={{ marginTop: 8, fontWeight: 700 }}>取貨前 30 分鐘提醒</p>
      <p className="muted" style={{ marginTop: 4 }}>
        開啟後，取餐時段開始前 30 分鐘會跳瀏覽器通知，訂單頁和首頁也會顯示提醒。
        瀏覽器通知需要你允許通知權限，而且要保持這個頁面開啟才收得到；把瀏覽器完全關閉時無法保證推播。
      </p>
      {notifyOn && notifyPerm === 'denied' && (
        <p className="error">瀏覽器目前封鎖通知，請到瀏覽器設定把本站通知改為允許；頁面內提醒仍會顯示。</p>
      )}
      {notifyOn && notifyPerm === 'unsupported' && (
        <p className="error">這個瀏覽器不支援通知，將只顯示頁面內提醒。</p>
      )}
      {notifyOn && notifyPerm === 'granted' && (
        <p className="muted" style={{ marginTop: 6 }}>通知權限已允許，記得保持頁面開啟。</p>
      )}
    </section>
  );
}
