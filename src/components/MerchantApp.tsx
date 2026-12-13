import { useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useData, useMinuteTick } from '../lib/useData';
import { CATEGORIES, DailyListing, Order, OrderStatus, Product, STATUS_LABEL } from '../lib/types';
import { formatWait, impactFromOrders, monthOrders, nt, oneDecimal, orderTaipeiDate, pickupInfo, taipeiDateStr } from '../lib/logic';
import { CategoryBars, ConfirmModal, StatTiles, SustainabilityCard } from './shared';
import { BagIcon, BoltIcon, ChartIcon, ClockIcon, HomeIcon, PeopleIcon, ProductIllustration, ReceiptIcon } from './illustrations';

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
  const [notice, setNotice] = useState('');
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const storeById = useMemo(() => Object.fromEntries(stores.map((s) => [s.id, s])), [stores]);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
  const todayOrders = orders.filter((o) => o.created_at.slice(0, 10) === today && o.status !== 'cancelled');
  const processing = orders.filter((o) => ['pending', 'preparing', 'ready'].includes(o.status));
  const impact = impactFromOrders(orders);

  if (!profile || profile.role !== 'merchant') {
    return <MerchantLogin onDone={() => data.refresh()} />;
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
    setNotice(error ? `取消失敗：${error.message}` : `訂單 ${o.order_no} 已取消，庫存已加回`);
    await data.refresh();
  }

  const orderCard = (o: Order) => {
    const store = storeById[o.store_id];
    const pk = store ? pickupInfo(store.closing_time) : null;
    const waitLabel = formatWait(o.created_at);
    return (
      <div key={o.id} className={`order-card ${pk?.urgent && o.status !== 'completed' ? 'urgent' : ''}`}>
        <div className="spread"><strong>{o.order_no}</strong><span className="badge">{STATUS_LABEL[o.status]}</span></div>
        <p className="muted">{store?.name}・{o.customer_name}・等待 {waitLabel}</p>
        {(o.order_items ?? []).map((it) => (
          <div key={it.id} className="spread"><span>{it.name_snapshot} × {it.qty}</span><span>{nt(it.price * it.qty)}</span></div>
        ))}
        <div className="spread" style={{ marginTop: 6 }}>
          <span>合計 <span className="amount">{nt(o.total)}</span></span>
          <span className="muted">取貨碼 {o.pickup_code}</span>
        </div>
        {pk && <p className={`pickup ${pk.urgent ? 'urgent' : ''}`}>{pk.shortLabel}・{pk.countdownLabel}</p>}
        <div className="row order-actions" style={{ marginTop: 12 }}>
          {o.status === 'pending' && <button className="brown" onClick={() => advance(o, 'preparing')}>確認訂單</button>}
          {o.status === 'preparing' && <button className="brown" onClick={() => advance(o, 'ready')}>完成準備</button>}
          {o.status === 'ready' && <VerifyPickup order={o} onDone={async (msg) => { setNotice(msg); await data.refresh(); }} />}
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
              </button>
            ))}
          </nav>
          <section className="card side-card">
            <h3 style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 7 }}>
              <ClockIcon size={16} />今日取餐時段
            </h3>
            {stores.map((st) => (
              <div key={st.id} className="spread" style={{ marginTop: 10 }}>
                <span className="muted">{st.name.replace('L咖啡廳 ', '')}</span>
                <strong className="serif" style={{ color: '#c96f4a' }}>{pickupInfo(st.closing_time).windowLabel}</strong>
              </div>
            ))}
            
            <button style={{ width: '100%', marginTop: 12 }} onClick={() => setTab('products')}>＋ 新增惜食商品</button>
          </section>
        </aside>

        <main className="admin-main">
        {data.newOrderAlert > 0 && (
          <div className="alert-banner">新訂單 {data.newOrderAlert} 筆
            <button className="ghost" style={{ marginLeft: 10 }} onClick={() => { setTab('orders'); data.clearNewOrderAlert(); }}>查看</button>
          </div>
        )}
        {notice && <div className="alert-banner">{notice}</div>}

        {tab === 'overview' && (
          <>
            <h2 className="admin-title">總覽</h2>
            <PickupCodePanel orders={orders} refresh={data.refresh} />
            <h3 style={{ marginTop: 20, fontSize: 20 }}>今日</h3>
            <div className="kpis">
              <div className="card kpi"><div className="kpi-label">今日惜食營收</div><div className="num">{nt(todayOrders.reduce((s, o) => s + o.total, 0))}</div></div>
              <div className="card kpi"><div className="kpi-label">今日訂單</div><div className="num">{todayOrders.length} 筆</div></div>
              <div className="card kpi"><div className="kpi-label">處理中訂單</div><div className="num">{processing.length} 筆</div></div>
              <div className="card kpi"><div className="kpi-label">上架中商品</div><div className="num">{products.filter((p) => p.is_on_shelf).length} 項</div></div>
              <div className="card kpi"><div className="kpi-label">累計拯救</div><div className="num">{impact.portions} 份</div></div>
              <div className="card kpi"><div className="kpi-label">減少碳排放（估算）</div><div className="num">{oneDecimal(impact.co2Kg)} kg</div></div>
            </div>

            {processing.some((o) => o.status === 'pending') && (
              <div className="remind terra" style={{ marginTop: 4 }}>
                待確認 {processing.filter((o) => o.status === 'pending').length} 筆
              </div>
            )}

            <section className="card" style={{ marginTop: 16 }}>
            <h3 style={{ fontSize: 18 }}>處理中</h3>
            <div className="board">
              {(['pending', 'preparing', 'ready'] as OrderStatus[]).map((st) => (
                <section key={st} className="board-col">
                  <h3><span className={`badge ${st === 'pending' ? 'warn' : st === 'preparing' ? 'amber' : ''}`}>{STATUS_LABEL[st]}</span>
                    <span className="muted">{processing.filter((o) => o.status === st).length} 筆</span></h3>
                  {processing.filter((o) => o.status === st).length === 0
                    ? <p className="muted">目前沒有</p>
                    : processing.filter((o) => o.status === st).map(orderCard)}
                </section>
              ))}
            </div>
            </section>

            <details className="card" style={{ marginTop: 16 }}>
              <summary>最新訂單</summary>
              <div style={{ marginTop: 12 }}>{orders.slice(0, 8).map(orderCard)}</div>
            </details>
          </>
        )}

        {tab === 'orders' && <OrdersTab orders={orders} storeById={storeById} renderCard={orderCard} refresh={data.refresh} />}
        {tab === 'products' && (
          <ProductsTab products={products} stores={stores} storeById={storeById}
            profileStoreId={profile.store_id} refresh={data.refresh} setNotice={setNotice} />
        )}
        {tab === 'reports' && (
          <ReportsTab orders={orders} products={products} daily={daily} stats={stats} stores={stores} />
        )}
        {tab === 'consumers' && <ConsumersTab orders={orders} products={products} daily={daily} stats={stats} />}
        </main>
      </div>
      {cancelTarget && (
        <ConfirmModal
          title="取消這筆訂單？"
          message={`確定要取消訂單 ${cancelTarget.order_no}（${cancelTarget.customer_name}）嗎？取消後商品庫存會自動加回。`}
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


/** 取貨碼核銷大區塊：總覽最上方與訂單管理共用 */
function PickupCodePanel({ orders, refresh }: { orders: Order[]; refresh: () => Promise<void> }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; order?: Order } | null>(null);
  const [candidates, setCandidates] = useState<Order[]>([]);

  async function verify(order: Order) {
    if (!supabase) return;
    setBusy(true);
    const { error } = await supabase.rpc('verify_pickup', { p_order_id: order.id, p_code: code.trim() });
    setBusy(false);
    if (error) {
      setResult({ ok: false, text: `核銷失敗：${error.message}` });
      return;
    }
    setCandidates([]);
    setResult({ ok: true, text: '核銷成功', order });
    setCode('');
    await refresh();
  }

  async function submit() {
    const c = code.trim();
    if (!/^\d{4}$/.test(c)) {
      setResult({ ok: false, text: '請輸入 4 位數取貨碼' });
      return;
    }
    const rank = (o: Order) => (o.status === 'ready' ? 0 : o.status === 'preparing' ? 1 : 2);
    const matches = orders
      .filter((o) => o.pickup_code === c && ['pending', 'preparing', 'ready'].includes(o.status))
      .sort((a, b) => rank(a) - rank(b) || b.created_at.localeCompare(a.created_at));
    if (matches.length === 0) {
      const done = orders.find((o) => o.pickup_code === c && o.status === 'completed');
      const cancelled = orders.find((o) => o.pickup_code === c && o.status === 'cancelled');
      setResult({
        ok: false,
        text: done ? `訂單 ${done.order_no} 已完成取貨` : cancelled ? `訂單 ${cancelled.order_no} 已取消` : '找不到這個取貨碼，請再確認',
      });
      return;
    }
    if (matches.length > 1) {
      setCandidates(matches);
      setResult({ ok: false, text: '有多筆相同取貨碼，請選正確的訂單' });
      return;
    }
    await verify(matches[0]);
  }

  return (
    <section className="card pickup-panel" aria-label="取貨碼核銷">
      <h3 className="pickup-panel-title">取貨碼核銷</h3>
      <div className="pickup-panel-row">
        <input
          className="pickup-code-input"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={4}
          placeholder="輸入 4 位取貨碼"
          aria-label="取貨碼"
          value={code}
          onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 4)); setResult(null); setCandidates([]); }}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
        />
        <button className="pickup-verify-btn" disabled={busy} onClick={submit}>
          {busy ? '核銷中…' : '核銷取貨'}
        </button>
      </div>
      {candidates.length > 1 && (
        <div className="pickup-candidates">
          {candidates.map((o) => (
            <button key={o.id} className="ghost" disabled={busy} onClick={() => verify(o)}>
              {o.order_no}・{o.customer_name}・{STATUS_LABEL[o.status]}
            </button>
          ))}
        </div>
      )}
      {result && (
        <div className={`pickup-result ${result.ok ? 'ok' : 'err'}`} role="status">
          {result.ok && result.order ? (
            <>
              <strong>✓ 核銷成功</strong>
              <span>{result.order.order_no}・{result.order.customer_name}</span>
              <span>{(result.order.order_items ?? []).map((it) => `${it.name_snapshot} × ${it.qty}`).join('、')}</span>
            </>
          ) : (
            <strong>{result.text}</strong>
          )}
        </div>
      )}
    </section>
  );
}

function VerifyPickup({ order, onDone }: { order: Order; onDone: (msg: string) => void }) {
  const [code, setCode] = useState('');
  return (
    <span className="row">
      <input style={{ width: 110 }} placeholder="取貨碼" value={code} maxLength={4}
        onChange={(e) => setCode(e.target.value)} />
      <button className="brown" onClick={async () => {
        if (!supabase) return;
        const { error } = await supabase.rpc('verify_pickup', { p_order_id: order.id, p_code: code.trim() });
        onDone(error ? `核銷失敗：${error.message}` : `訂單 ${order.order_no} 已完成取貨`);
      }}>確認取貨</button>
    </span>
  );
}

function MerchantLogin({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function login(loginEmail: string, loginPassword: string, isDemo = false) {
    if (!supabase || busy) return;
    setError('');
    setBusy(true);
    try {
      const { error: e } = await supabase.auth.signInWithPassword({
        email: loginEmail,
        password: loginPassword,
      });
      if (e) throw e;
      onDone();
    } catch {
      setError(isDemo
        ? '示範店家登入失敗，請確認已依 README 建立 merchant@lcafe.example 示範店家帳號，並完成 profiles 設定後再試一次。'
        : '登入失敗，請確認 Email 與密碼是否正確，或聯絡平台管理員確認店家帳號是否已開通。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="setup">
      <div className="card login-card">
        <div className="brand" style={{ marginBottom: 14 }}><span className="brand-mark">L</span><span className="brand-name">L咖啡廳門市後台</span></div>
        <h1>歡迎回來，今天也一起惜食。</h1>
        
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
        
        <label>Email</label>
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

function OrdersTab({ orders, storeById, renderCard, refresh }: {
  orders: Order[]; storeById: Record<string, { name: string }>; renderCard: (o: Order) => JSX.Element;
  refresh: () => Promise<void>;
}) {
  const [status, setStatus] = useState<'all' | OrderStatus>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'new' | 'old' | 'amount'>('new');
  const filtered = orders
    .filter((o) => status === 'all' || o.status === status)
    .filter((o) => o.order_no.includes(query) || o.customer_name.includes(query) ||
      (storeById[o.store_id]?.name ?? '').includes(query))
    .sort((a, b) => sort === 'amount' ? b.total - a.total
      : sort === 'old' ? a.created_at.localeCompare(b.created_at)
      : b.created_at.localeCompare(a.created_at));
  return (
    <>
      <h2 className="admin-title">訂單管理</h2>
      <PickupCodePanel orders={orders} refresh={refresh} />
      <div className="chips" style={{ margin: '12px 0' }}>
        {(['all', 'pending', 'preparing', 'ready', 'completed', 'cancelled'] as const).map((s) => (
          <button key={s} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>
            {s === 'all' ? '全部' : STATUS_LABEL[s]}（{s === 'all' ? orders.length : orders.filter((o) => o.status === s).length}）
          </button>
        ))}
      </div>
      <div className="row" style={{ marginBottom: 14 }}>
        <input style={{ flex: 2 }} placeholder="搜尋訂單／顧客" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select style={{ flex: 1 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="new">最新優先</option><option value="old">最舊優先</option><option value="amount">金額高到低</option>
        </select>
      </div>
      {filtered.length === 0 ? <p className="muted">沒有符合的訂單。</p> : filtered.map(renderCard)}
    </>
  );
}

function ProductsTab({ products, stores, storeById, profileStoreId, refresh, setNotice }: {
  products: Product[]; stores: { id: string; name: string }[];
  storeById: Record<string, { name: string }>; profileStoreId: string | null;
  refresh: () => Promise<void>; setNotice: (s: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'on' | 'off'>('all');
  const [form, setForm] = useState({
    id: '', store_id: profileStoreId ?? stores[0]?.id ?? '', name: '', category: CATEGORIES[0] as string,
    description: '', original_price: 110, rescue_price: 65, stock: 5,
  });
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const filtered = products
    .filter((p) => filter === 'all' || (filter === 'on') === p.is_on_shelf)
    .filter((p) => p.name.includes(query));

  async function save() {
    if (!supabase) return;
    if (!form.name.trim() || !form.store_id) return setNotice('請填寫商品名稱並選擇門市');
    const payload = {
      store_id: form.store_id, name: form.name.trim(), category: form.category,
      description: form.description, original_price: Number(form.original_price),
      rescue_price: Number(form.rescue_price), stock: Number(form.stock),
    };
    const { error } = form.id
      ? await supabase.from('products').update(payload).eq('id', form.id)
      : await supabase.from('products').insert({ ...payload, is_on_shelf: true });
    setNotice(error ? `儲存失敗：${error.message}` : form.id ? '商品已更新' : '商品已上架');
    setForm({ ...form, id: '', name: '', description: '', stock: 5 });
    await refresh();
  }

  return (
    <>
      <h2 className="admin-title">商品管理</h2>
      <section className="card" style={{ margin: '14px 0' }}>
        <h3>{form.id ? '編輯惜食商品' : '新增惜食商品'}</h3>
        <div className="row">
          <div style={{ flex: 2, minWidth: 180 }}><label>商品名稱</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="經典可頌組合" /></div>
          <div style={{ flex: 1, minWidth: 140 }}><label>門市</label>
            <select value={form.store_id} onChange={(e) => setForm({ ...form, store_id: e.target.value })}>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></div>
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
          <div style={{ flex: 1 }}><label>庫存份數</label>
            <input type="number" value={form.stock} onChange={(e) => setForm({ ...form, stock: Number(e.target.value) })} /></div>
        </div>
        <label>商品說明</label>
        <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="今日現烤，售完為止" />
        
        <button className="brown" style={{ marginTop: 12 }} onClick={save}>{form.id ? '儲存修改' : '上架商品'}</button>
        {form.id && <button className="ghost" style={{ marginLeft: 8 }}
          onClick={() => setForm({ ...form, id: '', name: '', description: '' })}>取消編輯</button>}
      </section>

      <div className="row" style={{ marginBottom: 12 }}>
        <input style={{ flex: 2 }} placeholder="搜尋商品" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="chips">
          {([['all', '全部'], ['on', '上架中'], ['off', '已下架']] as const).map(([v, label]) => (
            <button key={v} className={`chip ${filter === v ? 'on' : ''}`} onClick={() => setFilter(v)}>{label}</button>
          ))}
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead><tr><th>商品</th><th>門市</th><th>惜食價／原價</th><th>已售</th><th>剩餘庫存</th><th>狀態</th><th>操作</th></tr></thead>
          <tbody>
            {filtered.map((p) => (
              <tr key={p.id}>
                <td><span className="product-cell"><span className="product-thumb"><ProductIllustration name={p.name} category={p.category} /></span><span><strong>{p.name}</strong><div className="muted">{p.category}</div></span></span></td>
                <td>{storeById[p.store_id]?.name}</td>
                <td>{nt(p.rescue_price)}／{nt(p.original_price)}</td>
                <td>{p.sold_count}</td>
                <td>
                  <span className="row">
                    <button className="ghost" onClick={async () => {
                      await supabase?.from('products').update({ stock: Math.max(0, p.stock - 1) }).eq('id', p.id); refresh();
                    }}>−</button>
                    {p.stock}
                    <button className="ghost" onClick={async () => {
                      await supabase?.from('products').update({ stock: p.stock + 1 }).eq('id', p.id); refresh();
                    }}>＋</button>
                  </span>
                </td>
                <td><span className={`badge ${p.is_on_shelf ? '' : 'gray'}`}>{p.is_on_shelf ? '上架中' : '已下架'}</span></td>
                <td>
                  <span className="row">
                    <button className="ghost" onClick={() => setForm({
                      id: p.id, store_id: p.store_id, name: p.name, category: p.category,
                      description: p.description, original_price: p.original_price,
                      rescue_price: p.rescue_price, stock: p.stock,
                    })}>編輯</button>
                    <button className="ghost" onClick={async () => {
                      await supabase?.from('products').update({ is_on_shelf: !p.is_on_shelf }).eq('id', p.id); refresh();
                    }}>{p.is_on_shelf ? '下架' : '上架'}</button>
                    <button className="danger" onClick={() => setDeleteTarget(p)}>刪除</button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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

function ReportsTab({ orders, products, daily, stats, stores }: {
  orders: Order[]; products: Product[];
  daily: DailyListing[];
  stats: Parameters<typeof SustainabilityCard>[0]['stats'];
  stores: { id: string; name: string }[];
}) {
  const days = useMemo(() => {
    const map = new Map<string, { listed: number; sold: number }>();
    for (const d of daily) {
      const cur = map.get(d.listing_date) ?? { listed: 0, sold: 0 };
      cur.listed += d.listed_count; cur.sold += d.sold_count;
      map.set(d.listing_date, cur);
    }
    return [...map.entries()].sort().slice(-7).map(([date, v]) => ({ date, ...v }));
  }, [daily]);
  const maxBar = Math.max(1, ...days.flatMap((d) => [d.listed, d.sold]));
  const totalListed = days.reduce((s, d) => s + d.listed, 0);
  const totalSold = days.reduce((s, d) => s + d.sold, 0);
  const sellRate = totalListed ? Math.round((totalSold / totalListed) * 100) : 0;
  const bestDay = days.reduce((best, d) => (d.sold > (best?.sold ?? -1) ? d : best), days[0]);

  const impact = impactFromOrders(orders);
  const monthImpact = impactFromOrders(monthOrders(orders));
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

  const storeRows = stores.map((st) => {
    const list = orders.filter((o) => o.store_id === st.id);
    const imp = impactFromOrders(list);
    const listed7 = daily.filter((d) => d.store_id === st.id).slice(-7)
      .reduce((s, d) => s + d.listed_count, 0);
    const sold7 = daily.filter((d) => d.store_id === st.id).slice(-7)
      .reduce((s, d) => s + d.sold_count, 0);
    return { name: st.name.replace('L咖啡廳 ', ''), ...imp,
      rate: listed7 ? Math.round((sold7 / listed7) * 100) : 0 };
  }).sort((a, b) => b.portions - a.portions);
  const maxStore = Math.max(1, ...storeRows.map((r) => r.portions));

  const restock = [...products].filter((p) => p.is_on_shelf)
    .sort((a, b) => b.sold_count - a.sold_count).slice(0, 3)
    .map((p) => ({ ...p, suggest: Math.max(2, Math.round(p.sold_count / 7)) }));
  const suggestTotal = restock.reduce((s, p) => s + p.suggest, 0);

  return (
    <>
      <h2 className="admin-title">數據報表</h2>

      <h3 className="report-sec">營運</h3>
      <StatTiles tiles={[
        { label: '今日平均客單', value: nt(avgTicket) },
        { label: '今日消費者省下', value: nt(savedOf(todayOrders)), tone: 'leaf' },
        { label: '取貨完成率', value: `${validOrders ? Math.round((completed / validOrders) * 100) : 0}%`, sub: `${completed} 筆完成` },
        { label: '熱賣商品', value: hot ? hot.name : '—', sub: hot ? `售出 ${hot.sold_count} 份` : undefined, tone: 'sun' },
      ]} />

      <h3 className="report-sec">惜食成果（估算）</h3>
      <StatTiles tiles={[
        { label: '本月拯救', value: `${monthImpact.portions} 份`, tone: 'leaf' },
        { label: '本月減少浪費', value: `${oneDecimal(monthImpact.foodKg)} kg` },
        { label: '本月減少碳排', value: `${oneDecimal(monthImpact.co2Kg)} kg`, sub: 'CO₂e' },
        { label: '本月約種樹', value: `${oneDecimal(monthImpact.trees)} 棵`, tone: 'sun' },
        { label: '累計拯救', value: `${impact.portions} 份`, tone: 'leaf' },
        { label: '累計減少浪費', value: `${oneDecimal(impact.foodKg)} kg` },
        { label: '累計減少碳排', value: `${oneDecimal(impact.co2Kg)} kg`, sub: 'CO₂e' },
        { label: '累計約種樹', value: `${oneDecimal(impact.trees)} 棵`, tone: 'sun' },
      ]} />
      <SustainabilityCard stats={stats} daily={daily} orders={orders} categoryTitle="分類佔比" />

      <section className="card" style={{ marginTop: 16 }}>
        <h3>近 7 日上架 vs 售出</h3>
        <div className="legend">
          <span><i style={{ background: '#ddc096' }} />上架</span>
          <span><i style={{ background: '#5b7a4e' }} />售出</span>
        </div>
        <div className="bars">
          {days.map((d) => (
            <div key={d.date} className="bar-day">
              <div className="bar-pair">
                <div className="bar listed" style={{ height: `${(d.listed / maxBar) * 100}%` }} title={`上架 ${d.listed}`} />
                <div className="bar sold" style={{ height: `${(d.sold / maxBar) * 100}%` }} title={`售出 ${d.sold}`} />
              </div>
              <div className="muted" style={{ fontSize: 12 }}>{d.date.slice(5)}</div>
              <div className="muted" style={{ fontSize: 12 }}>{d.sold}/{d.listed}</div>
            </div>
          ))}
        </div>
        <StatTiles tiles={[
          { label: '7 日上架', value: `${totalListed} 份` },
          { label: '7 日售出', value: `${totalSold} 份`, tone: 'leaf' },
          { label: '去化率', value: `${sellRate}%`, tone: 'sun' },
          { label: '售出最多', value: bestDay ? `${bestDay.date.slice(5)}` : '—', sub: bestDay ? `${bestDay.sold} 份` : undefined },
        ]} />
      </section>

      <div className="board" style={{ marginTop: 16 }}>
        <section className="card">
          <CategoryBars orders={orders} title="品類銷售占比" />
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
              <span className="cat-bar-num">{r.portions} 份・去化 {r.rate}%</span>
            </div>
          ))}
          {storeRows.map((r) => (
            <div key={`${r.name}-sub`} className="spread muted" style={{ marginTop: 6 }}>
              <span>{r.name}</span>
              <span>減廢 {oneDecimal(r.foodKg)} kg・減碳 {oneDecimal(r.co2Kg)} kg</span>
            </div>
          ))}
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="spread">
          <h3>明日備貨建議</h3>
          <span className="serif" style={{ fontSize: 26, color: '#c96f4a' }}>{suggestTotal} 份</span>
        </div>
        {restock.map((p) => (
          <div key={p.id} className="spread" style={{ marginTop: 10 }}>
            <span className="product-cell">
              <span className="product-thumb"><ProductIllustration name={p.name} category={p.category} /></span>
              <span><strong>{p.name}</strong><div className="muted">售出 {p.sold_count}・剩 {p.stock}</div></span>
            </span>
            <span className="badge amber">建議 {p.suggest} 份</span>
          </div>
        ))}
      </section>
    </>
  );
}

function ConsumersTab({ orders, products, daily, stats }: {
  orders: Order[]; products: Product[];
  daily: Parameters<typeof SustainabilityCard>[0]['daily'];
  stats: Parameters<typeof SustainabilityCard>[0]['stats'];
}) {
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
        { label: '參與消費者', value: `${ranking.length} 人` },
        { label: '累計拯救', value: `${total.portions} 份`, tone: 'leaf' },
        { label: '共省下', value: nt(totalSaved), tone: 'sun' },
        { label: '取貨完成率', value: `${validOrders ? Math.round((completed / validOrders) * 100) : 0}%`, sub: `${completed} 筆完成` },
        { label: '減少浪費', value: `${oneDecimal(total.foodKg)} kg` },
        { label: '減少碳排', value: `${oneDecimal(total.co2Kg)} kg`, sub: `約種 ${oneDecimal(total.trees)} 棵樹` },
      ]} />
      <SustainabilityCard stats={stats} daily={daily} orders={orders} categoryTitle="分類佔比" />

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
              <span>消費 <strong>{nt(r.spent)}</strong></span>
              <span>減碳 <strong>{oneDecimal(r.co2Kg)} kg</strong></span>
              <span>減廢 <strong>{oneDecimal(r.foodKg)} kg</strong></span>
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
