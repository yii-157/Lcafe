import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { PlatformStats } from '../lib/types';
import { oneDecimal, validateTaiwanMobile } from '../lib/logic';
import { CO2_PER_TREE_YEAR } from '../lib/types';
import { BoltIcon, CloudIcon, DocIcon, ScaleIcon } from './illustrations';

/** 本月惜食計劃永續成果卡：大數字 + 圖示為主，詳細報表點開彈窗看 */
export function SustainabilityCard({ stats }: { stats: PlatformStats | null }) {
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
            <div className="report-rows">
              <div className="report-row"><span>拯救餐點</span><strong>{stats.month_portions} 份</strong></div>
              <div className="report-row"><span>減少食物浪費</span><strong>{oneDecimal(stats.month_food_kg)} kg</strong></div>
              <div className="report-row"><span>減少碳排放</span><strong>{oneDecimal(stats.month_co2_kg)} kg CO₂e</strong></div>
              <div className="report-row"><span>約等同種樹</span><strong>{oneDecimal(trees)} 棵</strong></div>
            </div>
            <h3 className="report-sec">累計成果</h3>
            <div className="report-rows">
              <div className="report-row"><span>累計拯救餐點</span><strong>{stats.total_portions} 份</strong></div>
            </div>
            <h3 className="report-sec">換算係數（估算）</h3>
            <div className="report-rows">
              <div className="report-row"><span>麵包糕點</span><strong>0.18 kg／0.45 kg CO₂e</strong></div>
              <div className="report-row"><span>輕食三明治</span><strong>0.25 kg／0.65 kg CO₂e</strong></div>
              <div className="report-row"><span>甜點蛋糕</span><strong>0.15 kg／0.40 kg CO₂e</strong></div>
              <div className="report-row"><span>咖啡飲品</span><strong>0.35 kg／0.30 kg CO₂e</strong></div>
              <div className="report-row"><span>一棵樹一年吸收</span><strong>{CO2_PER_TREE_YEAR} kg CO₂</strong></div>
            </div>
            <p className="muted" style={{ marginTop: 12 }}>每份餐點 × 分類係數估算，報告引用請附來源。</p>
            <button style={{ width: '100%', marginTop: 16, minHeight: 50 }} onClick={() => setOpen(false)}>關閉</button>
          </div>
        </div>
      )}
    </section>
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
        <label>Email</label>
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
