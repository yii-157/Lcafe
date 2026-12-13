import { useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useData, useMinuteTick } from '../lib/useData';
import { CATEGORIES, Order, Product, STATUS_LABEL } from '../lib/types';
import { impactFromOrders, nt, oneDecimal, pickupInfo } from '../lib/logic';
import { CustomerAuthModal, SustainabilityCard } from './shared';
import { LeafIcon, ProductIllustration } from './illustrations';

type Tab = 'shop' | 'orders' | 'impact';

export default function CustomerApp() {
  const data = useData();
  useMinuteTick();
  const { profile, stores, products, orders, stats } = data;
  const [tab, setTab] = useState<Tab>('shop');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [storeFilter, setStoreFilter] = useState('all');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [showAuth, setShowAuth] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const storeById = useMemo(() => Object.fromEntries(stores.map((s) => [s.id, s])), [stores]);
  const visible = products.filter((p) =>
    p.is_on_shelf &&
    (category === '全部' || p.category === category) &&
    (storeFilter === 'all' || p.store_id === storeFilter) &&
    (p.name.includes(query) || p.description.includes(query)));

  const cartItems = Object.entries(cart)
    .map(([id, qty]) => ({ product: products.find((p) => p.id === id)!, qty }))
    .filter((x) => x.product && x.qty > 0);
  const cartTotal = cartItems.reduce((s, x) => s + x.product.rescue_price * x.qty, 0);
  const cartStore = cartItems[0]?.product.store_id;

  function addToCart(p: Product) {
    if (cartStore && cartStore !== p.store_id) {
      setNotice('購物車已有其他門市的商品，一次只能訂同一家門市，請先清空購物車。');
      return;
    }
    setNotice('');
    setCart((c) => ({ ...c, [p.id]: Math.min((c[p.id] ?? 0) + 1, p.stock) }));
  }

  async function checkout() {
    if (!supabase || cartItems.length === 0) return;
    if (!profile) { setShowAuth(true); return; }
    setBusy(true);
    setNotice('');
    const { data: result, error } = await supabase.rpc('place_order', {
      p_store_id: cartStore,
      p_items: cartItems.map((x) => ({ product_id: x.product.id, qty: x.qty })),
    });
    setBusy(false);
    if (error) { setNotice(`下單失敗：${error.message}`); return; }
    const order = Array.isArray(result) ? result[0] : result;
    setCart({});
    await data.refresh();
    setTab('orders');
    setNotice(`下單成功！訂單 ${order?.order_no ?? ''}，取貨碼 ${order?.pickup_code ?? ''}，請於取餐時段到店取貨。`);
  }

  async function cancelOrder(o: Order) {
    if (!supabase) return;
    const { error } = await supabase.rpc('cancel_order', { p_order_id: o.id });
    setNotice(error ? `取消失敗：${error.message}` : '訂單已取消，庫存已加回。');
    await data.refresh();
  }

  const impact = impactFromOrders(orders);
  const moneySaved = orders.filter((o) => o.status !== 'cancelled')
    .reduce((s, o) => s + (o.order_items ?? []).reduce((t, it) => {
      const p = products.find((x) => x.id === it.product_id);
      return t + (p ? (p.original_price - it.price) * it.qty : 0);
    }, 0), 0);

  return (
    <div>
      <header className="cust-header">
        <div className="brand">
          <span className="brand-mark"><LeafIcon size={22} /></span>
          <div>
            <h1>L咖啡廳惜食</h1>
            <div className="sub">打烊前，把它們帶回家</div>
          </div>
        </div>
        {profile ? (
          <div className="row">
            <span className="muted">{profile.name}</span>
            <button className="ghost" onClick={() => supabase?.auth.signOut()}>登出</button>
          </div>
        ) : (
          <button onClick={() => setShowAuth(true)}>登入／註冊</button>
        )}
      </header>

      {tab === 'shop' && (
        <>
          <div className="sticky-bar">
            <div className="inner">
              <div className="row">
                <input style={{ flex: 2 }} placeholder="搜尋惜食商品…" value={query}
                  onChange={(e) => setQuery(e.target.value)} />
                <select style={{ flex: 1 }} value={storeFilter} onChange={(e) => setStoreFilter(e.target.value)}>
                  <option value="all">全部門市</option>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div className="chips">
                {['全部', ...CATEGORIES].map((c) => (
                  <button key={c} className={`chip ${category === c ? 'on' : ''}`} onClick={() => setCategory(c)}>{c}</button>
                ))}
              </div>
            </div>
          </div>

          <main className="container">
            {notice && <div className="alert-banner">{notice}</div>}
            {data.loading ? <p className="muted">載入中…</p> : visible.length === 0 ? (
              <p className="muted" style={{ marginTop: 20 }}>目前沒有符合的惜食商品，晚點再來看看。</p>
            ) : (
              <>
              <div className="spread section-title">
                <h2>今日惜食精選</h2>
                <span className="muted">共 {visible.length} 項・{visible.reduce((n, x) => n + x.stock, 0)} 份</span>
              </div>
              <div className="grid">
                {visible.map((p) => {
                  const store = storeById[p.store_id];
                  const pk = store ? pickupInfo(store.closing_time) : null;
                  return (
                    <article key={p.id} className="card product">
                      <div className="thumb"><ProductIllustration name={p.name} category={p.category} /></div>
                      <div className="spread">
                        <strong>{p.name}</strong>
                        <span className="badge">{p.category}</span>
                      </div>
                      <p className="muted desc">{store?.name}・{p.description}</p>
                      <div style={{ marginTop: 6 }}>
                        <span className="price">{nt(p.rescue_price)}</span>
                        <span className="was">{nt(p.original_price)}</span>
                      </div>
                      {p.stock <= 3 && p.stock > 0
                        ? <p className="stock-low">只剩 {p.stock} 份</p>
                        : <p className="muted">剩餘 {p.stock} 份</p>}
                      {pk && (
                        <p className={`pickup ${pk.urgent ? 'urgent' : ''}`}>
                          取餐時段 {pk.windowLabel}（打烊前 1 小時）・{pk.countdownLabel}
                        </p>
                      )}
                      <div className="add-btn">
                        <button disabled={p.stock <= 0} onClick={() => addToCart(p)}>
                          {p.stock <= 0 ? '已售完' : `加入購物車${cart[p.id] ? `（${cart[p.id]}）` : ''}`}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
              </>
            )}

            {cartItems.length > 0 && (
              <section className="card" style={{ marginTop: 18 }}>
                <h2>購物車（{storeById[cartStore!]?.name}）</h2>
                {cartItems.map(({ product, qty }) => (
                  <div key={product.id} className="spread" style={{ marginTop: 8 }}>
                    <span>{product.name} × {qty}</span>
                    <span className="row">
                      <span>{nt(product.rescue_price * qty)}</span>
                      <button className="ghost" onClick={() => setCart((c) => ({ ...c, [product.id]: 0 }))}>移除</button>
                    </span>
                  </div>
                ))}
                {cartStore && storeById[cartStore] && (
                  <p className="pickup">
                    取餐時段 {pickupInfo(storeById[cartStore].closing_time).windowLabel}・
                    {pickupInfo(storeById[cartStore].closing_time).countdownLabel}
                  </p>
                )}
                <div className="spread" style={{ marginTop: 12 }}>
                  <strong>合計 {nt(cartTotal)}</strong>
                  <button disabled={busy} onClick={checkout}>
                    {profile ? '確認下單' : '登入後下單'}
                  </button>
                </div>
              </section>
            )}

            <SustainabilityCard stats={stats} />
          </main>
        </>
      )}

      {tab === 'orders' && (
        <main className="container">
          <h2 style={{ margin: '14px 0' }}>我的訂單</h2>
          {notice && <div className="alert-banner">{notice}</div>}
          {!profile ? <p className="muted">登入後可查看你的訂單。</p>
            : orders.length === 0 ? <p className="muted">尚無訂單，去看看今日惜食吧。</p>
            : orders.map((o) => {
              const store = storeById[o.store_id];
              const pk = store ? pickupInfo(store.closing_time) : null;
              return (
                <article key={o.id} className="card" style={{ marginBottom: 12 }}>
                  <div className="spread">
                    <strong>{o.order_no}</strong>
                    <span className={`badge ${o.status === 'cancelled' ? 'gray' : o.status === 'ready' ? 'amber' : ''}`}>
                      {STATUS_LABEL[o.status]}
                    </span>
                  </div>
                  <p className="muted">{store?.name}・{new Date(o.created_at).toLocaleString('zh-TW')}</p>
                  {(o.order_items ?? []).map((it) => (
                    <div key={it.id} className="spread"><span>{it.name_snapshot} × {it.qty}</span><span>{nt(it.price * it.qty)}</span></div>
                  ))}
                  <div className="spread" style={{ marginTop: 8 }}>
                    <span>合計 <strong>{nt(o.total)}</strong></span>
                    <span>取貨碼 <strong style={{ fontSize: 20 }}>{o.pickup_code}</strong></span>
                  </div>
                  {pk && o.status !== 'completed' && o.status !== 'cancelled' && (
                    <p className={`pickup ${pk.urgent ? 'urgent' : ''}`}>
                      取餐時段 {pk.windowLabel}・{pk.countdownLabel}
                    </p>
                  )}
                  {(o.status === 'pending' || o.status === 'preparing') && (
                    <button className="ghost" style={{ marginTop: 10 }} onClick={() => cancelOrder(o)}>取消訂單</button>
                  )}
                </article>
              );
            })}
        </main>
      )}

      {tab === 'impact' && (
        <main className="container">
          <h2 style={{ margin: '14px 0' }}>我的惜食</h2>
          {!profile ? <p className="muted">登入後可查看你的惜食成果。</p> : (
            <>
              <div className="kpis">
                <div className="card kpi"><div className="muted">拯救份數</div><div className="num">{impact.portions} 份</div></div>
                <div className="card kpi"><div className="muted">共省下</div><div className="num">{nt(moneySaved)}</div></div>
                <div className="card kpi"><div className="muted">減少食物浪費（估算）</div><div className="num">{oneDecimal(impact.foodKg)} kg</div></div>
                <div className="card kpi"><div className="muted">減少碳排放（估算）</div><div className="num">{oneDecimal(impact.co2Kg)} kg CO₂e</div></div>
                <div className="card kpi"><div className="muted">約等同種樹</div><div className="num">{oneDecimal(impact.trees)} 棵</div></div>
              </div>
              <SustainabilityCard stats={stats} />
            </>
          )}
        </main>
      )}

      <nav className="bottom-nav">
        <button className={tab === 'shop' ? 'on' : ''} onClick={() => setTab('shop')}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1.2 11a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8L5 8Z" fill="none" stroke="currentColor" strokeWidth="1.9"/><path d="M8.5 10V6.5a3.5 3.5 0 0 1 7 0V10" fill="none" stroke="currentColor" strokeWidth="1.9"/></svg>
          今日惜食
        </button>
        <button className={tab === 'orders' ? 'on' : ''} onClick={() => setTab('orders')}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2" fill="none" stroke="currentColor" strokeWidth="1.9"/><path d="M9 9h6M9 13h6M9 17h4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"/></svg>
          我的訂單
        </button>
        <button className={tab === 'impact' ? 'on' : ''} onClick={() => setTab('impact')}>
          <LeafIcon size={20} />
          我的惜食
        </button>
      </nav>

      {showAuth && <CustomerAuthModal onClose={() => setShowAuth(false)} onDone={() => data.refresh()} />}
    </div>
  );
}
