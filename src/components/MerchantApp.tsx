import { useEffect, useMemo, useRef, useState } from 'react';
import { isTimeoutError, supabase, withTimeout } from '../lib/supabase';
import { useData, useMinuteTick } from '../lib/useData';
import { CATEGORIES, DailyListing, Order, OrderStatus, Product, STATUS_LABEL, Store, paymentLabel, paymentStatusLabel } from '../lib/types';
import {
  expiryFromChoice, expiryInfo, impactFromOrders, monthOrders, nt, oneDecimal,
  orderPickupInfo, orderTaipeiDate, productPickupRange, productUnavailableReason,
  ShelfLifeChoice, storeShortName, taipeiDateLabel, taipeiDateStr,
} from '../lib/logic';
import { CategoryBars, ConfirmModal, ExpiryPill, LoadErrorBanner, ListedSoldTrend, LoadingSkeleton, OrderTimeline, StatTiles, StoreSearchSelect, SustainabilityCard } from './shared';
import { BagIcon, BoltIcon, ChartIcon, HomeIcon, PeopleIcon, ProductIllustration, ReceiptIcon } from './illustrations';

type Tab = 'overview' | 'orders' | 'products' | 'reports' | 'consumers';
const TABS: { id: Tab; label: string; short: string; icon: () => JSX.Element }[] = [
  { id: 'overview', label: '總覽', short: '總覽', icon: () => <HomeIcon /> },
  { id: 'orders', label: '訂單管理', short: '訂單', icon: () => <ReceiptIcon /> },
  { id: 'products', label: '商品管理', short: '商品', icon: () => <BagIcon /> },
  { id: 'reports', label: '數據報表', short: '報表', icon: () => <ChartIcon /> },
  { id: 'consumers', label: '消費者惜食', short: '惜食', icon: () => <PeopleIcon /> },
];

export default function MerchantApp() {
  const data = useData();
  useMinuteTick();
  const { profile, stores, products, orders, daily, stats } = data;
  const [tab, setTab] = useState<Tab>('overview');
  const [storeFilter, setStoreFilter] = useState<'all' | string>('all');
  const [notice, setNotice] = useState('');
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const storeById = useMemo(() => Object.fromEntries(stores.map((s) => [s.id, s])), [stores]);
  const today = taipeiDateStr();
  const todayOrders = orders.filter((o) => orderTaipeiDate(o) === today && o.status !== 'cancelled');
  const processing = orders.filter((o) => ['pending', 'preparing', 'ready'].includes(o.status));
  const boardProcessing = storeFilter === 'all' ? processing : processing.filter((o) => o.store_id === storeFilter);
  // 販售中但消費者買不到（賣完/過期/保存期限太早/取餐時間已過）：後台提醒店家處理
  const unavailable = products.filter((x) => x.is_on_shelf &&
    productUnavailableReason(x, storeById[x.store_id]) !== null);

  if (!profile || profile.role !== 'merchant') {
    return <MerchantLogin onDone={() => data.refresh()} loadError={data.loadError} retrying={data.retrying} onRetry={() => data.refresh({ manual: true })} />;
  }

  async function advance(o: Order, status: OrderStatus) {
    if (!supabase) return;
    const { error } = await supabase.rpc('update_order_status', { p_order_id: o.id, p_status: status });
    setNotice(error ? `操作失敗：${error.message}` : `訂單 ${o.order_no} 已更新為「${STATUS_LABEL[status]}」`);
    await data.refresh();
  }
  async function cancel(o: Order) {
    if (!supabase) return;
    const { error } = await supabase.rpc('cancel_order', { p_order_id: o.id });
    setNotice(error ? `取消失敗：${error.message}` : `訂單 ${o.order_no} 已取消，份數已加回`);
    await data.refresh();
  }

  const orderCard = (o: Order) => {
    const store = storeById[o.store_id];
    const pk = orderPickupInfo(o, store, products);
    return (
      <div key={o.id} className={`order-card ${pk?.urgent && o.status !== 'completed' ? 'urgent' : ''}`}>
        <div className="spread"><strong>{o.customer_name}</strong>
          <span className={`badge ${o.status === 'pending' ? 'warn' : o.status === 'preparing' ? 'amber' : o.status === 'cancelled' ? 'gray' : o.status === 'completed' ? 'done' : ''}`}>{STATUS_LABEL[o.status]}</span></div>
        <p className="muted">{storeShortName(store?.name)}</p>
        {(o.order_items ?? []).map((it) => (
          <div key={it.id} className="spread"><span>{it.name_snapshot} × {it.qty}</span><span>{nt(it.price * it.qty)}</span></div>
        ))}
        {(o.discount_amount ?? 0) > 0 && (
          <div className="spread"><span>折價券</span><span className="coupon-off">−{nt(o.discount_amount ?? 0)}</span></div>
        )}
        <div className="spread" style={{ marginTop: 6 }}>
          <span>付款</span>
          <span className={`badge ${o.payment_method && o.payment_method !== 'pay_at_store' && o.payment_method !== 'onsite' ? '' : 'amber'}`}>
            {paymentLabel(o.payment_method)}・{paymentStatusLabel(o.payment_method, o.payment_status)}
          </span>
        </div>
        <div className="spread" style={{ marginTop: 6 }}>
          <span>合計 <span className="amount">{nt(o.total)}</span></span>
          {(o.points_earned ?? 0) > 0 && <span className="muted">已發 {o.points_earned} 點</span>}
        </div>
        {o.note && <p className="muted" style={{ marginTop: 6 }}>備註：{o.note}</p>}
        <OrderTimeline order={o} compact />
        <p className={`pickup ${pk.urgent && o.status !== 'completed' && o.status !== 'cancelled' ? 'urgent' : pk.state === 'during' ? 'now' : ''}`} style={{ marginTop: 8 }}>
          {pk.shortLabel}・{pk.countdownLabel}
        </p>
        <div className="row order-actions" style={{ marginTop: 12 }}>
          {o.status === 'pending' && <button className="brown" onClick={() => advance(o, 'preparing')}>確認訂單</button>}
          {o.status === 'preparing' && <button className="brown" onClick={() => advance(o, 'ready')}>完成準備</button>}
          {['pending', 'preparing'].includes(o.status) && (
            <button className="ghost" onClick={() => setCancelTarget(o)}>取消</button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div>
      <header className="admin-topbar">
        <div className="inner">
          <div className="brand">
            <span className="brand-mark cream">L</span>
            <div>
              <div className="brand-name">L咖啡廳門市後台</div>
              <div className="brand-date">{taipeiDateLabel()}</div>
            </div>
          </div>
          <div className="row">
            <span className="user-pill" style={{ background: 'rgba(255,255,255,.15)', color: '#fff8ec' }}>{profile.name}</span>
            <button className="topbar-btn" style={{ background: '#fff8ec', color: '#4a2c1a', fontWeight: 900 }}
              onClick={() => supabase?.auth.signOut()}>登出</button>
          </div>
        </div>
      </header>

      <div className="admin-layout">
        <aside className="admin-side">
          <nav className="admin-nav" aria-label="店家後台分頁">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? 'on' : ''}
                onClick={() => { setTab(t.id); data.clearNewOrderAlert(); }}>
                {t.icon()}
                <span className="nav-full">{t.label}</span><span className="nav-short">{t.short}</span>
                {t.id === 'orders' && processing.length > 0 && <span className="nav-badge">{processing.length}</span>}
                {t.id === 'products' && unavailable.length > 0 && <span className="nav-badge">{unavailable.length}</span>}
              </button>
            ))}
          </nav>
        </aside>

        <main className="admin-main">
        {data.newOrderAlert > 0 && (
          <div className="alert-banner">新訂單 {data.newOrderAlert} 筆
            <button className="ghost" style={{ marginLeft: 10 }} onClick={() => { setStoreFilter('all'); setTab('orders'); data.clearNewOrderAlert(); }}>查看</button>
          </div>
        )}
        {data.loadError && <LoadErrorBanner message={data.loadError} retrying={data.retrying} onRetry={() => data.refresh({ manual: true })} />}
        {data.retrying && <LoadingSkeleton rows={2} label="重試載入後台資料中" />}
        {notice && <div className="alert-banner">{notice}</div>}

        {tab === 'overview' && (
          <>
            <h2 className="admin-title">總覽</h2>
            {unavailable.length > 0 && (
              <div className="alert-banner unavailable-banner" role="alert">
                有 {unavailable.length} 項商品消費者買不到，消費者端看不到：
                {unavailable.slice(0, 4).map((x) =>
                  `${x.name}（${productUnavailableReason(x, storeById[x.store_id])}）`).join('、')}
                {unavailable.length > 4 ? ` 等 ${unavailable.length} 項` : ''}。
                請到商品管理補貨、調整保存時限或下架。
                <button className="ghost" style={{ marginLeft: 10 }} onClick={() => setTab('products')}>去處理</button>
              </div>
            )}
            <PickupQrPanel orders={orders} stores={stores} products={products} refresh={data.refresh} />
            <div className="kpis" style={{ marginTop: 16 }}>
              <div className="card kpi"><div className="kpi-label">今日賣出總額</div><div className="num">{nt(todayOrders.reduce((s, o) => s + o.total, 0))}</div></div>
              <div className="card kpi"><div className="kpi-label">今日訂單</div><div className="num">{todayOrders.length} 筆</div></div>
              <div className="card kpi"><div className="kpi-label">處理中訂單</div><div className="num">{processing.length} 筆</div></div>
              <div className="card kpi"><div className="kpi-label">販售中商品</div><div className="num">{products.filter((p) => p.is_on_shelf).length} 項</div></div>
            </div>


            <section className="card" style={{ marginTop: 16 }}>
            <h3 style={{ fontSize: 18 }}>處理中</h3>
            <StoreChips stores={stores} value={storeFilter} onChange={setStoreFilter} counts={waitingCounts(orders)} />
            <div className="board">
              {(['pending', 'preparing', 'ready'] as OrderStatus[]).map((st) => (
                <section key={st} className="board-col">
                  <h3><span className={`badge ${st === 'pending' ? 'warn' : st === 'preparing' ? 'amber' : ''}`}>{STATUS_LABEL[st]}</span>
                    <span className="muted">{boardProcessing.filter((o) => o.status === st).length} 筆</span></h3>
                  {boardProcessing.filter((o) => o.status === st).length === 0
                    ? <p className="muted">目前沒有</p>
                    : boardProcessing.filter((o) => o.status === st).map(orderCard)}
                </section>
              ))}
            </div>
            </section>

          </>
        )}

        {tab === 'orders' && (
          <OrdersTab orders={orders} stores={stores} products={products} storeById={storeById} renderCard={orderCard}
            refresh={data.refresh} storeFilter={storeFilter} setStoreFilter={setStoreFilter} />
        )}
        {tab === 'products' && (
          <ProductsTab products={products} stores={stores} storeById={storeById}
            profileStoreId={profile.store_id} refresh={data.refresh} setNotice={setNotice}
            storeFilter={storeFilter} setStoreFilter={setStoreFilter} />
        )}
        {tab === 'reports' && (
          <ReportsTab orders={orders} products={products} daily={daily} stats={stats} stores={stores}
            storeFilter={storeFilter} setStoreFilter={setStoreFilter} />
        )}
        {tab === 'consumers' && <ConsumersTab orders={orders} products={products} />}
        </main>
      </div>
      {cancelTarget && (
        <ConfirmModal
          title="取消這筆訂單？"
          message={`確定要取消訂單 ${cancelTarget.order_no}（${cancelTarget.customer_name}）嗎？取消後商品份數會自動加回。`}
          confirmLabel="確定取消訂單"
          busy={cancelBusy}
          onCancel={() => setCancelTarget(null)}
          onConfirm={async () => {
            setCancelBusy(true);
            await cancel(cancelTarget);
            setCancelBusy(false);
            setCancelTarget(null);
          }}
        />
      )}
    </div>
  );
}


/** 各門市處理中訂單數（分店 chips 徽章用） */
function waitingCounts(orders: Order[]): Record<string, number> {
  const counts: Record<string, number> = { all: 0 };
  for (const o of orders) {
    if (!['pending', 'preparing', 'ready'].includes(o.status)) continue;
    counts.all += 1;
    counts[o.store_id] = (counts[o.store_id] ?? 0) + 1;
  }
  return counts;
}

/** 選擇分店：全台門市多，改縣市＋關鍵字搜尋（結果上限 30 家），徽章數字由各頁傳入 */
function StoreChips({ stores, value, onChange, counts }: {
  stores: Store[];
  value: 'all' | string; onChange: (v: 'all' | string) => void;
  counts: Record<string, number>;
}) {
  return (
    <div style={{ marginTop: 10, maxWidth: 460 }}>
      <StoreSearchSelect stores={stores} value={value} allowAll counts={counts}
        label="選擇分店" onChange={(v) => onChange(v as 'all' | string)} />
    </div>
  );
}

/** 掃 QR 取貨大區塊：總覽最上方與訂單管理共用。掃到先看摘要、確認後才完成。 */
function PickupQrPanel({ orders, stores, products, refresh }: {
  orders: Order[]; stores: Store[]; products: Product[]; refresh: () => Promise<unknown>;
}) {
  const [scanning, setScanning] = useState(false);
  const [cameraMsg, setCameraMsg] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; order?: Order } | null>(null);
  const [pending, setPending] = useState<Order | null>(null);
  const [candidates, setCandidates] = useState<Order[]>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | undefined>(undefined);
  const lastScanRef = useRef(0);
  const handledRef = useRef(false);

  function stopCamera() {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = undefined;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setScanning(false);
  }
  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  function chooseOrder(order: Order) {
    setCandidates([]);
    if (order.status === 'completed') {
      setPending(null);
      setResult({ ok: false, text: `訂單 ${order.order_no} 已完成取貨` });
      return;
    }
    if (order.status === 'cancelled') {
      setPending(null);
      setResult({ ok: false, text: `訂單 ${order.order_no} 已取消` });
      return;
    }
    setResult(null);
    setPending(order);
  }

  function handleScanned(raw: string) {
    if (handledRef.current) return;
    const match = raw.trim().match(/^lcafe:order:([0-9a-fA-F-]{36}):(\d{4})$/);
    if (!match) {
      setResult({ ok: false, text: '這不是 L咖啡廳取貨 QR Code，請再掃一次' });
      return;
    }
    handledRef.current = true;
    stopCamera();
    const order = orders.find((o) => o.id === match[1]);
    if (!order) {
      setPending(null);
      setResult({ ok: false, text: '找不到這筆訂單，可能不是本門市訂單，請重新整理後再試' });
      return;
    }
    if (order.pickup_code !== match[2]) {
      setPending(null);
      setResult({ ok: false, text: 'QR Code 驗證不正確，請請客人重新出示訂單頁 QR' });
      return;
    }
    chooseOrder(order);
  }

  async function startCamera() {
    setResult(null);
    setPending(null);
    setCandidates([]);
    setCameraMsg('');
    handledRef.current = false;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCameraMsg('這個瀏覽器或網址不支援相機掃碼（需 HTTPS）。請改用手機 Chrome／Safari 開後台，或用下方手動備案。');
      setManualOpen(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } }, audio: false,
      });
      streamRef.current = stream;
      setScanning(true);
      // 等 video 元素渲染後再綁定串流
      window.setTimeout(async () => {
        const video = videoRef.current;
        if (!video || !streamRef.current) return;
        video.srcObject = streamRef.current;
        try { await video.play(); } catch { /* 使用者手勢後通常可播放 */ }
        const Detector = (window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => {
            detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]>;
          };
        }).BarcodeDetector;
        let detector: InstanceType<NonNullable<typeof Detector>> | null = null;
        try { detector = Detector ? new Detector({ formats: ['qr_code'] }) : null; } catch { detector = null; }
        // 不支援 BarcodeDetector（例如 iOS Safari）時，動態載入 jsQR 解碼
        const jsQR = detector ? null : (await import('jsqr')).default;
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const loop = async () => {
          if (!streamRef.current || handledRef.current) return;
          const now = performance.now();
          if (video.readyState >= 2 && now - lastScanRef.current > 220) {
            lastScanRef.current = now;
            try {
              if (detector) {
                const found = await detector.detect(video);
                if (found[0]?.rawValue) { handleScanned(found[0].rawValue); return; }
              } else if (jsQR && ctx && video.videoWidth > 0) {
                const scale = Math.min(1, 720 / video.videoWidth);
                canvas.width = Math.round(video.videoWidth * scale);
                canvas.height = Math.round(video.videoHeight * scale);
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const found = jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' });
                if (found?.data) { handleScanned(found.data); return; }
              }
            } catch { /* 單幀解碼失敗就下一幀再試 */ }
          }
          rafRef.current = requestAnimationFrame(loop);
        };
        rafRef.current = requestAnimationFrame(loop);
      }, 60);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      setCameraMsg(name === 'NotAllowedError'
        ? '相機權限被拒絕。請到瀏覽器設定允許相機後再掃，或用下方手動備案。'
        : name === 'NotFoundError'
          ? '找不到相機。請改用有相機的手機，或用下方手動備案。'
          : '相機開啟失敗，請重新整理後再試，或用下方手動備案。');
      setManualOpen(true);
      stopCamera();
    }
  }

  async function verify(order: Order) {
    if (!supabase || busy) return;
    setBusy(true);
    const { error } = await supabase.rpc('verify_pickup', {
      p_order_id: order.id, p_code: order.pickup_code,
    });
    setBusy(false);
    if (error) {
      setResult({ ok: false, text: `無法完成取貨：${error.message}` });
      return;
    }
    setPending(null);
    setCandidates([]);
    setCode('');
    setResult({ ok: true, text: '取貨完成', order });
    await refresh();
  }

  function submitManual() {
    const c = code.trim();
    if (!/^\d{4}$/.test(c)) {
      setResult({ ok: false, text: '請輸入 4 位數備案碼' });
      return;
    }
    const rank = (o: Order) => (o.status === 'ready' ? 0 : o.status === 'preparing' ? 1 : 2);
    const matches = orders
      .filter((o) => o.pickup_code === c && ['pending', 'preparing', 'ready'].includes(o.status))
      .sort((a, b) => rank(a) - rank(b) || b.created_at.localeCompare(a.created_at));
    if (matches.length === 0) {
      const done = orders.find((o) => o.pickup_code === c && o.status === 'completed');
      const cancelled = orders.find((o) => o.pickup_code === c && o.status === 'cancelled');
      setPending(null);
      setResult({
        ok: false,
        text: done ? `訂單 ${done.order_no} 已完成取貨` : cancelled ? `訂單 ${cancelled.order_no} 已取消` : '找不到這筆訂單，請再確認',
      });
      return;
    }
    if (matches.length > 1) {
      setPending(null);
      setCandidates(matches);
      setResult({ ok: false, text: '有多筆相同備案碼，請選正確的訂單' });
      return;
    }
    chooseOrder(matches[0]);
  }

  const pendingStore = pending ? stores.find((s) => s.id === pending.store_id) : undefined;
  const pendingPk = pending ? orderPickupInfo(pending, pendingStore, products) : null;

  return (
    <section className="card pickup-panel" aria-label="掃 QR 取貨">
      <h3 className="pickup-panel-title">掃 QR 取貨</h3>
      {!scanning ? (
        <button className="pickup-scan-btn" onClick={startCamera}>📷 開相機掃客人的 QR</button>
      ) : (
        <div className="qr-scanner">
          <video ref={videoRef} playsInline muted aria-label="相機掃描畫面" />
          <span className="qr-scanner-frame" aria-hidden="true" />
          <button className="ghost qr-scanner-stop" onClick={stopCamera}>停止掃描</button>
        </div>
      )}
      {cameraMsg && <p className="pickup-camera-msg" role="alert">{cameraMsg}</p>}

      {pending && pendingPk && (
        <div className="pickup-confirm" role="status">
          <strong>確認這筆訂單</strong>
          <span>{pending.order_no}・{pending.customer_name}・{pendingStore?.name}</span>
          <span>{(pending.order_items ?? []).map((it) => `${it.name_snapshot} × ${it.qty}`).join('、')}</span>
          <span>{pendingPk.shortLabel}・{pendingPk.countdownLabel}・合計 {nt(pending.total)}</span>
          <span>{paymentLabel(pending.payment_method)}・{paymentStatusLabel(pending.payment_method, pending.payment_status)}</span>
          {pending.note && <span>備註：{pending.note}</span>}
          <div className="row" style={{ marginTop: 10 }}>
            <button className="pickup-verify-btn" disabled={busy} onClick={() => verify(pending)}>
              {busy ? '處理中…' : '確認完成取貨'}
            </button>
            <button className="ghost" disabled={busy} onClick={() => setPending(null)}>取消</button>
          </div>
        </div>
      )}
      {candidates.length > 1 && (
        <div className="pickup-candidates">
          {candidates.map((o) => (
            <button key={o.id} className="ghost" disabled={busy} onClick={() => chooseOrder(o)}>
              {o.order_no}・{o.customer_name}・{STATUS_LABEL[o.status]}
            </button>
          ))}
        </div>
      )}
      {result && (
        <div className={`pickup-result ${result.ok ? 'ok' : 'err'}`} role="status">
          {result.ok && result.order ? (
            <>
              <strong>✓ 取貨完成</strong>
              <span>{result.order.order_no}・{result.order.customer_name}</span>
              <span>{(result.order.order_items ?? []).map((it) => `${it.name_snapshot} × ${it.qty}`).join('、')}</span>
            </>
          ) : (
            <strong>{result.text}</strong>
          )}
        </div>
      )}

      <button type="button" className="pickup-manual-link" aria-expanded={manualOpen}
        onClick={() => setManualOpen(!manualOpen)}>
        掃不到？手動輸入備案
      </button>
      {manualOpen && (
        <div className="pickup-panel-row" style={{ marginTop: 10 }}>
          <input
            className="pickup-code-input"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={4}
            placeholder="輸入 4 位備案碼"
            aria-label="手動備案碼"
            value={code}
            onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 4)); setResult(null); setCandidates([]); }}
            onKeyDown={(e) => { if (e.key === 'Enter') submitManual(); }}
          />
          <button className="pickup-verify-btn" disabled={busy} onClick={submitManual}>找訂單</button>
        </div>
      )}
    </section>
  );
}

function MerchantLogin({ onDone, loadError, retrying, onRetry }: { onDone: () => void; loadError?: string | null; retrying?: boolean; onRetry?: () => Promise<unknown> }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function login(loginEmail: string, loginPassword: string, isDemo = false) {
    if (!supabase || busy) return;
    setError('');
    setBusy(true);
    try {
      const { error: e } = await withTimeout(supabase.auth.signInWithPassword({
        email: loginEmail,
        password: loginPassword,
      }));
      if (e) throw e;
      onDone();
    } catch (err) {
      setError(isTimeoutError(err) ? '連線逾時，請重新整理或稍後再試'
        : isDemo
        ? '示範店家登入失敗，請確認已依 README 建立 merchant@lcafe.example 示範店家帳號，並完成 profiles 設定後再試一次。'
        : '登入失敗，請確認電子信箱與密碼是否正確，或聯絡平台管理員確認店家帳號是否已開通。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="setup">
      <div className="card login-card">
        <div className="brand" style={{ marginBottom: 14 }}><span className="brand-mark">L</span><span className="brand-name">L咖啡廳門市後台</span></div>
        <h1>歡迎回來，今天也一起惜食。</h1>
        {loadError && onRetry && <LoadErrorBanner message={loadError} retrying={retrying} onRetry={onRetry} />}
        {retrying && <LoadingSkeleton rows={1} label="重試連線中" />}
        
        <button
          type="button"
          className="demo-btn"
          disabled={busy}
          onClick={() => login(
            import.meta.env.VITE_DEMO_MERCHANT_EMAIL || 'merchant@lcafe.example',
            import.meta.env.VITE_DEMO_MERCHANT_PASSWORD || 'demo1234',
            true,
          )}
        >
          {busy ? '登入中…' : <><BoltIcon />示範店家一鍵登入</>}
        </button>
        
        <label>電子信箱</label>
        <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" />
        <label>密碼</label>
        <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" />
        {error && <p className="error">{error}</p>}
        <button className="brown" style={{ width: '100%', marginTop: 16 }} disabled={busy}
          onClick={() => login(email, password)}>
          {busy ? '登入中…' : '登入後台'}
        </button>
      </div>
    </div>
  );
}

function OrdersTab({ orders, stores, products, storeById, renderCard, refresh, storeFilter, setStoreFilter }: {
  orders: Order[]; stores: Store[]; products: Product[];
  storeById: Record<string, { name: string }>; renderCard: (o: Order) => JSX.Element;
  refresh: () => Promise<unknown>;
  storeFilter: 'all' | string; setStoreFilter: (v: 'all' | string) => void;
}) {
  const [status, setStatus] = useState<'all' | OrderStatus>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'new' | 'old' | 'amount'>('new');
  const storeOrders = storeFilter === 'all' ? orders : orders.filter((o) => o.store_id === storeFilter);
  const filtered = storeOrders
    .filter((o) => status === 'all' || o.status === status)
    .filter((o) => o.order_no.includes(query) || o.customer_name.includes(query) ||
      (storeById[o.store_id]?.name ?? '').includes(query))
    .sort((a, b) => sort === 'amount' ? b.total - a.total
      : sort === 'old' ? a.created_at.localeCompare(b.created_at)
      : b.created_at.localeCompare(a.created_at));
  return (
    <>
      <h2 className="admin-title">訂單管理</h2>
      <StoreChips stores={stores} value={storeFilter} onChange={setStoreFilter} counts={waitingCounts(orders)} />
      <div style={{ marginTop: 12 }}>
        <PickupQrPanel orders={orders} stores={stores} products={products} refresh={refresh} />
      </div>
      <div className="chips" style={{ margin: '12px 0' }}>
        {(['all', 'pending', 'preparing', 'ready', 'completed', 'cancelled'] as const).map((s) => (
          <button key={s} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>
            {s === 'all' ? '全部' : STATUS_LABEL[s]}（{s === 'all' ? storeOrders.length : storeOrders.filter((o) => o.status === s).length}）
          </button>
        ))}
      </div>
      <div className="row" style={{ marginBottom: 14 }}>
        <input style={{ flex: 2 }} placeholder="搜尋訂單／消費者" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select style={{ flex: 1 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="new">最新優先</option><option value="old">最舊優先</option><option value="amount">金額高到低</option>
        </select>
      </div>
      {filtered.length === 0
        ? <p className="muted">{storeFilter === 'all' ? '沒有符合的訂單。' : '這間門市沒有符合的訂單。'}</p>
        : filtered.map(renderCard)}
    </>
  );
}

function ProductsTab({ products, stores, storeById, profileStoreId, refresh, setNotice, storeFilter, setStoreFilter }: {
  products: Product[]; stores: Store[];
  storeById: Record<string, Store>; profileStoreId: string | null;
  refresh: () => Promise<unknown>; setNotice: (s: string) => void;
  storeFilter: 'all' | string; setStoreFilter: (v: 'all' | string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'on' | 'off'>('all');
  const [category, setCategory] = useState<'all' | string>('all');
  const [sort, setSort] = useState<'default' | 'expiry' | 'price'>('default');
  // 新增商品預設門市：綁定門市優先，其次已有商品的門市（示範分店），最後才第一家
  const defaultAddStoreId = profileStoreId ?? products[0]?.store_id ?? stores[0]?.id ?? '';
  const [form, setForm] = useState({
    id: '', store_id: defaultAddStoreId, name: '', category: CATEGORIES[0] as string,
    description: '', original_price: 110, rescue_price: 65, stock: 5,
    ingredients: '', allergens: '', calories: '' as string,
    shelfLife: 'closing' as ShelfLifeChoice | 'keep', existingExpiresAt: '' as string,
  });
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  // 大分類＝分店，小分類＝該分店的商品分類
  const branchProducts = storeFilter === 'all' ? products : products.filter((p) => p.store_id === storeFilter);
  const productCounts: Record<string, number> = { all: products.length };
  for (const p of products) productCounts[p.store_id] = (productCounts[p.store_id] ?? 0) + 1;
  const categoryCounts: Record<string, number> = { all: branchProducts.length };
  for (const p of branchProducts) categoryCounts[p.category] = (categoryCounts[p.category] ?? 0) + 1;
  const filtered = branchProducts
    .filter((p) => category === 'all' || p.category === category)
    .filter((p) => filter === 'all' || (filter === 'on') === p.is_on_shelf)
    .filter((p) => p.name.includes(query))
    .sort((a, b) => sort === 'price' ? a.rescue_price - b.rescue_price
      : sort === 'expiry'
        ? expiryInfo(a, storeById[a.store_id]).minutesLeft - expiryInfo(b, storeById[b.store_id]).minutesLeft
        : 0);
  // 剩餘商品價格列表彙總（目前篩選範圍、販售中）
  const remaining = filtered.filter((p) => p.is_on_shelf);
  const unavailableInBranch = branchProducts.filter((x) => x.is_on_shelf &&
    productUnavailableReason(x, storeById[x.store_id]) !== null);
  const remainPortions = remaining.reduce((s, p) => s + p.stock, 0);
  const remainOriginal = remaining.reduce((s, p) => s + p.original_price * p.stock, 0);
  const remainRescue = remaining.reduce((s, p) => s + p.rescue_price * p.stock, 0);
  const pickStore = (v: 'all' | string) => {
    setStoreFilter(v);
    if (v !== 'all' && !form.id) setForm({ ...form, store_id: v });
  };

  async function save() {
    if (!supabase || saving) return;
    const fail = (msg: string) => { setFormError(msg); setNotice(msg); };
    if (!form.name.trim()) return fail('儲存失敗：請填寫商品名稱。');
    if (!form.store_id) return fail('儲存失敗：請選擇門市（門市資料尚未載入時請重新整理）。');
    const original = Number(form.original_price);
    const rescue = Number(form.rescue_price);
    const stock = Number(form.stock);
    const calories = form.calories === '' ? null : Number(form.calories);
    if (![original, rescue, stock].every((n) => Number.isFinite(n) && n >= 0)
      || (calories !== null && (!Number.isFinite(calories) || calories < 0))) {
      return fail('儲存失敗：價格、份數、熱量請填 0 以上的數字，不要留空。');
    }
    if (!Number.isInteger(stock)) return fail('儲存失敗：可賣份數請填整數。');
    if (form.shelfLife !== 'keep') {
      const expiry = new Date(expiryFromChoice(form.shelfLife, storeById[form.store_id]?.closing_time ?? '22:00'));
      if (expiry.getTime() <= Date.now()) {
        return fail('儲存失敗：選的保存時限已經過了，請改選較晚的時段。');
      }
    }
    setSaving(true);
    setFormError('');
    const closing = storeById[form.store_id]?.closing_time ?? '22:00';
    const payload: Record<string, unknown> = {
      store_id: form.store_id, name: form.name.trim(), category: form.category,
      description: form.description, original_price: original,
      rescue_price: rescue, stock,
      ingredients: form.ingredients.trim(), allergens: form.allergens.trim(),
      calories,
    };
    if (form.shelfLife !== 'keep') {
      payload.expires_at = expiryFromChoice(form.shelfLife, closing);
    }
    // 寫入並回讀 id：RLS 擋下時 Supabase 不報錯、只影響 0 筆，必須檢查筆數才不會靜默失敗
    const write = (body: Record<string, unknown>) => form.id
      ? supabase!.from('products').update(body).eq('id', form.id).select('id')
      : supabase!.from('products').insert({ ...body, is_on_shelf: true }).select('id');
    let { data: written, error } = await write(payload);
    let droppedNote = '';
    // 資料庫還沒跑升級 SQL、缺欄位被整筆拒絕：逐一剝除不存在的欄位重試，其餘欄位照樣存
    const optionalCols = ['expires_at', 'ingredients', 'allergens', 'calories'];
    const dropped: string[] = [];
    while (error && optionalCols.some((c) => c in payload && error!.message.includes(c))) {
      const col = optionalCols.find((c) => c in payload && error!.message.includes(c))!;
      delete payload[col];
      dropped.push(col);
      ({ data: written, error } = await write(payload));
    }
    if (dropped.length > 0 && !error) {
      droppedNote = `（${dropped.join('、')} 未存：資料庫缺欄位，請在 Supabase 執行 add-blindbag.sql 與 add-points.sql 後再編輯一次）`;
    }
    setSaving(false);
    if (error) {
      // 失敗不清表單，錯誤直接顯示在表單裡，使用者改完可再按儲存
      fail(`儲存失敗：${error.message}`);
      return;
    }
    if (!written || written.length === 0) {
      fail('儲存失敗：沒有更新到任何商品，可能是帳號沒有這家門市的管理權限，請確認登入的店家帳號與門市是否正確。');
      return;
    }
    setNotice(`${form.id ? '商品已更新' : '商品已開始販售'}${droppedNote}`);
    setForm({ ...form, id: '', name: '', description: '', stock: 5, ingredients: '', allergens: '', calories: '', shelfLife: 'closing', existingExpiresAt: '' });
    setShowForm(false);
    await refresh();
  }

  /** 列表列的份數/販售切換：同樣檢查是否真的更新到，失敗要跳提示不要靜默 */
  async function patchProduct(p: Product, patch: Partial<Product>, okMsg: string) {
    if (!supabase) return;
    const { data, error } = await supabase.from('products').update(patch).eq('id', p.id).select('id');
    if (error) setNotice(`操作失敗：${error.message}`);
    else if (!data || data.length === 0) {
      setNotice('操作失敗：沒有更新到商品，可能是帳號沒有這家門市的管理權限。');
    } else setNotice(okMsg);
    await refresh();
  }

  return (
    <>
      <div className="spread">
        <h2 className="admin-title">商品管理</h2>
        <button className="brown" onClick={() => {
          setForm({ ...form, id: '', name: '', description: '', stock: 5, ingredients: '', allergens: '', calories: '', shelfLife: 'closing', existingExpiresAt: '',
            store_id: storeFilter !== 'all' ? storeFilter : defaultAddStoreId,
            category: category !== 'all' ? category : form.category });
          setFormError(''); setShowForm(!showForm);
        }}>{showForm && !form.id ? '收起' : '＋ 新增商品'}</button>
      </div>
      {showForm && (
      <section ref={formRef} className="card product-form-card" style={{ margin: '14px 0' }}>
        <h3>{form.id ? '編輯商品' : '新增商品'}</h3>
        {formError && <div className="form-error" role="alert">{formError}</div>}
        <div className="row">
          <div style={{ flex: 2, minWidth: 180 }}><label>商品名稱</label>
            <input ref={nameInputRef} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="經典可頌組合" /></div>
          <div style={{ flex: 1, minWidth: 200 }}><label>門市（可搜尋）</label>
            <StoreSearchSelect stores={stores} value={form.store_id} label="選擇上架門市"
              onChange={(v) => setForm({ ...form, store_id: v })} /></div>
          <div style={{ flex: 1, minWidth: 140 }}><label>分類</label>
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select></div>
        </div>
        <div className="category-preview">
          <div className="category-preview-art" aria-hidden="true">
            <ProductIllustration category={form.category} />
          </div>
          <div>
            <div className="category-preview-title">消費者看到的圖</div>
            <div className="muted">{form.category}</div>
          </div>
        </div>
        <div className="row">
          <div style={{ flex: 1 }}><label>原售價</label>
            <input type="number" value={form.original_price} onChange={(e) => setForm({ ...form, original_price: Number(e.target.value) })} /></div>
          <div style={{ flex: 1 }}><label>惜食價</label>
            <input type="number" value={form.rescue_price} onChange={(e) => setForm({ ...form, rescue_price: Number(e.target.value) })} /></div>
          <div style={{ flex: 1 }}><label>可賣份數</label>
            <input type="number" value={form.stock} onChange={(e) => setForm({ ...form, stock: Number(e.target.value) })} /></div>
          <div style={{ flex: 1, minWidth: 150 }}><label>保存時限</label>
            <select value={form.shelfLife}
              onChange={(e) => setForm({ ...form, shelfLife: e.target.value as ShelfLifeChoice | 'keep' })}>
              {form.id && <option value="keep">不變</option>}
              <option value="today14" disabled={new Date(expiryFromChoice('today14', storeById[form.store_id]?.closing_time ?? '22:00')).getTime() <= Date.now()}>今日 14:00 前</option>
              <option value="today16" disabled={new Date(expiryFromChoice('today16', storeById[form.store_id]?.closing_time ?? '22:00')).getTime() <= Date.now()}>今日 16:00 前</option>
              <option value="today18" disabled={new Date(expiryFromChoice('today18', storeById[form.store_id]?.closing_time ?? '22:00')).getTime() <= Date.now()}>今日 18:00 前</option>
              <option value="today20" disabled={new Date(expiryFromChoice('today20', storeById[form.store_id]?.closing_time ?? '22:00')).getTime() <= Date.now()}>今日 20:00 前</option>
              <option value="closing">今日打烊前</option>
              <option value="2h">2 小時內</option>
              <option value="4h">4 小時內</option>
              <option value="tomorrow">明天打烊前</option>
            </select></div>
        </div>
        {(() => {
          const store = storeById[form.store_id];
          const closing = store?.closing_time ?? '22:00';
          const expiryIso = form.shelfLife === 'keep'
            ? (form.existingExpiresAt || expiryFromChoice('closing', closing))
            : expiryFromChoice(form.shelfLife, closing);
          const preview = productPickupRange(
            { expires_at: expiryIso } as Product, store);
          const expired = new Date(expiryIso).getTime() <= Date.now();
          return (
            <p className={`shelf-preview ${expired || !preview.available ? 'expired' : ''}`} role="status">
              {expired
                ? '這個保存時限已經過了，消費者會看不到，請改選較晚時段。'
                : preview.reason === 'too-early'
                  ? '保存期限早於 17:00，剩食營業時間（17:00 起）賣不了，消費者會看不到，請改選 17:00 之後的保存時限。'
                  : preview.reason === 'no-slot'
                    ? '今天可選的取餐時間都過了，消費者會看不到，請改選明天打烊前。'
                    : `客人可在 ${preview.info?.dateLabel} ${preview.info?.windowLabel} 選取餐時間（不晚於保存期限）。`}
            </p>
          );
        })()}
        <label>商品說明</label>
        <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="今日現烤，售完為止" />
        <label>成分（消費者詳情頁顯示）</label>
        <input value={form.ingredients} onChange={(e) => setForm({ ...form, ingredients: e.target.value })} placeholder="麵粉、奶油、雞蛋、牛奶、糖" />
        <label>過敏原</label>
        <input value={form.allergens} onChange={(e) => setForm({ ...form, allergens: e.target.value })} placeholder="麩質、蛋、奶" />
        <label>熱量（kcal，估算）</label>
        <input type="number" value={form.calories} onChange={(e) => setForm({ ...form, calories: e.target.value })} placeholder="320" />
        <p className="muted" style={{ marginTop: 6 }}>成分/過敏原沒填時，消費者端會先顯示該分類的常見內容提示。</p>
        
        <button className="brown" style={{ marginTop: 12 }} disabled={saving} onClick={save}>
          {saving ? '儲存中…' : form.id ? '儲存修改' : '開始販售'}
        </button>
        {form.id && <button className="ghost" style={{ marginLeft: 8 }}
          onClick={() => { setForm({ ...form, id: '', name: '', description: '', ingredients: '', allergens: '', calories: '' }); setFormError(''); setShowForm(false); }}>取消編輯</button>}
      </section>
      )}

      {unavailableInBranch.length > 0 && (
        <div className="alert-banner unavailable-banner" role="alert">
          {unavailableInBranch.length} 項消費者買不到，消費者端不顯示：
          {unavailableInBranch.map((x) =>
            `${x.name}（${productUnavailableReason(x, storeById[x.store_id])}）`).join('、')}。
          請補貨（＋份數）、編輯調整保存時限（17:00 之後才賣得了），或切換為未販售下架。
        </div>
      )}
      <StoreChips stores={stores} value={storeFilter} onChange={pickStore} counts={productCounts} />
      <div className="chips category-chips" role="group" aria-label="選擇分類">
        {(['all', ...CATEGORIES] as const).map((c) => (
          <button key={c} className={`chip category-chip ${category === c ? 'on' : ''}`}
            aria-pressed={category === c} onClick={() => setCategory(c)}>
            {c === 'all' ? '全部分類' : c}
            <span className={`chip-badge small ${(categoryCounts[c] ?? 0) === 0 ? 'zero' : ''}`}>{categoryCounts[c] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="row" style={{ marginBottom: 12 }}>
        <input style={{ flex: 2 }} placeholder="搜尋商品" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select style={{ flex: 1, minWidth: 140 }} value={sort} aria-label="商品排序"
          onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="default">預設排序</option>
          <option value="expiry">保存時限快到期</option>
          <option value="price">惜食價低到高</option>
        </select>
        <div className="chips">
          {([['all', '全部'], ['on', '販售中'], ['off', '未販售']] as const).map(([v, label]) => (
            <button key={v} className={`chip ${filter === v ? 'on' : ''}`} onClick={() => setFilter(v)}>{label}</button>
          ))}
        </div>
      </div>

      <section className="card price-summary" aria-label="剩餘商品價格列表彙總">
        <span>剩餘 <strong>{remainPortions} 份</strong></span>
        <span>原價總值 <strong>{nt(remainOriginal)}</strong></span>
        <span>惜食價總值 <strong>{nt(remainRescue)}</strong></span>
      </section>

      <div className="product-list">
        {filtered.map((p) => (
          <article key={p.id} className={`card product-row ${p.is_on_shelf ? '' : 'off'} ${
            p.is_on_shelf && productUnavailableReason(p, storeById[p.store_id]) !== null
              ? 'unavailable-row' : ''}`}>
            <span className="product-thumb lg"><ProductIllustration category={p.category} /></span>
            <div className="product-main">
              <strong>{p.name}</strong>
              {p.is_on_shelf && productUnavailableReason(p, storeById[p.store_id]) &&
                <span className="unavailable-tag">{productUnavailableReason(p, storeById[p.store_id])}・消費者看不到</span>}
              <div className="muted">{storeShortName(storeById[p.store_id]?.name)}</div>
              <div className="product-price">{nt(p.rescue_price)} <span className="muted">惜食價／原價 {nt(p.original_price)}</span></div>
              <div style={{ marginTop: 6 }}><ExpiryPill product={p} store={storeById[p.store_id]} /></div>
              <div className="muted" style={{ marginTop: 4 }}>{productPickupRange(p, storeById[p.store_id]).label}</div>
            </div>
            <div className="product-side">
              <span className="stock-stepper" aria-label="還剩份數">
                <button className="ghost" aria-label="減少份數"
                  onClick={() => patchProduct(p, { stock: Math.max(0, p.stock - 1) }, `「${p.name}」份數已更新`)}>−</button>
                <strong>{p.stock} 份</strong>
                <button className="ghost" aria-label="增加份數"
                  onClick={() => patchProduct(p, { stock: p.stock + 1 }, `「${p.name}」份數已更新`)}>＋</button>
              </span>
              <button className={`toggle-pill ${p.is_on_shelf ? 'on' : ''}`} aria-pressed={p.is_on_shelf}
                onClick={() => patchProduct(p, { is_on_shelf: !p.is_on_shelf },
                  `「${p.name}」已${p.is_on_shelf ? '停止販售' : '開始販售'}`)}>{p.is_on_shelf ? '販售中' : '未販售'}</button>
              <span className="row">
                <button className="ghost" onClick={() => {
                  setForm({
                    id: p.id, store_id: p.store_id, name: p.name, category: p.category,
                    description: p.description, original_price: p.original_price,
                    rescue_price: p.rescue_price, stock: p.stock, shelfLife: 'keep', existingExpiresAt: p.expires_at ?? '',
                    ingredients: p.ingredients ?? '', allergens: p.allergens ?? '',
                    calories: p.calories != null ? String(p.calories) : '',
                  });
                  setFormError('');
                  setShowForm(true);
                  window.setTimeout(() => {
                    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }, 60);
                }}>編輯</button>
                <button className="danger" onClick={() => setDeleteTarget(p)}>刪除</button>
              </span>
            </div>
          </article>
        ))}
        {filtered.length === 0 && <p className="muted">這間門市這個分類沒有商品。</p>}
      </div>
      {deleteTarget && (
        <ConfirmModal
          title="刪除這個商品？"
          message={`確定要刪除「${deleteTarget.name}」嗎？刪除後消費者端就看不到這個商品，過去訂單紀錄會保留。此操作無法復原。`}
          confirmLabel="確定刪除"
          busy={deleteBusy}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={async () => {
            if (!supabase) return;
            setDeleteBusy(true);
            const { error } = await supabase.from('products').delete().eq('id', deleteTarget.id);
            setDeleteBusy(false);
            setDeleteTarget(null);
            setNotice(error ? `刪除失敗：${error.message}` : `已刪除「${deleteTarget.name}」`);
            await refresh();
          }}
        />
      )}
    </>
  );
}

function ReportsTab({ orders, products, daily, stats, stores, storeFilter, setStoreFilter }: {
  orders: Order[]; products: Product[];
  daily: DailyListing[];
  stats: Parameters<typeof SustainabilityCard>[0]['stats'];
  stores: Store[];
  storeFilter: 'all' | string; setStoreFilter: (v: 'all' | string) => void;
}) {
  const [range, setRange] = useState<7 | 30>(7);
  const rangeStart = taipeiDateStr(new Date(Date.now() - (range - 1) * 86400000));
  const dailyRange = daily.filter((d) => d.listing_date >= rangeStart);
  const scopeDaily = storeFilter === 'all' ? dailyRange : dailyRange.filter((d) => d.store_id === storeFilter);
  const totalListed = scopeDaily.reduce((s, d) => s + d.listed_count, 0);
  const totalSold = scopeDaily.reduce((s, d) => s + d.sold_count, 0);
  const sellRate = totalListed ? Math.round((totalSold / totalListed) * 100) : 0;

  const impact = impactFromOrders(orders);
  const today = taipeiDateStr();
  const todayOrders = orders.filter((o) => orderTaipeiDate(o) === today && o.status !== 'cancelled');
  const avgTicket = todayOrders.length
    ? Math.round(todayOrders.reduce((s, o) => s + o.total, 0) / todayOrders.length) : 0;
  const savedOf = (list: Order[]) => list.filter((o) => o.status !== 'cancelled')
    .reduce((s, o) => s + (o.order_items ?? []).reduce((t, it) => {
      const prod = products.find((x) => x.id === it.product_id);
      return t + (prod ? (prod.original_price - it.price) * it.qty : 0);
    }, 0), 0);
  const completed = orders.filter((o) => o.status === 'completed').length;
  const validOrders = orders.filter((o) => o.status !== 'cancelled').length;
  const hot = [...products].sort((a, b) => b.sold_count - a.sold_count)[0];

  const storeRows = stores.filter((st) => storeFilter === 'all' || st.id === storeFilter).map((st) => {
    const list = orders.filter((o) => o.store_id === st.id);
    const imp = impactFromOrders(list);
    const listed7 = daily.filter((d) => d.store_id === st.id).slice(-7)
      .reduce((s, d) => s + d.listed_count, 0);
    const sold7 = daily.filter((d) => d.store_id === st.id).slice(-7)
      .reduce((s, d) => s + d.sold_count, 0);
    return { name: storeShortName(st.name), ...imp,
      rate: listed7 ? Math.round((sold7 / listed7) * 100) : 0 };
  }).filter((r) => r.portions > 0 || storeFilter !== 'all').sort((a, b) => b.portions - a.portions).slice(0, 20);
  const maxStore = Math.max(1, ...storeRows.map((r) => r.portions));

  // 近 7/30 天剩食：上架/賣出/剩下 + 下次建議上架（份/天）。
  // 建議只調整「上架多少剩食」：剩下多就往平均賣出量靠，幾乎賣完才維持或略多上架既有剩食。
  const suggestPerDay = (listed: number, sold: number) => {
    if (listed <= 0) return 0;
    const avgListed = listed / range;
    const avgSold = sold / range;
    if (sold / listed >= 0.95) return Math.ceil(avgListed * 1.1);
    return Math.max(0, Math.min(Math.round(avgListed), Math.round(avgSold / 0.9)));
  };
  const surplusStores = stores
    .filter((st) => storeFilter === 'all' || st.id === storeFilter)
    .map((st) => {
      const rows = dailyRange.filter((d) => d.store_id === st.id);
      const listed = rows.reduce((sum, d) => sum + d.listed_count, 0);
      const sold = rows.reduce((sum, d) => sum + d.sold_count, 0);
      return { id: st.id, name: storeShortName(st.name), listed, sold,
        left: Math.max(0, listed - sold), suggest: suggestPerDay(listed, sold) };
    }).filter((r) => r.listed > 0 || r.sold > 0 || storeFilter !== 'all');
  const leftoverCounts: Record<string, number> = { all: 0 };
  for (const st of stores) {
    const rows = dailyRange.filter((d) => d.store_id === st.id);
    const left = Math.max(0, rows.reduce((sum, d) => sum + d.listed_count - d.sold_count, 0));
    leftoverCounts[st.id] = left;
    leftoverCounts.all += left;
  }
  const scopeOrdersRange = orders.filter((o) => o.status !== 'cancelled'
    && orderTaipeiDate(o) >= rangeStart
    && (storeFilter === 'all' || o.store_id === storeFilter));
  const surplusCategories = CATEGORIES.map((c) => {
    const sold = scopeOrdersRange.reduce((sum, o) => sum + (o.order_items ?? [])
      .filter((it) => it.category_snapshot === c).reduce((t, it) => t + it.qty, 0), 0);
    const stock = products
      .filter((prod) => prod.category === c && prod.is_on_shelf
        && (storeFilter === 'all' || prod.store_id === storeFilter))
      .reduce((sum, prod) => sum + prod.stock, 0);
    const avgSold = sold / range;
    let suggest = sold === 0 ? 0 : Math.round(avgSold / 0.9);
    if (avgSold > 0 && stock > avgSold * 2) suggest = Math.floor(suggest * 0.8);
    return { name: c, sold, stock, suggest };
  });

  // 剩食銷售收入（本月，依所選分店）：原價總值／促銷收入／報廢損失／促銷挽回
  const revenueOrders = monthOrders(orders).filter((o) => o.status !== 'cancelled'
    && (storeFilter === 'all' || o.store_id === storeFilter));
  let soldOriginal = 0, promoIncome = 0;
  for (const o of revenueOrders) {
    for (const it of o.order_items ?? []) {
      const prod = products.find((x) => x.id === it.product_id);
      soldOriginal += (prod?.original_price ?? it.price) * it.qty;
      promoIncome += it.price * it.qty;
    }
  }
  const leftoverProducts = products.filter((p) => p.is_on_shelf
    && (storeFilter === 'all' || p.store_id === storeFilter));
  const scrapLoss = leftoverProducts.reduce((s, p) => s + p.original_price * p.stock, 0);
  const customerSaved = Math.max(0, soldOriginal - promoIncome);
  const revenueMax = Math.max(1, scrapLoss, promoIncome);

  return (
    <>
      <h2 className="admin-title">數據報表</h2>

      <h3 className="report-sec">今日數字</h3>
      <StatTiles tiles={[
        { label: '今日每單平均', value: nt(avgTicket) },
        { label: '今日大家省下', value: nt(savedOf(todayOrders)), tone: 'leaf' },
        { label: '完成取貨比例', value: `${validOrders ? Math.round((completed / validOrders) * 100) : 0}%`, sub: `${completed} 筆完成` },
        { label: '賣最多商品', value: hot ? hot.name : '—', sub: hot ? `賣出 ${hot.sold_count} 份` : undefined, tone: 'sun' },
      ]} />

      <h3 className="report-sec">累計惜食成果（估算）</h3>
      <StatTiles tiles={[
        { label: '累計拯救', value: `${impact.portions} 份`, tone: 'leaf' },
        { label: '累計減少浪費', value: `${oneDecimal(impact.foodKg)} kg` },
        { label: '累計減少碳排', value: `${oneDecimal(impact.co2Kg)} kg`, sub: 'CO₂e' },
        { label: '累計等於種樹', value: `${oneDecimal(impact.trees)} 棵`, tone: 'sun' },
      ]} />
      <SustainabilityCard stats={stats} daily={daily} orders={orders} products={products} categoryTitle="各分類份數" />

      <section className="card" style={{ marginTop: 16 }}>
        <h3>剩食銷售收入（本月）</h3>
        <StatTiles tiles={[
          { label: '原價總值', value: nt(soldOriginal), sub: '賣出商品原價' },
          { label: '促銷收入', value: nt(promoIncome), sub: '惜食價賣出', tone: 'leaf' },
          { label: '報廢會損失', value: nt(scrapLoss), sub: '目前還剩×原價', tone: 'sun' },
          { label: '促銷挽回', value: nt(promoIncome), sub: `消費者共省 ${nt(customerSaved)}`, tone: 'leaf' },
        ]} />
        <div className="revenue-bars">
          <div className="cat-bar-row">
            <span className="cat-bar-name">報廢損失</span>
            <span className="cat-bar-track">
              <span className="cat-bar-fill" style={{ width: `${(scrapLoss / revenueMax) * 100}%`, background: '#c96f4a' }} />
            </span>
            <span className="cat-bar-num">{nt(scrapLoss)}</span>
          </div>
          <div className="cat-bar-row">
            <span className="cat-bar-name">促銷挽回</span>
            <span className="cat-bar-track">
              <span className="cat-bar-fill" style={{ width: `${(promoIncome / revenueMax) * 100}%`, background: '#5b7a4e' }} />
            </span>
            <span className="cat-bar-num">{nt(promoIncome)}</span>
          </div>
        </div>
        <p className="muted" style={{ marginTop: 10 }}>不促銷直接報廢收入是 0；惜食促銷把損失變收入，也幫消費者省錢（估算）。</p>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <ListedSoldTrend daily={daily} storeId={storeFilter} days={range} onDays={setRange} />
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <h3>近 {range} 天剩食</h3>
        <StoreChips stores={stores} value={storeFilter} onChange={setStoreFilter} counts={leftoverCounts} />
        <p className="muted surplus-note">選單數字＝{range} 天剩下份數；只列有上架紀錄的門市</p>
        <StatTiles tiles={[
          { label: '上架', value: `${totalListed} 份` },
          { label: '賣出', value: `${totalSold} 份`, tone: 'leaf' },
          { label: '剩下', value: `${Math.max(0, totalListed - totalSold)} 份`, tone: 'sun' },
          { label: '成功售出率', value: `${sellRate}%` },
        ]} />
        <div className="legend">
          <span><i style={{ background: '#5b7a4e' }} />賣出</span>
          <span><i style={{ background: '#e0a37e' }} />剩下</span>
        </div>
        {surplusStores.map((r) => (
          <div key={r.id} className="surplus-row">
            <span className="surplus-name">{r.name}</span>
            <span className="surplus-track">
              <span className="surplus-fill" style={{ width: `${r.listed ? (r.sold / r.listed) * 100 : 0}%` }} />
            </span>
            <span className="surplus-nums">上架 {r.listed}・賣出 {r.sold}・剩下 {r.left}</span>
            <span className="surplus-suggest">下次建議上架 <strong>{r.suggest} 份/天</strong></span>
          </div>
        ))}
        <h4 className="surplus-sub">各分類</h4>
        {surplusCategories.map((r) => (
          <div key={r.name} className="surplus-row">
            <span className="surplus-name">{r.name}</span>
            <span className="surplus-track">
              <span className="surplus-fill" style={{ width: `${r.sold + r.stock ? (r.sold / (r.sold + r.stock)) * 100 : 0}%` }} />
            </span>
            <span className="surplus-nums">賣出 {r.sold}・現在還剩 {r.stock}</span>
            <span className="surplus-suggest">下次建議上架 <strong>{r.suggest} 份/天</strong></span>
          </div>
        ))}
      </section>

      <div className="board report-board" style={{ marginTop: 16 }}>
        <section className="card">
          <CategoryBars orders={orders} title="各分類賣出份數" />
        </section>
        <section className="card">
          <h3 className="report-sec">門市惜食比較</h3>
          {storeRows.map((r, i) => (
            <div key={r.name} className="cat-bar-row">
              <span className="cat-bar-name">{r.name}</span>
              <span className="cat-bar-track">
                <span className="cat-bar-fill" style={{ width: `${(r.portions / maxStore) * 100}%`,
                  background: ['#5b7a4e', '#c96f4a', '#b7791f'][i % 3] }} />
              </span>
              <span className="cat-bar-num">{r.portions} 份・賣出 {r.rate}%</span>
            </div>
          ))}
          {storeRows.map((r) => (
            <div key={`${r.name}-sub`} className="spread muted" style={{ marginTop: 6 }}>
              <span>{r.name}</span>
              <span>減少浪費 {oneDecimal(r.foodKg)} kg・減少碳排 {oneDecimal(r.co2Kg)} kg</span>
            </div>
          ))}
        </section>
      </div>

    </>
  );
}

function ConsumersTab({ orders, products }: { orders: Order[]; products: Product[] }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'portions' | 'saved' | 'recent'>('portions');
  const ranking = useMemo(() => {
    const map = new Map<string, Order[]>();
    for (const o of orders) {
      const key = o.customer_name || '消費者';
      map.set(key, [...(map.get(key) ?? []), o]);
    }
    return [...map.entries()].map(([name, list]) => {
      const impact = impactFromOrders(list);
      const done = list.filter((o) => o.status === 'completed').length;
      const saved = list.filter((o) => o.status !== 'cancelled')
        .reduce((s, o) => s + (o.order_items ?? []).reduce((t, it) => {
          const prod = products.find((x) => x.id === it.product_id);
          return t + (prod ? (prod.original_price - it.price) * it.qty : 0);
        }, 0), 0);
      const spent = list.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.total, 0);
      const recent = list.reduce((m, o) => (o.created_at > m ? o.created_at : m), '');
      return { name, orders: list.length, done, saved, spent, recent, ...impact,
        rate: list.length ? Math.round((done / list.length) * 100) : 0 };
    });
  }, [orders, products]);
  const sorted = [...ranking].sort((a, b) =>
    sort === 'saved' ? b.saved - a.saved
    : sort === 'recent' ? b.recent.localeCompare(a.recent)
    : b.portions - a.portions);
  const total = impactFromOrders(orders);
  const completed = orders.filter((o) => o.status === 'completed').length;
  const validOrders = orders.filter((o) => o.status !== 'cancelled').length;
  const totalSaved = ranking.reduce((s, r) => s + r.saved, 0);
  const maxPortions = Math.max(1, ...ranking.map((r) => r.portions));

  return (
    <>
      <h2 className="admin-title">消費者惜食</h2>
      <StatTiles tiles={[
        { label: '參加人數', value: `${ranking.length} 人` },
        { label: '累計拯救', value: `${total.portions} 份`, tone: 'leaf' },
        { label: '共省下', value: nt(totalSaved), tone: 'sun' },
        { label: '完成取貨比例', value: `${validOrders ? Math.round((completed / validOrders) * 100) : 0}%`, sub: `${completed} 筆完成` },
      ]} />

      <div className="row" style={{ margin: '16px 0 12px' }}>
        <input style={{ flex: 2 }} placeholder="搜尋消費者" value={query}
          onChange={(e) => setQuery(e.target.value)} />
        <select style={{ flex: 1 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="portions">份數優先</option>
          <option value="saved">省下優先</option>
          <option value="recent">最近訂單</option>
        </select>
      </div>

      <div className="rank-list">
        {sorted.filter((r) => r.name.includes(query)).map((r, i) => (
          <article key={r.name} className="card rank-card">
            <div className="rank-head">
              <span className={`rank-avatar ${i === 0 && sort === 'portions' ? 'champion' : ''}`}>
                {r.name.slice(0, 1)}
              </span>
              <div className="rank-name">
                <strong>{r.name}</strong>
                {i === 0 && sort === 'portions' && <span className="badge warn">惜食冠軍</span>}
                <div className="muted">完成 {r.done}/{r.orders} 筆・{r.rate}%</div>
              </div>
              <div className="rank-portions">
                <span className="serif">{r.portions}</span><span className="muted"> 份</span>
              </div>
            </div>
            <div className="cat-bar-track" style={{ marginTop: 10 }}>
              <span className="cat-bar-fill" style={{ width: `${(r.portions / maxPortions) * 100}%`,
                background: i === 0 && sort === 'portions' ? '#c96f4a' : '#5b7a4e' }} />
            </div>
            <div className="rank-nums">
              <span>省下 <strong>{nt(r.saved)}</strong></span>
              <span>花費 <strong>{nt(r.spent)}</strong></span>
              <span>減少浪費 <strong>{oneDecimal(r.foodKg)} kg</strong></span>
            </div>
          </article>
        ))}
        {sorted.filter((r) => r.name.includes(query)).length === 0 && (
          <p className="muted">沒有符合的消費者。</p>
        )}
      </div>
    </>
  );
}
