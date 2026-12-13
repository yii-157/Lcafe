import { useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useData, useMinuteTick } from '../lib/useData';
import { CATEGORIES, Order, OrderStatus, Product, STATUS_LABEL } from '../lib/types';
import { formatWait, impactFromOrders, nt, oneDecimal, pickupInfo } from '../lib/logic';
import { ConfirmModal, SustainabilityCard } from './shared';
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
              <div className="brand-sub">惜食上架・訂單・數據</div>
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
            <p className="muted" style={{ marginTop: 10 }}>打烊前 1 小時，記得提醒客人準時來拿。</p>
            <button style={{ width: '100%', marginTop: 12 }} onClick={() => setTab('products')}>＋ 新增惜食商品</button>
          </section>
        </aside>

        <main className="admin-main">
        {data.newOrderAlert > 0 && (
          <div className="alert-banner">有 {data.newOrderAlert} 筆新訂單進來，請至訂單管理確認。
            <button className="ghost" style={{ marginLeft: 10 }} onClick={() => { setTab('orders'); data.clearNewOrderAlert(); }}>查看</button>
          </div>
        )}
        {notice && <div className="alert-banner">{notice}</div>}

        {tab === 'overview' && (
          <>
            <h2 className="admin-title">店家後台 · 門市營運</h2>
                        <h3 style={{ marginTop: 20, fontSize: 20 }}>今日總覽</h3>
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
                提醒：目前有 {processing.filter((o) => o.status === 'pending').length} 筆待確認訂單
                （含各門市），請盡快處理，客人都在等你確認。
              </div>
            )}

            <section className="card" style={{ marginTop: 16 }}>
            <h3 style={{ fontSize: 18 }}>目前處理中的訂單</h3>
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
              <summary>最新訂單（點開查看）</summary>
              <div style={{ marginTop: 12 }}>{orders.slice(0, 8).map(orderCard)}</div>
            </details>
          </>
        )}

        {tab === 'orders' && <OrdersTab orders={orders} storeById={storeById} renderCard={orderCard} />}
        {tab === 'products' && (
          <ProductsTab products={products} stores={stores} storeById={storeById}
            profileStoreId={profile.store_id} refresh={data.refresh} setNotice={setNotice} />
        )}
        {tab === 'reports' && (
          <ReportsTab orders={orders} products={products} daily={daily} stats={stats} />
        )}
        {tab === 'consumers' && <ConsumersTab orders={orders} />}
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
        <p className="muted" style={{ marginTop: 8 }}>店家帳號由平台審核開通，不開放自行註冊。</p>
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
        <p className="muted" style={{ textAlign: 'center', marginTop: 8 }}>課堂示範用，點一下即可進入後台。</p>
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

function OrdersTab({ orders, storeById, renderCard }: {
  orders: Order[]; storeById: Record<string, { name: string }>; renderCard: (o: Order) => JSX.Element;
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
      <div className="chips" style={{ margin: '12px 0' }}>
        {(['all', 'pending', 'preparing', 'ready', 'completed', 'cancelled'] as const).map((s) => (
          <button key={s} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>
            {s === 'all' ? '全部' : STATUS_LABEL[s]}（{s === 'all' ? orders.length : orders.filter((o) => o.status === s).length}）
          </button>
        ))}
      </div>
      <div className="row" style={{ marginBottom: 14 }}>
        <input style={{ flex: 2 }} placeholder="搜尋訂單編號／顧客／門市" value={query} onChange={(e) => setQuery(e.target.value)} />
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
    setNotice(error ? `儲存失敗：${error.message}` : form.id ? '商品已更新' : '商品已上架，消費者端即時可見');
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
            <div className="muted">{form.category}統一圖片，換分類自動換圖</div>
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
        <p className="muted" style={{ marginTop: 8 }}>取餐時段自動為該門市打烊前 1 小時。</p>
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

function ReportsTab({ orders, products, daily, stats }: {
  orders: Order[]; products: Product[];
  daily: { listing_date: string; listed_count: number; sold_count: number }[];
  stats: Parameters<typeof SustainabilityCard>[0]['stats'];
}) {
  // 近 7 日上架 vs 售出（跨門市加總）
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
  const impact = impactFromOrders(orders);

  const categoryShare = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of orders) if (o.status !== 'cancelled')
      for (const it of o.order_items ?? []) map.set(it.category_snapshot, (map.get(it.category_snapshot) ?? 0) + it.qty);
    const total = [...map.values()].reduce((a, b) => a + b, 0) || 1;
    return [...map.entries()].map(([name, qty]) => ({ name, qty, pct: Math.round((qty / total) * 100) }))
      .sort((a, b) => b.qty - a.qty);
  }, [orders]);

  const restock = [...products].filter((p) => p.is_on_shelf)
    .sort((a, b) => b.sold_count - a.sold_count).slice(0, 5);

  return (
    <>
      <h2 className="admin-title">數據報表</h2>
      <SustainabilityCard stats={stats} />

      <section className="card" style={{ marginTop: 16 }}>
        <h3>近 7 日惜食上架與售出趨勢</h3>
                <div className="legend">
          <span><i style={{ background: '#ddc096' }} />上架總份數</span>
          <span><i style={{ background: '#5b7a4e' }} />成功售出份數</span>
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
        <p style={{ marginTop: 10 }}>
          7 日去化率 <strong>{totalListed ? Math.round((totalSold / totalListed) * 100) : 0}%</strong>
          （售出 {totalSold}／上架 {totalListed} 份）；累計減少食物浪費約 {oneDecimal(impact.foodKg)} kg、
          減少碳排放約 {oneDecimal(impact.co2Kg)} kg CO₂e（估算）。
        </p>
      </section>

      <div className="board" style={{ marginTop: 16 }}>
        <section className="card">
          <h3>品類占比</h3>
          {categoryShare.map((c) => (
            <div key={c.name} style={{ marginTop: 10 }}>
              <div className="spread"><span>{c.name}</span><span>{c.qty} 份・{c.pct}%</span></div>
              <div className="share-track">
                <div className="share-fill" style={{ width: `${c.pct}%` }} />
              </div>
            </div>
          ))}
        </section>
        <section className="card">
          <h3>明日備貨建議</h3>
                    {restock.map((p) => (
            <div key={p.id} className="spread" style={{ marginTop: 10 }}>
              <span>{p.name}</span>
              <span className="muted">已售 {p.sold_count}・剩 {p.stock}
                {p.stock <= 2 ? '・建議補貨' : p.sold_count >= 10 ? '・銷售穩定' : ''}</span>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

function ConsumersTab({ orders }: { orders: Order[] }) {
  const [query, setQuery] = useState('');
  const ranking = useMemo(() => {
    const map = new Map<string, Order[]>();
    for (const o of orders) {
      const key = o.customer_name || '消費者';
      map.set(key, [...(map.get(key) ?? []), o]);
    }
    return [...map.entries()].map(([name, list]) => {
      const impact = impactFromOrders(list);
      const done = list.filter((o) => o.status === 'completed').length;
      return { name, orders: list.length, done, ...impact,
        rate: list.length ? Math.round((done / list.length) * 100) : 0 };
    }).sort((a, b) => b.portions - a.portions);
  }, [orders]);
  const total = impactFromOrders(orders);
  const completed = orders.filter((o) => o.status === 'completed').length;

  return (
    <>
      <h2 className="admin-title">消費者惜食狀況</h2>
      <div className="kpis">
        <div className="card kpi"><div className="kpi-label">參與消費者</div><div className="num">{ranking.length} 人</div></div>
        <div className="card kpi"><div className="kpi-label">累計拯救</div><div className="num">{total.portions} 份</div></div>
        <div className="card kpi"><div className="kpi-label">減少碳排放（估算）</div><div className="num">{oneDecimal(total.co2Kg)} kg</div></div>
        <div className="card kpi"><div className="kpi-label">取貨完成率</div>
          <div className="num">{orders.length ? Math.round((completed / orders.length) * 100) : 0}%</div></div>
      </div>
      <input placeholder="搜尋消費者" value={query} onChange={(e) => setQuery(e.target.value)} style={{ marginBottom: 12 }} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>排名</th><th>消費者</th><th>訂單</th><th>拯救份數</th><th>減少浪費</th><th>減碳</th><th>完成率</th></tr></thead>
          <tbody>
            {ranking.filter((r) => r.name.includes(query)).map((r, i) => (
              <tr key={r.name}>
                <td>{i + 1}</td><td>{r.name}</td><td>{r.orders} 筆</td><td>{r.portions} 份</td>
                <td>{oneDecimal(r.foodKg)} kg</td><td>{oneDecimal(r.co2Kg)} kg CO₂e</td><td>{r.rate}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
