import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { CATEGORIES, DailyListing, Order, PlatformStats } from '../lib/types';
import { categoryBreakdown, last7DayPortions, oneDecimal, validateTaiwanMobile } from '../lib/logic';
import { CO2_PER_TREE_YEAR } from '../lib/types';
import { BoltIcon, CloudIcon, DocIcon, LeafIcon, ScaleIcon, TreeIcon } from './illustrations';

const CAT_COLORS = ['#c96f4a', '#5b7a4e', '#b7791f', '#4a2c1a'];

/** 各分類份數橫條（少字多圖） */
export function CategoryBars({ orders, title }: { orders: Order[]; title: string }) {
  const rows = categoryBreakdown(orders, CATEGORIES);
  const max = Math.max(1, ...rows.map((r) => r.qty));
  return (
    <div>
      <h3 className="report-sec">{title}</h3>
      {rows.map((r, i) => (
        <div key={r.name} className="cat-bar-row">
          <span className="cat-bar-name">{r.name}</span>
          <span className="cat-bar-track">
            <span className="cat-bar-fill" style={{ width: `${(r.qty / max) * 100}%`, background: CAT_COLORS[i % 4] }} />
          </span>
          <span className="cat-bar-num">{r.qty} 份・{r.pct}%</span>
        </div>
      ))}
    </div>
  );
}

/** 近 7 天小趨勢圖（直條） */
export function MiniTrend({ points, title }: { points: { label: string; value: number }[]; title: string }) {
  const max = Math.max(1, ...points.map((x) => x.value));
  return (
    <div>
      <h3 className="report-sec">{title}</h3>
      <div className="mini-trend">
        {points.map((x) => (
          <div key={x.label} className="mini-trend-day">
            <span className="mini-trend-num">{x.value}</span>
            <span className="mini-trend-bar" style={{ height: `${Math.max(6, (x.value / max) * 72)}px` }} />
            <span className="mini-trend-label">{x.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** 大數字磚 */
export function StatTiles({ tiles }: { tiles: { label: string; value: string; sub?: string; tone?: string }[] }) {
  return (
    <div className="stat-tiles">
      {tiles.map((t) => (
        <div key={t.label} className={`stat-tile ${t.tone ?? ''}`}>
          <div className="stat-tile-label">{t.label}</div>
          <div className="stat-tile-value">{t.value}</div>
          {t.sub && <div className="stat-tile-sub">{t.sub}</div>}
        </div>
      ))}
    </div>
  );
}

/** 本月惜食計劃永續成果卡：大數字 + 圖示為主，詳細報表點開彈窗看 */
export function SustainabilityCard({ stats, daily, orders, categoryTitle }: {
  stats: PlatformStats | null; daily?: DailyListing[]; orders?: Order[]; categoryTitle?: string;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!stats) return null;
  const trees = stats.month_co2_kg / CO2_PER_TREE_YEAR;
  return (
    <section className="card sustain-card">
      <div className="sustain-head">
        <h2>本月惜食成果</h2>
        <button className="report-btn" onClick={() => setOpen(true)}><DocIcon />查看報表</button>
      </div>
      <div className="sustain">
        <div className="box green">
          <div className="box-label"><ScaleIcon />減少浪費</div>
          <div className="big">{oneDecimal(stats.month_food_kg)} <span className="unit">kg</span></div>
          <div className="box-note">拯救 {stats.month_portions} 份</div>
        </div>
        <div className="box yellow">
          <div className="box-label"><CloudIcon />減少碳排</div>
          <div className="big">{oneDecimal(stats.month_co2_kg)} <span className="unit">kg CO₂e</span></div>
          <div className="box-note">約種 {oneDecimal(trees)} 棵樹</div>
        </div>
      </div>
      {open && (
        <div className="modal-back" onClick={() => setOpen(false)}>
          <div className="modal report-modal" role="dialog" aria-modal="true" aria-label="惜食成果報表"
            onClick={(e) => e.stopPropagation()}>
            <button className="close-x" aria-label="關閉報表" onClick={() => setOpen(false)}>✕</button>
            <h2>惜食成果報表</h2>
            <h3 className="report-sec">本月成果</h3>
            <StatTiles tiles={[
              { label: '拯救餐點', value: `${stats.month_portions} 份`, tone: 'leaf' },
              { label: '減少浪費', value: `${oneDecimal(stats.month_food_kg)} kg` },
              { label: '減少碳排', value: `${oneDecimal(stats.month_co2_kg)} kg`, sub: 'CO₂e' },
              { label: '等於種樹', value: `${oneDecimal(trees)} 棵`, tone: 'sun' },
            ]} />
            <div className="tree-row" aria-hidden="true">
              {Array.from({ length: Math.min(10, Math.max(1, Math.round(trees))) }).map((_, i) => (
                <TreeIcon key={i} size={22} />
              ))}
            </div>
            <h3 className="report-sec">累計成果</h3>
            <StatTiles tiles={[
              { label: '累計拯救', value: `${stats.total_portions} 份`, tone: 'leaf' },
              { label: '本月占全部', value: `${stats.total_portions ? Math.round((stats.month_portions / stats.total_portions) * 100) : 0}%` },
            ]} />
            {orders && orders.length > 0 && (
              <CategoryBars orders={orders} title={categoryTitle ?? '各分類份數'} />
            )}
            {daily && daily.length > 0 ? (
              <MiniTrend title="近 7 天拯救趨勢（份）" points={(() => {
                const map = new Map<string, number>();
                for (const d of daily) map.set(d.listing_date, (map.get(d.listing_date) ?? 0) + d.sold_count);
                return [...map.entries()].sort().slice(-7)
                  .map(([date, value]) => ({ label: date.slice(5).replace('-', '/'), value }));
              })()} />
            ) : orders && orders.length > 0 ? (
              <MiniTrend title="近 7 天拯救趨勢（份）"
                points={last7DayPortions(orders).map((d) => ({ label: d.label, value: d.portions }))} />
            ) : null}
            <h3 className="report-sec">每份怎麼算（估算）</h3>
            <div className="report-rows">
              <div className="report-row"><span>麵包糕點</span><strong>浪費 0.18 kg／碳排 0.45 kg</strong></div>
              <div className="report-row"><span>輕食三明治</span><strong>浪費 0.25 kg／碳排 0.65 kg</strong></div>
              <div className="report-row"><span>甜點蛋糕</span><strong>浪費 0.15 kg／碳排 0.40 kg</strong></div>
              <div className="report-row"><span>咖啡飲品</span><strong>浪費 0.35 kg／碳排 0.30 kg</strong></div>
              <div className="report-row"><span>一棵樹一年吸收</span><strong>{CO2_PER_TREE_YEAR} kg 碳排</strong></div>
            </div>
            <p className="muted" style={{ marginTop: 12 }}><LeafIcon size={14} /> 用每份的估算值計算</p>
            <button style={{ width: '100%', marginTop: 16, minHeight: 50 }} onClick={() => setOpen(false)}>關閉</button>
          </div>
        </div>
      )}
    </section>
  );
}


/** 訂單狀態時間軸：已下單 → 店家確認 → 準備中 → 可取貨 → 已取貨；取消顯示已取消 */
export function OrderTimeline({ order, compact }: { order: Order; compact?: boolean }) {
  const fmt = (iso: string | null) => iso
    ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    : '';
  if (order.status === 'cancelled') {
    return (
      <ol className={`order-timeline cancelled ${compact ? 'compact' : ''}`} aria-label="訂單狀態：已取消">
        <li className="done"><span className="tl-dot">✓</span><span className="tl-label">已下單</span>
          {!compact && <span className="tl-time">{fmt(order.created_at)}</span>}</li>
        <li className="cancelled"><span className="tl-dot">✕</span><span className="tl-label">已取消</span></li>
      </ol>
    );
  }
  const steps = [
    { label: '已下單', time: fmt(order.created_at) },
    { label: '店家確認', time: '' },
    { label: '準備中', time: '' },
    { label: '可取貨', time: '' },
    { label: '已取貨', time: fmt(order.completed_at) },
  ];
  // doneCount = 已完成步驟數；current = 目前進行中的步驟（-1 = 全部完成）
  const progress: Record<string, { done: number; current: number }> = {
    pending: { done: 1, current: 1 },
    preparing: { done: 2, current: 2 },
    ready: { done: 3, current: 3 },
    completed: { done: 5, current: -1 },
  };
  const { done, current } = progress[order.status] ?? { done: 1, current: 1 };
  return (
    <ol className={`order-timeline ${compact ? 'compact' : ''}`}
      aria-label={`訂單狀態：${steps[Math.min(current < 0 ? 4 : current, 4)].label}`}>
      {steps.map((st, i) => {
        const state = i < done ? 'done' : i === current ? 'current' : 'todo';
        return (
          <li key={st.label} className={state}>
            <span className="tl-dot">{state === 'done' ? '✓' : ''}</span>
            <span className="tl-label">{st.label}</span>
            {!compact && st.time && i < done && <span className="tl-time">{st.time}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** 站內確認視窗（取代 window.confirm，避免瀏覽器封鎖時按了沒反應） */
export function ConfirmModal({ title, message, confirmLabel, busy, onCancel, onConfirm }: {
  title: string; message: string; confirmLabel: string; busy?: boolean;
  onCancel: () => void; onConfirm: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);
  return (
    <div className="modal-back" onClick={() => { if (!busy) onCancel(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}
        onClick={(e) => e.stopPropagation()}>
        <button className="close-x" aria-label="關閉" disabled={busy} onClick={onCancel}>✕</button>
        <h2>{title}</h2>
        <p style={{ marginTop: 10, lineHeight: 1.6 }}>{message}</p>
        <div className="row" style={{ marginTop: 20, justifyContent: 'flex-end' }}>
          <button className="ghost" disabled={busy} onClick={onCancel}>取消</button>
          <button className="danger" disabled={busy} onClick={onConfirm}>
            {busy ? '處理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 消費者登入／註冊。註冊必填姓名、手機（09 格式）、Email、密碼。 */
export function CustomerAuthModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function demoLogin() {
    if (!supabase || busy) return;
    setError('');
    setBusy(true);
    try {
      const email = import.meta.env.VITE_DEMO_CUSTOMER_EMAIL || 'demo@lcafe.example';
      const password = import.meta.env.VITE_DEMO_CUSTOMER_PASSWORD || 'demo1234';
      const { error: e } = await supabase.auth.signInWithPassword({ email, password });
      if (e) throw e;
      onDone();
      onClose();
    } catch {
      setError('示範帳號登入失敗，請確認已依 README 建立 demo@lcafe.example 示範消費者帳號，並完成 profiles 設定後再試一次。');
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!supabase) return;
    setError('');
    if (mode === 'register') {
      if (!name.trim()) return setError('請填寫姓名');
      if (!validateTaiwanMobile(phone)) return setError('手機號碼格式不正確（需為 09 開頭共 10 碼）');
      if (password.length < 6) return setError('密碼至少 6 個字元');
    }
    setBusy(true);
    try {
      if (mode === 'register') {
        const { data, error: e1 } = await supabase.auth.signUp({ email, password });
        if (e1) throw e1;
        if (!data.user) throw new Error('註冊失敗，請稍後再試');
        const { error: e2 } = await supabase.from('profiles').insert({
          id: data.user.id, role: 'customer', name: name.trim(),
          phone: phone.replace(/[\s-]/g, ''), store_id: null,
        });
        if (e2) throw e2;
      } else {
        const { error: e } = await supabase.auth.signInWithPassword({ email, password });
        if (e) throw e;
      }
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '發生錯誤，請稍後再試');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="close-x" aria-label="關閉" onClick={onClose}>✕</button>
        <h2>{mode === 'login' ? '會員登入' : '註冊會員'}</h2>
        <p className="muted" style={{ marginTop: 6 }}>登入後即可下單，取餐時出示取貨碼就好。</p>
        <button type="button" className="demo-btn" disabled={busy} onClick={demoLogin}>
          {busy ? '登入中…' : <><BoltIcon />示範帳號一鍵登入</>}
        </button>
        <p className="muted" style={{ textAlign: 'center', marginTop: 8 }}>課堂示範用，不需註冊即可體驗下單。</p>
        {error && <p className="error">{error}</p>}
        {mode === 'register' && (
          <>
            <label>姓名（必填）</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="王小明" />
            <label>手機號碼（必填）</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0912345678" inputMode="tel" />
          </>
        )}
        <label>電子信箱</label>
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" type="email" />
        <label>密碼</label>
        <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" />
        <button style={{ width: '100%', marginTop: 16 }} disabled={busy} onClick={submit}>
          {busy ? '處理中…' : mode === 'login' ? '登入' : '註冊並登入'}
        </button>
        <button className="ghost" style={{ width: '100%', marginTop: 8 }}
          onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? '還沒有帳號？註冊' : '已有帳號？登入'}
        </button>
      </div>
    </div>
  );
}
