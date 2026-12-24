import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { isTimeoutError, supabase, withTimeout } from '../lib/supabase';
import { CATEGORIES, DailyListing, Order, PlatformStats, Product, Store } from '../lib/types';
import {
  categoryBreakdown, dailyTrend, expiryInfo, oneDecimal, storeShortName,
  validateTaiwanMobile, weeklyTrendFromRows,
} from '../lib/logic';
import { CO2_PER_TREE_YEAR } from '../lib/types';
import { NearbyStatus, UserLocation, formatDistance, sortStoresByDistance } from '../lib/nearby';
import { BoltIcon, ClockIcon, CloudIcon, DocIcon, DoodleIcon, ScaleIcon } from './illustrations';

const CAT_COLORS = ['#c96f4a', '#5b7a4e', '#b7791f', '#4a2c1a', '#8a5aa8'];

/**
 * 彈窗開啟時鎖定背景捲動（iOS Safari 有效版）：
 * body 改 position:fixed 並以負 top 保留捲動位置，關閉後還原、不跳回頂部。
 * 模組層級計數支援彈窗疊彈窗（例如結帳上再開登入），全部關閉才解鎖。
 */
let scrollLockCount = 0;
let savedScrollY = 0;
let savedBodyStyle: Record<string, string> = {};
export function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    if (scrollLockCount === 0) {
      savedScrollY = window.scrollY;
      const s = document.body.style;
      savedBodyStyle = {
        position: s.position, top: s.top, left: s.left, right: s.right,
        width: s.width, overflow: s.overflow, overscrollBehavior: s.overscrollBehavior,
      };
      s.position = 'fixed';
      s.top = `-${savedScrollY}px`;
      s.left = '0';
      s.right = '0';
      s.width = '100%';
      s.overflow = 'hidden';
      s.overscrollBehavior = 'none';
    }
    scrollLockCount += 1;
    return () => {
      scrollLockCount -= 1;
      if (scrollLockCount > 0) return;
      const s = document.body.style;
      s.position = savedBodyStyle.position ?? '';
      s.top = savedBodyStyle.top ?? '';
      s.left = savedBodyStyle.left ?? '';
      s.right = savedBodyStyle.right ?? '';
      s.width = savedBodyStyle.width ?? '';
      s.overflow = savedBodyStyle.overflow ?? '';
      s.overscrollBehavior = savedBodyStyle.overscrollBehavior ?? '';
      window.scrollTo(0, savedScrollY);
    };
  }, [active]);
}

/**
 * 重試按鈕：點擊當下立刻顯示「重試中…」並停用，避免看起來沒反應。
 * retrying 可由資料層集中控制，讓首頁/地圖/訂單/後台狀態一致。
 */
export function RetryButton({ onRetry, retrying: controlledRetrying, className = 'ghost', style }: {
  onRetry: () => Promise<unknown> | unknown;
  retrying?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const [localRetrying, setLocalRetrying] = useState(false);
  const retrying = controlledRetrying ?? localRetrying;
  return (
    <button type="button" className={`${className} retry-button`} disabled={retrying} aria-busy={retrying} style={style}
      onClick={async () => {
        if (retrying) return;
        setLocalRetrying(true);
        try { await onRetry(); } finally { setLocalRetrying(false); }
      }}>
      {retrying && <span className="retry-spinner" aria-hidden="true" />}
      {retrying ? '重試中…' : '重試'}
    </button>
  );
}

/** 資料載入逾時/失敗提示：白話說明＋重試按鈕，不要無限載入 */
export function LoadErrorBanner({ message, onRetry, retrying }: {
  message: string;
  onRetry: () => Promise<unknown> | unknown;
  retrying?: boolean;
}) {
  return (
    <div className="alert-banner load-error-banner" role="alert" aria-live="polite">
      <span>{retrying ? '正在重新連線，請稍等…' : message}</span>
      <RetryButton onRetry={onRetry} retrying={retrying} style={{ marginLeft: 10 }} />
    </div>
  );
}

/** 重試/載入時的骨架列：讓使用者看得出畫面正在更新 */
export function LoadingSkeleton({ rows = 3, label = '載入中' }: { rows?: number; label?: string }) {
  return (
    <div className="loading-skeleton" role="status" aria-label={label} aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton-card">
          <div className="skeleton-thumb" />
          <div className="skeleton-line w70" />
          <div className="skeleton-line w45" />
        </div>
      ))}
    </div>
  );
}


/**
 * 附近門市定位：只在使用者點擊按鈕時才請求瀏覽器定位權限，
 * 不一進站就跳權限。拒絕/不支援時維持原本搜尋與縣市篩選。
 */
export function useNearbyLocation() {
  const [location, setLocation] = useState<UserLocation | null>(null);
  const [status, setStatus] = useState<NearbyStatus>('idle');
  const locate = useCallback((): Promise<NearbyStatus> => {
    if (!('geolocation' in navigator)) { setStatus('unavailable'); return Promise.resolve('unavailable'); }
    setStatus('locating');
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setLocation({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
          setStatus('ready');
          resolve('ready');
        },
        (err) => {
          const next: NearbyStatus = err.code === err.PERMISSION_DENIED ? 'denied' : 'error';
          setLocation(null);
          setStatus(next);
          resolve(next);
        },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
      );
    });
  }, []);
  const clear = useCallback(() => { setLocation(null); setStatus('idle'); }, []);
  return { location, status, locate, clear };
}

export function NearbyButton({ status, onLocate, compact = false }: {
  status: NearbyStatus; onLocate: () => void; compact?: boolean;
}) {
  const label = status === 'locating' ? '定位中…'
    : status === 'ready' ? '已依距離排序'
    : '附近門市';
  return (
    <button type="button" className={`nearby-btn ${status === 'ready' ? 'on' : ''} ${compact ? 'compact' : ''}`}
      onClick={onLocate} disabled={status === 'locating'} aria-label="用目前位置找附近門市">
      ● {label}
    </button>
  );
}

export function nearbyStatusMessage(status: NearbyStatus): string {
  if (status === 'denied') return '定位權限未開啟，先用縣市或關鍵字找門市；想看附近分店可在瀏覽器設定允許定位。';
  if (status === 'unavailable') return '這個瀏覽器不支援定位，先用縣市或關鍵字找門市。';
  if (status === 'error') return '定位失敗，先用縣市或關鍵字找門市，或再按一次附近門市。';
  if (status === 'ready') return '已依距離由近到遠排序；「約」表示以行政區中心估算的約略距離。';
  return '';
}

/** 由地址推導縣市（stores.city 未匯入的舊資料也可用） */
export function storeCity(store: Pick<Store, 'address' | 'city'>): string {
  if (store.city) return store.city;
  const m = (store.address || '').match(/(臺北市|台北市|新北市|桃園市|臺中市|台中市|臺南市|台南市|高雄市|基隆市|新竹市|嘉義市|新竹縣|苗栗縣|彰化縣|南投縣|雲林縣|嘉義縣|屏東縣|宜蘭縣|花蓮縣|臺東縣|台東縣|澎湖縣|金門縣|連江縣)/);
  return m ? m[1].replace('台北', '臺北').replace('台中', '臺中').replace('台南', '臺南').replace('台東', '臺東') : '其他';
}

const normalizeStoreText = (v: string) => v.toLowerCase().replace(/台/g, '臺').replace(/\s+/g, '');
export function filterStores(stores: Store[], city: string, query: string): Store[] {
  const tokens = query.trim().split(/\s+/).map(normalizeStoreText).filter(Boolean);
  return stores.filter((s) => {
    if (city !== 'all' && storeCity(s) !== city) return false;
    if (!tokens.length) return true;
    const hay = normalizeStoreText(`${s.name} ${storeShortName(s.name)} ${s.address} ${storeCity(s)}`);
    return tokens.every((t) => hay.includes(t));
  });
}

/**
 * 可搜尋門市選擇器：縣市篩選＋關鍵字搜尋，結果最多顯示 30 家，
 * 全台幾百家門市也不會一次渲染造成手機卡頓。
 */
export const StoreSearchSelect = memo(function StoreSearchSelect({ stores, value, onChange, allowAll = false, counts, label = '選擇門市', nearby }: {
  stores: Store[];
  value: string;
  onChange: (v: string) => void;
  allowAll?: boolean;
  counts?: Record<string, number>;
  label?: string;
  nearby?: { location: UserLocation | null; status: NearbyStatus; locate: () => void };
}) {
  const [open, setOpen] = useState(false);
  const [city, setCity] = useState('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(40);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [panelStyle, setPanelStyle] = useState<CSSProperties | undefined>(undefined);
  // 面板用 Portal 掛到 body：避免被 sticky 頁首的 backdrop-filter 變成 fixed 的定位祖先，
  // 造成手機面板向上蓋住頁首、頂部附近門市／縣市／搜尋被切掉。
  // 手機改底部面板（CSS 固定 left/right/bottom＋高度上限）；桌機量按鈕位置夾在畫面內。
  useBodyScrollLock(open);
  useLayoutEffect(() => {
    if (!open) { setPanelStyle(undefined); return; }
    const place = () => {
      const el = pickerRef.current;
      if (!el || window.innerWidth <= 767) { setPanelStyle(undefined); return; }
      const rect = el.getBoundingClientRect();
      const width = Math.min(420, window.innerWidth - 24);
      const left = Math.min(Math.max(rect.left, 12), window.innerWidth - width - 12);
      setPanelStyle({ position: 'fixed', top: rect.bottom + 8, left, right: 'auto', width });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);
  useEffect(() => {
    if (!open || window.innerWidth > 767) return;
    const vv = window.visualViewport;
    const panel = panelRef.current;
    if (!vv || !panel) return;
    // 鍵盤打開時 visualViewport 變矮：面板跟著縮，搜尋與結果不被鍵盤蓋住
    const fit = () => {
      panel.style.top = `${vv.offsetTop + 58}px`;
      panel.style.height = `${Math.max(280, vv.height - 58)}px`;
      panel.style.bottom = 'auto';
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); };
  }, [open ]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  // 選單沒打開時不要掃 496 家門市；縣市清單也只在門市資料變動時算一次。
  const cities = useMemo(() => open
    ? [...new Set(stores.map(storeCity))].sort((a, b) => a.localeCompare(b, 'zh-Hant')) : [], [open, stores]);
  const results = useMemo(() => {
    if (!open) return [];
    const filtered = filterStores(stores, city, query);
    return nearby?.location
      ? sortStoresByDistance(filtered, nearby.location)
      : filtered.map((store) => ({ store, km: null as number | null, approximate: false }));
  }, [open, stores, city, query, nearby?.location]);
  const selected = useMemo(() => stores.find((s) => s.id === value), [stores, value]);
  const pick = (v: string) => {
    setOpen(false); setQuery(''); setCity('all'); setLimit(40);
    // 先關面板解除背景鎖定，下一幀再通知外層，避免還原捲動蓋掉「捲到第一項商品」
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => onChange(v)));
  };
  const clearFilters = () => { setQuery(''); setCity('all'); setLimit(40); };
  return (
    <div className="store-picker" ref={pickerRef}>
      <button type="button" className="store-picker-btn" aria-label={label} aria-expanded={open}
        onClick={() => setOpen(!open)}>
        <span>{value === 'all' && allowAll ? '全部門市' : selected ? storeShortName(selected.name) : '選門市'}</span>
        {/* 全部門市不顯示總數；單一門市也只有數量大於 0 才顯示徽章，0 不佔版面 */}
        {counts && value !== 'all' && (counts[value] ?? 0) > 0 && <span className="chip-badge">{counts[value]}</span>}
        <span aria-hidden="true">▾</span>
      </button>
      {open && createPortal(
        <>
          <div className="store-picker-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="store-picker-panel" ref={panelRef} style={panelStyle} role="dialog" aria-modal="true" aria-label={label}>
            <div className="store-picker-sticky">
            <div className="store-picker-grab" aria-hidden="true" />
            <div className="store-picker-search-row">
              <div className="store-picker-search">
                <input type="search" placeholder="搜尋門市、縣市或地址" value={query} inputMode="search" enterKeyHint="search" autoComplete="off"
                  onFocus={() => window.setTimeout(() => panelRef.current?.scrollTo({ top: 0 }), 250)}
                  onChange={(e) => { setQuery(e.target.value); setLimit(40); panelRef.current?.scrollTo({ top: 0 }); }} aria-label="搜尋門市名稱、縣市或地址" />
                {query && <button type="button" className="store-picker-clear" aria-label="清除搜尋" onClick={() => { setQuery(''); setLimit(40); }}>✕</button>}
              </div>
              <button type="button" className="store-picker-close" aria-label="關閉選門市"
                onClick={() => setOpen(false)}>✕</button>
            </div>
            <div className="store-picker-head">
              <div><strong>{label}</strong><small>{selected ? `目前：${storeShortName(selected.name)}` : allowAll && value === 'all' ? '目前：全部門市' : '點一家門市查看商品'}</small></div>
            </div>
            <div className="store-picker-tools">
              {nearby ? (
                <NearbyButton status={nearby.status} onLocate={() => { setCity('all'); setQuery(''); setLimit(40); nearby.locate(); }} />
              ) : <span />}
              <select value={city} onChange={(e) => { setCity(e.target.value); setLimit(40); }} aria-label="縣市篩選">
                <option value="all">全部縣市</option>
                {cities.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            {nearby && nearby.status !== 'idle' && (
              <p className="muted nearby-msg store-picker-nearby-msg" role="status">
                {nearby.status === 'locating' ? '定位中，好了會依距離排序…' : nearbyStatusMessage(nearby.status)}
              </p>
            )}
            <div className="store-picker-count" aria-live="polite">
              <span>{results.length} 家門市{nearby?.location ? '・已依距離排序' : ''}</span>
              {(query || city !== 'all') && <button type="button" onClick={clearFilters}>清除篩選</button>}
            </div>
            </div>
            <div className="store-picker-list" role="listbox" aria-label={label}>
              {allowAll && (
                <button type="button" role="option" aria-selected={value === 'all'} className={value === 'all' ? 'on' : ''} onClick={() => pick('all')}>
                  <span className="store-picker-item-main"><strong>全部門市</strong><small>看所有門市的惜食</small></span>
                  {value === 'all' && <span className="store-picker-check" aria-label="目前選擇">✓ 目前</span>}
                </button>
              )}
              {results.slice(0, limit).map(({ store: s, km, approximate }) => (
                <button key={s.id} type="button" role="option" aria-selected={value === s.id} className={value === s.id ? 'on' : ''} onClick={() => pick(s.id)}>
                  <span className="store-picker-item-main">
                    <strong>{storeShortName(s.name)}{km !== null && <em className="store-distance">{formatDistance(km, approximate)}</em>}</strong>
                    <small>{storeCity(s)}・{s.address}</small>
                  </span>
                  {(counts?.[s.id] ?? 0) > 0 && <span className="chip-badge">{counts?.[s.id]}</span>}
                  {value === s.id && <span className="store-picker-check" aria-label="目前選擇">✓ 目前</span>}
                </button>
              ))}
              {results.length === 0 && (
                <div className="store-picker-empty">
                  <strong>找不到門市</strong><span>換個名稱或縣市試試</span>
                  <button type="button" onClick={clearFilters}>清除篩選</button>
                </div>
              )}
              {results.length > limit && (
                <button type="button" className="store-picker-more" onClick={() => setLimit((n) => n + 40)}>
                  顯示更多（還有 {results.length - limit} 家）
                </button>
              )}
            </div>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
});

/** 各分類份數橫條（少字多圖） */
export const CategoryBars = memo(function CategoryBars({ orders, title, rows: providedRows }: {
  orders: Order[]; title: string;
  rows?: ReturnType<typeof categoryBreakdown>;
}) {
  const rows = useMemo(
    () => providedRows ?? categoryBreakdown(orders, CATEGORIES), [providedRows, orders]);
  const max = useMemo(() => Math.max(1, ...rows.map((r) => r.qty)), [rows]);
  return (
    <div>
      <h3 className="report-sec">{title}</h3>
      {rows.map((r, i) => (
        <div key={r.name} className="cat-bar-row">
          <span className="cat-bar-name">{r.name}</span>
          <span className="cat-bar-track">
            <span className="cat-bar-fill" style={{ width: `${(r.qty / max) * 100}%`, background: CAT_COLORS[i % CAT_COLORS.length] }} />
          </span>
          <span className="cat-bar-num">{r.qty} 份・{r.pct}%</span>
        </div>
      ))}
    </div>
  );
});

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

/** 下架倒數膠囊：剩 X小時Y分下架，不到 1 小時變紅 */
export function ExpiryPill({ product, store }: { product: Product; store?: Store | null }) {
  const ex = expiryInfo(product, store);
  return (
    <span className={`expiry-pill ${ex.state}`} title="距離下架還剩多久">
      <ClockIcon size={13} />{ex.label}
    </span>
  );
}

/** 近7/30天剩食趨勢：逐日／每週彙總，上架 vs 賣出長條；標題與門市範圍由報表合併區塊傳入。 */
export const ListedSoldTrend = memo(function ListedSoldTrend({ daily, storeId, days: controlledDays, onDays, loading, rowsByDays: providedRows, title, scopeLabel }: {
  daily: DailyListing[]; storeId?: string;
  days?: 7 | 30; onDays?: (d: 7 | 30) => void; loading?: boolean;
  title?: string; scopeLabel?: string;
  rowsByDays?: Record<7 | 30, ReturnType<typeof dailyTrend>>;
}) {
  const [innerDays, setInnerDays] = useState<7 | 30>(7);
  const days = controlledDays ?? innerDays;
  const setDays = onDays ?? setInnerDays;
  // 近7日與近30日一次預先算好，切換只換已算好的數據，不重新查詢、不重算
  // 近30日用週彙總（5 組），避免 30 根長條在手機上太擠跑版
  const rowsByDays = useMemo(() => {
    if (providedRows) return providedRows;
    const rows30 = dailyTrend(daily, 30, storeId);
    return { 7: rows30.slice(-7), 30: weeklyTrendFromRows(rows30) };
  }, [daily, storeId, providedRows]);
  const rows = rowsByDays[days];
  const max = useMemo(
    () => Math.max(1, ...rows.flatMap((d) => [d.listed, d.sold])),
    [rows],
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  useEffect(() => { setSelectedKey(null); }, [days, storeId]);
  const selected = rows.find((d) => `${d.date}-${d.label}` === selectedKey) ?? null;
  return (
    <div>
      <div className="spread">
        <div className="trend-title-row"><h3 className="report-sec" style={{ margin: 0 }}>{title ?? '惜食銷售趨勢'}</h3>{scopeLabel && <span className="surplus-scope">{scopeLabel}</span>}</div>
        <span className="trend-toggle" role="group" aria-label="趨勢天數">
          {([7, 30] as const).map((d) => (
            <button key={d} className={`trend-btn ${days === d ? 'on' : ''}`}
              aria-pressed={days === d} onClick={() => setDays(d)}>近{d}日</button>
          ))}
        </span>
      </div>
      <div className="legend">
        <span><i style={{ background: '#ddc096' }} />上架</span>
        <span><i style={{ background: '#5b7a4e' }} />賣出</span>
        {days === 30 && <span>近30日（每週）</span>}
        <span className="trend-hint">點長條看詳細</span>
      </div>
      {loading ? <LoadingSkeleton rows={1} label="趨勢載入中" /> : (
      <>
      <div className="bars">
        {rows.map((d) => {
          const key = `${d.date}-${d.label}`;
          const rate = d.listed ? `${oneDecimal((d.sold / d.listed) * 100)}%` : '—';
          return (
          <button key={key} type="button" className={`bar-day ${selectedKey === key ? 'selected' : ''}`}
            aria-pressed={selectedKey === key}
            aria-label={`${d.label}，救回率 ${rate}，點看詳細`}
            onClick={() => setSelectedKey((current) => current === key ? null : key)}>
            <span className="bar-pair" aria-hidden="true">
              <span className="bar listed" style={{ height: `${(d.listed / max) * 100}%` }} />
              <span className="bar sold" style={{ height: `${(d.sold / max) * 100}%` }} />
            </span>
            <span className="muted bar-label">{d.label}</span>
            <span className="bar-rate"><span>救回率</span><strong>{rate}</strong></span>
          </button>
          );
        })}
      </div>
      {selected && (
        <div className="bar-detail" role="status" aria-label={`${selected.label}詳細`}>
          <strong>{selected.label}</strong>
          <span>上架 {selected.listed} 份</span>
          <span>賣出 {selected.sold} 份</span>
          <span>剩下 {Math.max(0, selected.listed - selected.sold)} 份</span>
          <span>救回率 {selected.listed ? `${oneDecimal((selected.sold / selected.listed) * 100)}%` : '—'}</span>
        </div>
      )}
      </>
      )}
    </div>
  );
});

/** 大數字磚 */
export const StatTiles = memo(function StatTiles({ tiles, cols }: {
  tiles: { label: string; value: string; sub?: string; tone?: string }[]; cols?: number;
}) {
  return (
    <div className={`stat-tiles ${cols === 5 ? 'five' : cols === 3 ? 'three' : ''}`}>
      {tiles.map((t) => (
        <div key={t.label} className={`stat-tile ${t.tone ?? ''}`}>
          <div className="stat-tile-label">{t.label}</div>
          <div className="stat-tile-value">{t.value}</div>
          {t.sub && <div className="stat-tile-sub">{t.sub}</div>}
        </div>
      ))}
    </div>
  );
});

/** 本月惜食成果摘要：只放總覽入口，詳細數字統一在數據報表看，不再開重複彈窗。 */
export const SustainabilityCard = memo(function SustainabilityCard({ stats, storeName, onViewReport }: {
  stats: PlatformStats;
  storeName: string;
  onViewReport: () => void;
}) {
  const trees = stats.month_co2_kg / CO2_PER_TREE_YEAR;
  return (
    <section className="card sustain-card">
      <div className="sustain-head">
        <h2>本月惜食成果・{storeName}</h2>
        <button type="button" className="report-btn" onClick={onViewReport}><DocIcon />查看報表</button>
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
      <div className="sdg-strip" aria-label="SDG 對應成果">
        <span><strong><img className="sdg-icon" src="/images/sdg-2.png" alt="SDG 2" /> SDG 2 零飢餓</strong>本月救回 {stats.month_portions} 份</span>
        <span><strong><img className="sdg-icon" src="/images/sdg-12.png" alt="SDG 12" /> SDG 12 負責任消費</strong>減少浪費 {oneDecimal(stats.month_food_kg)} kg</span>
        <span><strong><img className="sdg-icon" src="/images/sdg-13.png" alt="SDG 13" /> SDG 13 氣候行動</strong>減碳 {oneDecimal(stats.month_co2_kg)} kg・約 {oneDecimal(trees)} 棵樹</span>
      </div>
    </section>
  );
});


/** 訂單狀態時間軸：已下單 → 店家確認・可取貨 → 已取貨（剩食不用現做，無準備中）；取消顯示已取消 */
export function OrderTimeline({ order, compact }: { order: Order; compact?: boolean }) {
  const fmt = (iso: string | null) => iso
    ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    : '';
  if (order.status === 'cancelled') {
    const cancelledLabel = order.cancelled_by === 'merchant' ? '商家已取消'
      : order.cancelled_by === 'customer' ? '你已取消' : '已取消';
    return (
      <ol className={`order-timeline cancelled ${compact ? 'compact' : ''}`} aria-label={`訂單狀態：${cancelledLabel}`}>
        <li className="done"><span className="tl-dot">✓</span><span className="tl-label">已下單</span>
          {!compact && <span className="tl-time">{fmt(order.created_at)}</span>}</li>
        <li className="cancelled"><span className="tl-dot">✕</span><span className="tl-label">{cancelledLabel}</span>
          {!compact && order.cancelled_at && <span className="tl-time">{fmt(order.cancelled_at)}</span>}</li>
      </ol>
    );
  }
  const steps = [
    { label: '已下單', time: fmt(order.created_at) },
    { label: '店家確認・可取貨', time: '' },
    { label: '已取貨', time: fmt(order.completed_at) },
  ];
  // doneCount = 已完成步驟數；current = 目前進行中的步驟（-1 = 全部完成）
  // 舊版 preparing 訂單相容：與 ready 相同（已確認、可取貨）
  const progress: Record<string, { done: number; current: number }> = {
    pending: { done: 1, current: 1 },
    preparing: { done: 2, current: 1 },
    ready: { done: 2, current: 1 },
    completed: { done: 3, current: -1 },
  };
  const { done, current } = progress[order.status] ?? { done: 1, current: 1 };
  return (
    <ol className={`order-timeline ${compact ? 'compact' : ''}`}
      aria-label={`訂單狀態：${steps[Math.min(current < 0 ? 2 : current, 2)].label}`}>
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
export function ConfirmModal({ title, message, confirmLabel, busy, confirmDisabled, children, onCancel, onConfirm }: {
  title: string; message: string; confirmLabel: string; busy?: boolean;
  confirmDisabled?: boolean; children?: React.ReactNode;
  onCancel: () => void; onConfirm: () => void;
}) {
  useBodyScrollLock(true);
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
        {children}
        <div className="row" style={{ marginTop: 20, justifyContent: 'flex-end' }}>
          <button className="ghost" disabled={busy} onClick={onCancel}>取消</button>
          <button className="danger" disabled={busy || confirmDisabled} onClick={onConfirm}>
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
  useBodyScrollLock(true);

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
      const { error: e } = await withTimeout(supabase.auth.signInWithPassword({ email, password }));
      if (e) throw e;
      onDone();
      onClose();
    } catch (err) {
      setError(isTimeoutError(err) ? '連線逾時，請重新整理或稍後再試'
        : '示範帳號登入失敗，請確認已依 README 建立 demo@lcafe.example 示範消費者帳號，並完成 profiles 設定後再試一次。');
    } finally {
      setBusy(false); // 逾時也要解除按鈕停用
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
        const { data, error: e1 } = await withTimeout(supabase.auth.signUp({ email, password }));
        if (e1) throw e1;
        if (!data.user) throw new Error('註冊失敗，請稍後再試');
        const { error: e2 } = await withTimeout(supabase.from('profiles').insert({
          id: data.user.id, role: 'customer', name: name.trim(),
          phone: phone.replace(/[\s-]/g, ''), store_id: null,
        }));
        if (e2) throw e2;
      } else {
        const { error: e } = await withTimeout(supabase.auth.signInWithPassword({ email, password }));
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
        <p className="muted" style={{ marginTop: 6 }}>登入後即可下單，取餐時出示 QR Code 就好。</p>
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
