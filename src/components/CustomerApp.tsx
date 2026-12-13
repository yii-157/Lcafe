import { useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useData, useMinuteTick } from '../lib/useData';
import { CATEGORIES, Order, Product, STATUS_LABEL } from '../lib/types';
import { expiryInfo, impactFromOrders, last7DayPortions, levelFromPortions, monthOrders, nt, oneDecimal, pickupInfo, taipeiDateLabel } from '../lib/logic';
import { CategoryBars, ConfirmModal, CustomerAuthModal, ExpiryPill, MiniTrend, OrderTimeline, StatTiles, SustainabilityCard } from './shared';
import { CartIcon, ClockIcon, HeroIllustration, LeafIcon, ProductIllustration, SearchIcon, StoreIcon, TreeIcon } from './illustrations';

type Tab = 'shop' | 'orders' | 'impact';

export default function CustomerApp() {
  const data = useData();
  useMinuteTick();
  const { profile, stores, products, orders, daily, stats } = data;
  const [tab, setTab] = useState<Tab>('shop');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [storeFilter, setStoreFilter] = useState('all');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [showAuth, setShowAuth] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const storeById = useMemo(() => Object.fromEntries(stores.map((s) => [s.id, s])), [stores]);
  const visible = products.filter((p) =>
    p.is_on_shelf &&
    (category === '全部' || p.category === category) &&
    (storeFilter === 'all' || p.store_id === storeFilter) &&
    (p.name.includes(query) || p.description.includes(query)));
  const onShelf = products.filter((p) => p.is_on_shelf);
  const totalPortions = onShelf.reduce((n, p) => n + p.stock, 0);

  const cartItems = Object.entries(cart)
    .map(([id, qty]) => ({ product: products.find((p) => p.id === id)!, qty }))
    .filter((x) => x.product && x.qty > 0);
  const cartCount = cartItems.reduce((s, x) => s + x.qty, 0);
  const cartTotal = cartItems.reduce((s, x) => s + x.product.rescue_price * x.qty, 0);
  const cartStore = cartItems[0]?.product.store_id;

  function addToCart(p: Product) {
    if (expiryInfo(p, storeById[p.store_id]).state === 'expired') {
      setNotice(`「${p.name}」已過保存時限，不能下單。`);
      return;
    }
    if (cartStore && cartStore !== p.store_id) {
      setNotice('購物車已有其他門市的商品，一次只能訂同一家門市，請先清空購物車。');
      return;
    }
    setNotice('');
    setCart((c) => ({ ...c, [p.id]: Math.min((c[p.id] ?? 0) + 1, p.stock) }));
  }
  function decCart(p: Product) {
    setCart((c) => ({ ...c, [p.id]: Math.max(0, (c[p.id] ?? 0) - 1) }));
  }

  async function checkout() {
    if (!supabase || cartItems.length === 0) return;
    const expired = cartItems.find((x) => expiryInfo(x.product, storeById[x.product.store_id]).state === 'expired');
    if (expired) {
      setNotice(`「${expired.product.name}」已過保存時限，請先從購物車移除。`);
      return;
    }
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
    setNotice(error ? `取消失敗：${error.message}` : '訂單已取消，份數已加回。');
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
            <div className="row">
              <span className="user-pill">{profile.name}</span>
              <button className="ghost topbar-btn" onClick={() => supabase?.auth.signOut()}>登出</button>
            </div>
          ) : (
            <button className="brown topbar-btn" onClick={() => setShowAuth(true)}>登入／註冊</button>
          )}
        </div>
      </header>

      <div className="hero-wrap">
        <section className="hero">
          <div>
            <h1>今天的好食物，別讓它被丟掉。</h1>
            <p>打烊前 1 小時取餐，惜食價帶回家。</p>
            <div className="hero-stats">
              <span>{taipeiDateLabel()}</span>
              <span>今日 {onShelf.length} 項・{totalPortions} 份</span>
              {stats && <span>本月已拯救 {stats.month_portions} 份</span>}
              {!profile && (
                <button className="hero-login" onClick={() => setShowAuth(true)}>登入／註冊</button>
              )}
            </div>
          </div>
          <div className="hero-art" aria-hidden="true"><HeroIllustration /></div>
        </section>
      </div>

      <nav className="tabs-row" aria-label="消費者分頁">
        <button className={`tab-pill ${tab === 'shop' ? 'on' : ''}`} onClick={() => setTab('shop')}>逛惜食</button>
        <button className={`tab-pill ${tab === 'orders' ? 'on' : ''}`} onClick={() => setTab('orders')}>我的訂單</button>
        <button className={`tab-pill ${tab === 'impact' ? 'on' : ''}`} onClick={() => setTab('impact')}>我的惜食</button>
      </nav>

      {tab === 'shop' && (
        <>
          <div className="sticky-bar">
            <div className="inner">
              <div className="search-row">
                <div className="search-box">
                  <SearchIcon size={16} />
                  <input placeholder="搜尋商品…" value={query}
                    onChange={(e) => setQuery(e.target.value)} aria-label="搜尋商品" />
                </div>
                <select className="store-select" value={storeFilter} onChange={(e) => setStoreFilter(e.target.value)} aria-label="選擇門市">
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
            {data.loading ? <p className="muted" style={{ marginTop: 20 }}>載入中…</p> : visible.length === 0 ? (
              <div className="empty-note">
                <div className="big">目前沒有符合的商品</div>
                <p>晚一點再來看看，打烊前通常會上架更多。</p>
              </div>
            ) : (
              <>
                <div className="spread section-title">
                  <h2>今天的惜食</h2>
                  <span className="muted">共 {visible.length} 項・{visible.reduce((n, x) => n + x.stock, 0)} 份</span>
                </div>
                <div className="grid">
                  {visible.map((p) => {
                    const store = storeById[p.store_id];
                    const pk = store ? pickupInfo(store.closing_time) : null;
                    const expired = expiryInfo(p, store).state === 'expired';
                    const discount = p.original_price > 0
                      ? Math.round((1 - p.rescue_price / p.original_price) * 100) : 0;
                    const inCart = cart[p.id] ?? 0;
                    return (
                      <article key={p.id} className="product">
                        <div className="thumb">
                          <ProductIllustration name={p.name} category={p.category} />
                          {discount > 0 && <span className="discount-badge">-{discount}%</span>}
                          {p.stock > 0 && p.stock <= 3 && <span className="left-badge">只剩 {p.stock} 份</span>}
                          {expired && p.stock > 0 && <div className="soldout-veil">已過保存時限</div>}
                          {!expired && p.stock <= 0 && <div className="soldout-veil">已賣完</div>}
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
                          <div className="add-btn">
                            {expired ? (
                              <button className="soldout" disabled>已過保存時限</button>
                            ) : p.stock <= 0 ? (
                              <button className="soldout" disabled>已賣完</button>
                            ) : inCart > 0 ? (
                              <div className="qty-stepper">
                                <button className="minus" aria-label="減少數量" onClick={() => decCart(p)}>−</button>
                                <span className="qty-label">已選 {inCart} 份</span>
                                <button className="plus" aria-label="增加數量" onClick={() => addToCart(p)}>＋</button>
                              </div>
                            ) : (
                              <button onClick={() => addToCart(p)}><CartIcon />加入購物車</button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}

            {cartItems.length > 0 && (
              <section className="card cart-card" id="cart">
                <h2 style={{ fontSize: 20 }}>購物車（{storeById[cartStore!]?.name}）</h2>
                {cartItems.map(({ product, qty }) => (
                  <div key={product.id} className="spread" style={{ marginTop: 10 }}>
                    <span>{product.name} × {qty}</span>
                    <span className="row">
                      <span>{nt(product.rescue_price * qty)}</span>
                      <button className="ghost" style={{ minHeight: 40, padding: '7px 14px' }}
                        onClick={() => setCart((c) => ({ ...c, [product.id]: 0 }))}>移除</button>
                    </span>
                  </div>
                ))}
                {cartStore && storeById[cartStore] && (
                  <p className="pickup" style={{ marginTop: 10 }}>
                    {pickupInfo(storeById[cartStore].closing_time).shortLabel}・{pickupInfo(storeById[cartStore].closing_time).countdownLabel}（打烊前 1 小時）
                  </p>
                )}
                <div className="spread" style={{ marginTop: 14 }}>
                  <strong>合計 {nt(cartTotal)}</strong>
                  <button disabled={busy} onClick={checkout} style={{ minHeight: 50, padding: '12px 26px' }}>
                    {busy ? '下單中…' : profile ? '確認下單' : '登入後下單'}
                  </button>
                </div>
              </section>
            )}

            <SustainabilityCard stats={stats} daily={daily} products={products} />
          </main>

          {cartItems.length > 0 && (
            <button className="cart-bar" onClick={() =>
              document.getElementById('cart')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
              <span>購物車 {cartCount} 份</span>
              <span>{nt(cartTotal)}・去結帳</span>
            </button>
          )}
        </>
      )}

      {tab === 'orders' && (
        <main className="container">
          <h2 style={{ margin: '16px 0 12px', fontSize: 22 }}>我的訂單</h2>
          {notice && <div className="alert-banner">{notice}</div>}
          {!profile ? (
            <div className="empty-note">
              <div className="big">登入後就能看訂單</div>
              <p>訂單和取貨碼都會綁在你的帳號裡。</p>
              <button style={{ marginTop: 14 }} onClick={() => setShowAuth(true)}>登入／註冊</button>
            </div>
          ) : orders.length === 0 ? (
            <div className="empty-note">
              <div className="big">還沒有訂單</div>
              <p>去逛逛今日惜食，把好食物帶回家。</p>
              <button style={{ marginTop: 14 }} onClick={() => setTab('shop')}>逛惜食</button>
            </div>
          ) : orders.map((o) => {
            const store = storeById[o.store_id];
            const pk = store ? pickupInfo(store.closing_time) : null;
            return (
              <article key={o.id} className="card" style={{ marginBottom: 12 }}>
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
                <div className="spread" style={{ marginTop: 10 }}>
                  <span>合計 <strong>{nt(o.total)}</strong></span>
                  <span>取貨碼 <strong className="serif" style={{ fontSize: 22 }}>{o.pickup_code}</strong></span>
                </div>
                <OrderTimeline order={o} />
                {pk && o.status !== 'completed' && o.status !== 'cancelled' && (
                  <p className={`pickup ${pk.urgent ? 'urgent' : pk.state === 'during' ? 'now' : ''}`} style={{ marginTop: 6 }}>
                    {pk.shortLabel}・{pk.countdownLabel}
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
          {!profile ? (
            <>
              <div className="empty-note">
                <div className="big">登入後看你的惜食成果</div>
                <button style={{ marginTop: 14 }} onClick={() => setShowAuth(true)}>登入／註冊</button>
              </div>
              <SustainabilityCard stats={stats} daily={daily} products={products} />
            </>
          ) : (() => {
            const monthImpact = impactFromOrders(monthOrders(orders));
            const level = levelFromPortions(impact.portions);
            const doneCount = orders.filter((o) => o.status === 'completed').length;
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

                <h3 className="report-sec">本月</h3>
                <StatTiles tiles={[
                  { label: '拯救', value: `${monthImpact.portions} 份`, tone: 'leaf' },
                  { label: '減少浪費', value: `${oneDecimal(monthImpact.foodKg)} kg` },
                  { label: '減少碳排', value: `${oneDecimal(monthImpact.co2Kg)} kg`, sub: 'CO₂e' },
                  { label: '等於種樹', value: `${oneDecimal(monthImpact.trees)} 棵`, tone: 'sun' },
                ]} />

                <h3 className="report-sec">累計</h3>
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
                </section>

                <SustainabilityCard stats={stats} daily={daily} orders={orders} products={products} categoryTitle="我拯救的分類" />
              </>
            );
          })()}
        </main>
      )}

      {showAuth && <CustomerAuthModal onClose={() => setShowAuth(false)} onDone={() => data.refresh()} />}
      {cancelTarget && (
        <ConfirmModal
          title="取消這筆訂單？"
          message={`確定要取消訂單 ${cancelTarget.order_no} 嗎？取消後商品份數會自動加回，取貨碼也會失效。`}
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
