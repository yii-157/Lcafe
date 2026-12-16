import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { isTimeoutError, supabase, withTimeout } from '../lib/supabase';
import { useData, useMinuteTick } from '../lib/useData';
import { CATEGORIES, COEFFICIENTS, CO2_PER_TREE_YEAR, DEFAULT_COEF, DISPOSAL_OPTIONS, DailyListing, DisposalMethod, Order, OrderStatus, PlatformStats, Product, STATUS_LABEL, Store, disposalLabel, effectiveStatus, isActiveOrder, normalizeDisposalMethod, paymentLabel, paymentStatusLabel } from '../lib/types';
import {
  expiryFromChoice, expiryInfo, impactFromOrders, nt, oneDecimal,
  orderPickupInfo, orderTaipeiDate, pickupWindowEnd, pickupWindowStart,
  isEndedUnsold, productPickupRange, productUnavailableReason,
  ShelfLifeChoice, storeShortName, taipeiDateLabel, taipeiDateStr, taipeiTimeLabel, weeklyTrendFromRows,
} from '../lib/logic';
import { CategoryBars, ConfirmModal, ExpiryPill, LoadErrorBanner, ListedSoldTrend, LoadingSkeleton, OrderTimeline, StatTiles, StoreSearchSelect, SustainabilityCard, useBodyScrollLock } from './shared';
import { BagIcon, BoltIcon, ChartIcon, HomeIcon, PeopleIcon, ProductIllustration, ReceiptIcon } from './illustrations';

type Tab = 'overview' | 'orders' | 'products' | 'reports' | 'consumers';

interface QuickTemplate {
  name: string; category: string; description: string; original_price: number;
  ingredients: string; allergens: string; calories: number; shelfLife: ShelfLifeChoice;
}

/** 常用品項模板：點一下帶入名稱／分類／價格／成分，店員只要改份數就能上架。
 * 分類規則依食用型態、不依麵包基底：無夾餡烘焙（原味貝果、可頌）歸麵包糕點；
 * 夾餡即食（燻雞起司貝果、三明治）歸輕食三明治，保存期限也較短。 */
const QUICK_TEMPLATES: QuickTemplate[] = [
  { name: '原味可頌', category: '麵包糕點', description: '今日現烤，售完為止', original_price: 85,
    ingredients: '麵粉、奶油、雞蛋、牛奶、糖、酵母', allergens: '麩質、蛋、奶', calories: 320, shelfLife: 'closing' },
  { name: '原味貝果', category: '麵包糕點', description: '今日現烤，售完為止', original_price: 75,
    ingredients: '麵粉、水、酵母、糖、鹽', allergens: '麩質', calories: 280, shelfLife: 'closing' },
  { name: '火腿起司三明治', category: '輕食三明治', description: '今日現做，請於保存期限內取餐', original_price: 125,
    ingredients: '吐司、火腿、起司、生菜、番茄、美乃滋', allergens: '麩質、蛋、奶、大豆', calories: 420, shelfLife: 'windowEnd' },
  { name: '燻雞起司貝果', category: '輕食三明治', description: '今日現做，請於保存期限內取餐', original_price: 120,
    ingredients: '貝果、燻雞肉、起司、生菜、番茄、美乃滋', allergens: '麩質、蛋、奶、大豆', calories: 460, shelfLife: 'windowEnd' },
  { name: '法式千層蛋糕', category: '甜點蛋糕', description: '今日甜點，售完為止', original_price: 120,
    ingredients: '麵粉、雞蛋、奶油、牛奶、糖、香草', allergens: '麩質、蛋、奶', calories: 350, shelfLife: 'closing' },
  { name: '提拉米蘇', category: '甜點蛋糕', description: '今日甜點，售完為止', original_price: 140,
    ingredients: '馬斯卡彭起司、雞蛋、手指餅乾、咖啡、可可粉、糖', allergens: '麩質、蛋、奶', calories: 380, shelfLife: 'closing' },
  { name: '惜食盲包', category: '盲包', description: '隨機組合當日剩餘麵包、甜點或輕食', original_price: 165,
    ingredients: '隨機組合當日剩餘麵包、甜點或輕食，內容以取餐時為準',
    allergens: '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', calories: 550, shelfLife: 'closing' },
];

/** 常見過敏原複選：勾選後自動組成 allergens 文字存回資料庫，消費者端不用改欄位。 */
const ALLERGEN_OPTIONS: { value: string; aliases: string[] }[] = [
  { value: '麩質/小麥', aliases: ['麩質/小麥', '含麩質之穀物', '麩質', '小麥'] },
  { value: '牛奶', aliases: ['牛奶', '乳製品', '奶'] },
  { value: '蛋', aliases: ['雞蛋', '蛋'] },
  { value: '大豆', aliases: ['大豆', '黃豆'] },
  { value: '花生', aliases: ['花生'] },
  { value: '堅果', aliases: ['堅果', '核桃', '杏仁', '腰果', '榛果'] },
  { value: '芝麻', aliases: ['芝麻'] },
  { value: '魚', aliases: ['魚類', '魚'] },
  { value: '甲殼類', aliases: ['甲殼類', '蝦', '蟹'] },
  { value: '芒果', aliases: ['芒果'] },
  { value: '亞硫酸鹽', aliases: ['亞硫酸鹽', '二氧化硫'] },
];
const NO_ALLERGEN = '無常見過敏原';

function composeAllergens(selected: string[], other: string): string {
  const parts = selected.includes(NO_ALLERGEN)
    ? [NO_ALLERGEN]
    : ALLERGEN_OPTIONS.map((o) => o.value).filter((v) => selected.includes(v));
  const extra = other.trim().replace(/^[、,，;；\s]+|[、,，;；\s]+$/g, '');
  if (extra && !parts.includes(extra)) parts.push(extra);
  return parts.join('、');
}

/** 解析舊商品已存的 allergens 文字，回推勾選狀態；無法歸類的文字保留在「其他」。 */
function parseAllergens(text: string): { selected: string[]; other: string } {
  const raw = (text ?? '').trim();
  if (!raw) return { selected: [], other: '' };
  if (raw === NO_ALLERGEN) return { selected: [NO_ALLERGEN], other: '' };
  const selected: string[] = [];
  const leftovers: string[] = [];
  for (const token0 of raw.split(/[、,，;；\n]+/)) {
    let token = token0.trim();
    if (!token) continue;
    if (token === NO_ALLERGEN) continue;
    let matched = false;
    for (const option of ALLERGEN_OPTIONS) {
      const alias = [...option.aliases].sort((a, b) => b.length - a.length)
        .find((a) => token.includes(a));
      if (!alias) continue;
      matched = true;
      if (!selected.includes(option.value)) selected.push(option.value);
      token = token.replace(alias, '').replace(/可能含|含有|含/g, '')
        .replace(/[（）()「」『』\s]/g, '').trim();
      // 同一段可能還有第二種過敏原（例如「蛋奶」），繼續檢查其餘選項
      if (!token) break;
    }
    if (token && token !== NO_ALLERGEN) leftovers.push(token);
    else if (!matched && token0.trim() !== NO_ALLERGEN) leftovers.push(token0.trim());
  }
  const caution = raw.includes('可能含') || raw.includes('請先詢問') || raw.includes('請洽店員');
  const otherParts = [...new Set(leftovers)].filter((x) => x && x !== '過敏者請先詢問店員');
  if (caution && selected.length > 0) otherParts.unshift('可能含，請先詢問店員');
  return { selected, other: otherParts.join('、') };
}

const LISTING_PREFS_KEY = 'lcafe-merchant-listing-prefs-v1';
interface ListingPrefs { store_id?: string; category?: string; shelfLife?: ShelfLifeChoice; stock?: number }
function loadListingPrefs(): ListingPrefs {
  try {
    const raw = localStorage.getItem(LISTING_PREFS_KEY);
    return raw ? JSON.parse(raw) as ListingPrefs : {};
  } catch { return {}; }
}

/** 目前門市（後台最大類）：頂部選一次，總覽／訂單／商品／上架／掃 QR／警示固定這間；數據報表與消費者惜食預設也看這間，可切換全部分店一起看。記住上次選擇。 */
const CURRENT_STORE_KEY = 'lcafe-merchant-current-store-v1';
function loadCurrentStoreId(): string {
  try { return localStorage.getItem(CURRENT_STORE_KEY) ?? ''; } catch { return ''; }
}

/** 惜食價自動試算：約 6 折、取整到 5 元，店員仍可手動改。 */
function rescueFromOriginal(original: number, ratio = 0.6): number {
  if (!Number.isFinite(original) || original <= 0) return 0;
  return Math.max(0, Math.round((original * ratio) / 5) * 5);
}

/** 短保存品項（三明治等夾餡即食）：保存期限不得超過該店剩食時段結束（打烊前 1 小時）。 */
function isShortShelfCategory(category: string): boolean {
  return category === '輕食三明治';
}
function closingLabel(closingTime = '22:00'): string {
  return closingTime.slice(0, 5);
}
function storeWindowLabel(closingTime = '22:00'): string {
  const today = taipeiDateStr();
  return `${taipeiTimeLabel(pickupWindowStart(today, closingTime))}–${taipeiTimeLabel(pickupWindowEnd(today, closingTime))}`;
}
/** 某保存選項在某店是否可用：今日、未過期、至少留一個可選取餐時段；短保存品項不超過時段結束。 */
function shelfChoiceAllowed(choice: ShelfLifeChoice, category: string, closingTime = '22:00'): boolean {
  const expiresAt = new Date(expiryFromChoice(choice, closingTime));
  if (expiresAt.getTime() <= Date.now()) return false;
  if (taipeiDateStr(expiresAt) !== taipeiDateStr()) return false;
  if (isShortShelfCategory(category)
    && expiresAt.getTime() > pickupWindowEnd(taipeiDateStr(), closingTime).getTime()) return false;
  const range = productPickupRange(
    { expires_at: expiresAt.toISOString() } as Product, { closing_time: closingTime } as Store);
  return range.available;
}
function shelfChoiceLabel(choice: ShelfLifeChoice, closingTime = '22:00'): string {
  const expiry = taipeiTimeLabel(new Date(expiryFromChoice(choice, closingTime)));
  if (choice === 'windowEnd') return `時段結束 ${expiry} 前`;
  if (choice === 'closing') return `打烊 ${closingLabel(closingTime)} 前`;
  if (choice === '2h') return `2 小時內（${expiry}）`;
  if (choice === '4h') return `4 小時內（${expiry}）`;
  return `今日 ${expiry} 前`;
}
/**
 * 依門市打烊時間＋分類給保存期限預設值；惜食只賣當天，不順延明日。
 * 三明治等短保存品項預設到該店剩食時段結束（打烊前 1 小時），
 * 不再固定 18:00——17:30 打烊的店會自動變 16:30，21:00 打烊變 20:00。
 * 記住的上次選項若不合這家店（超過時段結束／已過／留不到取餐時段）就不用，改回分類預設。
 */
function defaultShelfLife(category: string, closingTime = '22:00', preferred?: ShelfLifeChoice): ShelfLifeChoice {
  const short = isShortShelfCategory(category);
  const fallback: ShelfLifeChoice = short ? 'windowEnd' : 'closing';
  const normalized = preferred === 'tomorrow' ? fallback : preferred;
  const candidates = [...new Set<ShelfLifeChoice>([
    ...(normalized ? [normalized] : []), fallback,
    ...(short ? [] : ['windowEnd' as ShelfLifeChoice]),
  ])];
  for (const choice of candidates) {
    if (shelfChoiceAllowed(choice, category, closingTime)) return choice;
  }
  // 時段已結束等情況：回分類預設，讓預覽正確顯示已結束，不偷偷跳到別的時間
  return fallback;
}
const TABS: { id: Tab; label: string; short: string; icon: () => JSX.Element }[] = [
  { id: 'overview', label: '總覽', short: '總覽', icon: () => <HomeIcon /> },
  { id: 'orders', label: '訂單管理', short: '訂單', icon: () => <ReceiptIcon /> },
  { id: 'products', label: '商品管理', short: '商品', icon: () => <BagIcon /> },
  { id: 'reports', label: '數據報表', short: '報表', icon: () => <ChartIcon /> },
  { id: 'consumers', label: '消費者惜食', short: '惜食', icon: () => <PeopleIcon /> },
];

/** 報廢原因選項：報表明細可依原因篩選。 */
const DISPOSAL_REASONS = ['時段結束未售完', '已過保存期限', '品質不佳', '其他'] as const;

/** 批次/單筆記錄報廢共用：三種處理都計報廢成本，逐筆檢查真的寫入。 */
async function scrapProducts(items: Product[], method: DisposalMethod = 'discard', reason = '時段結束未售完') {
  const result = { ok: 0, fail: 0, fallback: 0, portions: 0, cost: 0, firstError: '' };
  if (!supabase) { result.fail = items.length; result.firstError = '尚未連線資料庫'; return result; }
  for (const item of items) {
    if (item.stock <= 0) continue;
    const cost = item.original_price * item.stock;
    const patch: Record<string, unknown> = {
      stock: 0, is_on_shelf: false,
      disposal_status: method, disposal_qty: item.stock,
      disposed_at: new Date().toISOString(),
      disposal_reason: reason, disposal_cost: cost,
    };
    let { data, error } = await supabase.from('products').update(patch).eq('id', item.id).select('id');
    // 舊資料庫未跑最新 SQL：逐一剝除新欄位；處理方式限制未更新時先以舊 scrap 記錄並提醒跑 SQL。
    let degraded = false;
    while (error && /disposal_reason|disposal_cost/.test(error.message)) {
      degraded = true;
      if (error.message.includes('disposal_reason')) delete patch.disposal_reason;
      if (error.message.includes('disposal_cost')) delete patch.disposal_cost;
      ({ data, error } = await supabase.from('products').update(patch).eq('id', item.id).select('id'));
    }
    if (error && /disposal_status|check constraint/i.test(error.message)) {
      degraded = true;
      patch.disposal_status = 'scrap';
      ({ data, error } = await supabase.from('products').update(patch).eq('id', item.id).select('id'));
    }
    if (error && /disposal_|disposed_at/.test(error.message)) {
      const fb = await supabase.from('products')
        .update({ stock: 0, is_on_shelf: false }).eq('id', item.id).select('id');
      if (fb.error || !fb.data || fb.data.length === 0) {
        result.fail += 1;
        if (!result.firstError) result.firstError = fb.error?.message ?? '沒有更新到商品，可能是帳號沒有這家門市的管理權限。';
      } else { result.fallback += 1; result.portions += item.stock; result.cost += cost; }
    } else if (error || !data || data.length === 0) {
      result.fail += 1;
      if (!result.firstError) result.firstError = error?.message ?? '沒有更新到商品，可能是帳號沒有這家門市的管理權限。';
    } else {
      if (degraded) result.fallback += 1; else result.ok += 1;
      result.portions += item.stock; result.cost += cost;
    }
  }
  return result;
}
function scrapResultNotice(result: Awaited<ReturnType<typeof scrapProducts>>, total: number, method: DisposalMethod = 'discard') {
  if (result.fail > 0 && result.ok + result.fallback === 0) return `報廢失敗：${result.firstError}`;
  const parts = [`已記錄報廢（${disposalLabel(method)}）${result.ok + result.fallback}/${total} 項・共 ${result.portions} 份・報廢成本 ${nt(result.cost)}`];
  if (result.fallback > 0) parts.push(`${result.fallback} 項處理方式/原因/成本未完整記錄，請先在 Supabase 跑 upgrade-all.sql`);
  if (result.fail > 0) parts.push(`${result.fail} 項失敗：${result.firstError}`);
  return parts.join('；');
}
/** 報廢處理選擇：丟掉／員工／社福＋原因，三種都算報廢成本。 */
function DisposalPicker({ method, setMethod, reason, setReason, portions, cost }: {
  method: DisposalMethod; setMethod: (m: DisposalMethod) => void;
  reason: string; setReason: (r: string) => void; portions: number; cost: number;
}) {
  return (
    <div className="disposal-picker">
      <div className="quick-label">處理方式（都計報廢成本）</div>
      <div className="disposal-method-grid" role="group" aria-label="報廢處理方式">
        {DISPOSAL_OPTIONS.map((o) => (
          <button key={o.value} type="button" aria-pressed={method === o.value}
            className={`disposal-method ${method === o.value ? 'on' : ''}`}
            onClick={() => setMethod(o.value)}>
            <span aria-hidden="true">{o.icon}</span><strong>{o.label}</strong><small>{o.hint}</small>
          </button>
        ))}
      </div>
      <label>報廢原因
        <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="報廢原因">
          {DISPOSAL_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </label>
      <p className="disposal-cost-line">共 {portions} 份・單位：份・報廢成本 <strong>{nt(cost)}</strong></p>
    </div>
  );
}
/** 可批次報廢：已過保存時限或剩食時段結束、且還有份數。 */
function isScrapEligible(item: Product, store?: Store) {
  return isEndedUnsold(item, store);
}
const taipeiLocalInput = (iso?: string | null) => iso
  ? new Date(new Date(iso).getTime() + 8 * 3600000).toISOString().slice(0, 16) : '';

export default function MerchantApp() {
  const data = useData();
  const [tab, setTab] = useState<Tab>('overview');
  // 報表/消費者頁不需要取餐倒數；停用每 30 秒 tick，避免整頁報表被迫重畫。
  useMinuteTick(tab !== 'reports' && tab !== 'consumers');
  const { profile, stores, products, orders, daily } = data;
  const [currentStoreId, setCurrentStoreIdState] = useState<string>(
    () => loadCurrentStoreId() || loadListingPrefs().store_id || '');
  const currentStoreChosenRef = useRef(Boolean(loadCurrentStoreId()));
  const setCurrentStoreId = (id: string) => {
    currentStoreChosenRef.current = true;
    setCurrentStoreIdState(id);
    try { localStorage.setItem(CURRENT_STORE_KEY, id); } catch { /* 裝置不允許儲存時忽略 */ }
  };
  const [notice, setNoticeState] = useState('');
  const [noticeSeq, setNoticeSeq] = useState(0);
  const noticeTimer = useRef<number | undefined>(undefined);
  const setNotice = (msg: string) => {
    window.clearTimeout(noticeTimer.current);
    setNoticeState(msg);
    setNoticeSeq((s) => s + 1);
    if (msg) {
      const isError = /失敗|無法|錯誤|請先/.test(msg);
      noticeTimer.current = window.setTimeout(() => setNoticeState(''), isError ? 6500 : 3200);
    }
  };
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);

  const storeById = useMemo(() => Object.fromEntries(stores.map((s) => [s.id, s])), [stores]);
  // 目前門市預設：記住的上次選擇 → 帳號綁定門市 → 已有商品的門市 → 第一家；選定後不因資料重載跳掉
  useEffect(() => {
    if (stores.length === 0) return;
    if (currentStoreId && storeById[currentStoreId]) {
      // 帳號有綁定門市且店員從未手動選過：預設就是自己那間
      if (!currentStoreChosenRef.current && profile?.store_id && storeById[profile.store_id]
        && currentStoreId !== profile.store_id) {
        setCurrentStoreIdState(profile.store_id);
      }
      return;
    }
    const fallback = (profile?.store_id && storeById[profile.store_id] ? profile.store_id : undefined)
      ?? products.find((x) => storeById[x.store_id])?.store_id
      ?? stores[0].id;
    setCurrentStoreIdState(fallback);
  }, [stores, storeById, currentStoreId, profile?.store_id, products]);
  const currentStore = storeById[currentStoreId];
  const currentStoreName = storeShortName(currentStore?.name) || '目前門市';
  const today = taipeiDateStr();
  // 總覽跟目前門市走（店員日常營運）；數據報表與消費者惜食預設跟目前門市、可切全部分店一起看
  const todayOrders = useMemo(() => orders.filter(
    (o) => o.store_id === currentStoreId && orderTaipeiDate(o) === today && o.status !== 'cancelled'),
  [orders, today, currentStoreId]);
  const processing = useMemo(() => orders.filter(
    (o) => o.store_id === currentStoreId && isActiveOrder(o.status)), [orders, currentStoreId]);
  const boardProcessing = processing;
  // 販售中但消費者買不到（賣完/過期/保存期限太早/剩食時段已結束）：只看目前門市，提醒店家處理去向
  // 時段結束自動下架：即使 is_on_shelf 尚未由後台寫回，也列入待處理且不算販售中；隔天不自動上架。
  const unavailable = useMemo(() => products.filter((x) => x.store_id === currentStoreId &&
    ((x.is_on_shelf && productUnavailableReason(x, storeById[x.store_id]) !== null)
      || isEndedUnsold(x, storeById[x.store_id]))), [products, storeById, currentStoreId]);
  const currentOnShelfCount = useMemo(() => products.filter(
    (x) => x.store_id === currentStoreId && x.is_on_shelf
      && productUnavailableReason(x, storeById[x.store_id]) === null).length,
  [products, storeById, currentStoreId]);
  // 總覽本月惜食成果只算目前門市，與上方目前門市一致；全體比較只在數據報表切換。
  const currentMonthStats = useMemo<PlatformStats>(() => {
    const ym = today.slice(0, 7);
    const result: PlatformStats = {
      month_portions: 0, month_food_kg: 0, month_co2_kg: 0, total_portions: 0,
    };
    for (const order of orders) {
      if (order.store_id !== currentStoreId || order.status === 'cancelled') continue;
      const isMonth = orderTaipeiDate(order).startsWith(ym);
      for (const item of order.order_items ?? []) {
        result.total_portions += item.qty;
        if (!isMonth) continue;
        const coef = COEFFICIENTS[item.category_snapshot] ?? DEFAULT_COEF;
        result.month_portions += item.qty;
        result.month_food_kg += coef.foodKg * item.qty;
        result.month_co2_kg += coef.co2Kg * item.qty;
      }
    }
    return result;
  }, [orders, currentStoreId, today]);

  // 後台開啟時把已結束未售完商品實際寫回下架，避免隔天被誤當今日商品。
  const autoOffRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!supabase || !profile || profile.role !== 'merchant') return;
    const ended = products.filter((x) => x.is_on_shelf && isEndedUnsold(x, storeById[x.store_id])
      && !autoOffRef.current.has(x.id));
    if (ended.length === 0) return;
    ended.forEach((x) => autoOffRef.current.add(x.id));
    void (async () => {
      for (const item of ended) {
        await supabase.from('products').update({ is_on_shelf: false }).eq('id', item.id);
      }
      await data.refresh();
    })();
  }, [products, storeById, profile]);

  if (!profile || profile.role !== 'merchant') {
    return <MerchantLogin onDone={() => data.refresh()} loadError={data.loadError} retrying={data.retrying} onRetry={() => data.refresh({ manual: true })} />;
  }

  async function advance(o: Order, status: OrderStatus) {
    if (!supabase) return;
    const { error } = await supabase.rpc('update_order_status', { p_order_id: o.id, p_status: status });
    setNotice(error ? `操作失敗：${error.message}` : `訂單 ${o.order_no} 已更新為「${STATUS_LABEL[status]}」`);
    await data.refresh();
  }
  async function cancel(o: Order, reason: string) {
    if (!supabase) return false;
    const cleanReason = reason.trim();
    if (!cleanReason) { setNotice('店家取消必須填寫取消原因'); return false; }
    let { error } = await supabase.rpc('cancel_order', { p_order_id: o.id, p_reason: cleanReason });
    if (error && /p_reason|function.*cancel_order|schema cache/i.test(error.message)) {
      setNotice('取消失敗：請先在 Supabase 跑最新 upgrade-all.sql，店家取消原因才能通知消費者');
      return false;
    }
    setNotice(error ? `取消失敗：${error.message}`
      : `訂單 ${o.order_no} 已取消，消費者會收到原因與退款通知`);
    await data.refresh();
    return !error;
  }

  const orderCard = (o: Order) => {
    const store = storeById[o.store_id];
    const pk = orderPickupInfo(o, store, products);
    return (
      <div key={o.id} className={`order-card ${pk?.urgent && o.status !== 'completed' ? 'urgent' : ''}`}>
        <div className="spread"><strong>{o.customer_name}</strong>
          <span className={`badge ${o.status === 'pending' ? 'warn' : o.status === 'cancelled' ? 'gray' : o.status === 'completed' ? 'done' : ''}`}>{STATUS_LABEL[effectiveStatus(o.status)]}</span></div>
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
        {o.status === 'cancelled' && o.cancellation_reason && (
          <p className="muted" style={{ marginTop: 6 }}>取消原因：{o.cancellation_reason}</p>)}
        <OrderTimeline order={o} compact />
        <p className={`pickup ${pk.urgent && o.status !== 'completed' && o.status !== 'cancelled' ? 'urgent' : pk.state === 'during' ? 'now' : ''}`} style={{ marginTop: 8 }}>
          {pk.shortLabel}・{pk.countdownLabel}
        </p>
        <div className="row order-actions" style={{ marginTop: 12 }}>
          {o.status === 'pending' && <button className="brown" onClick={() => advance(o, 'ready')}>確認訂單・可取貨</button>}
          {o.status === 'pending' && (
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
        {(tab === 'overview' || tab === 'orders' || tab === 'products' || tab === 'reports' || tab === 'consumers') && (
          <section className="current-store-bar" aria-label="目前門市">
            <div className="current-store-main">
              <span className="current-store-label">目前門市</span>
              <StoreSearchSelect stores={stores} value={currentStoreId} label="選擇目前門市"
                onChange={setCurrentStoreId} />
            </div>
          </section>
        )}
        {data.newOrderAlert > 0 && (
          <div className="alert-banner">新訂單 {data.newOrderAlert} 筆
            <button className="ghost" style={{ marginLeft: 10 }} onClick={() => { setTab('orders'); data.clearNewOrderAlert(); }}>查看</button>
          </div>
        )}
        {data.loadError && <LoadErrorBanner message={data.loadError} retrying={data.retrying} onRetry={() => data.refresh({ manual: true })} />}
        {data.retrying && <LoadingSkeleton rows={2} label="重試載入後台資料中" />}

        {tab === 'overview' && (
          <>
            <h2 className="admin-title">總覽・{currentStoreName}</h2>
            <UnavailableBanner items={unavailable} storeById={storeById}
              refresh={data.refresh} setNotice={setNotice} />
            <PickupQrPanel orders={orders} stores={stores} products={products} refresh={data.refresh} currentStoreId={currentStoreId} />
            <div className="kpis" style={{ marginTop: 16 }}>
              <div className="card kpi"><div className="kpi-label">今日賣出總額</div><div className="num">{nt(todayOrders.reduce((s, o) => s + o.total, 0))}</div></div>
              <div className="card kpi"><div className="kpi-label">今日訂單</div><div className="num">{todayOrders.length} 筆</div></div>
              <div className="card kpi"><div className="kpi-label">處理中訂單</div><div className="num">{processing.length} 筆</div></div>
              <div className="card kpi"><div className="kpi-label">販售中商品</div><div className="num">{currentOnShelfCount} 項</div></div>
            </div>
            <SustainabilityCard stats={currentMonthStats} storeName={currentStoreName} onViewReport={() => setTab('reports')} />


            <section className="card" style={{ marginTop: 16 }}>
            <h3 style={{ fontSize: 18 }}>處理中・{currentStoreName}</h3>
            <div className="board">
              {(['pending', 'ready'] as OrderStatus[]).map((st) => (
                <section key={st} className="board-col">
                  <h3><span className={`badge ${st === 'pending' ? 'warn' : ''}`}>{STATUS_LABEL[st]}</span>
                    <span className="muted">{boardProcessing.filter((o) => effectiveStatus(o.status) === st).length} 筆</span></h3>
                  {boardProcessing.filter((o) => effectiveStatus(o.status) === st).length === 0
                    ? <p className="muted">目前沒有</p>
                    : boardProcessing.filter((o) => effectiveStatus(o.status) === st).map(orderCard)}
                </section>
              ))}
            </div>
            </section>

          </>
        )}

        {tab === 'orders' && (
          <OrdersTab orders={orders} stores={stores} products={products} storeById={storeById} renderCard={orderCard}
            refresh={data.refresh} currentStoreId={currentStoreId} currentStoreName={currentStoreName} />
        )}
        {tab === 'products' && (
          <ProductsTab products={products} stores={stores} storeById={storeById}
            refresh={data.refresh} setNotice={setNotice}
            currentStoreId={currentStoreId} currentStoreName={currentStoreName} />
        )}
        {tab === 'reports' && (
          <ReportsTab orders={orders} products={products} daily={daily} stores={stores} loading={data.loading}
            currentStoreId={currentStoreId} currentStoreName={currentStoreName} />
        )}
        {tab === 'consumers' && (
          <ConsumersTab orders={orders} products={products} stores={stores}
            currentStoreId={currentStoreId} currentStoreName={currentStoreName} />
        )}
        </main>
      </div>
      {notice && (
        <div key={noticeSeq} className={`admin-toast ${/失敗|無法|錯誤/.test(notice) ? 'error' : ''}`}
          role="status" aria-live="polite">
          <span className="admin-toast-icon" aria-hidden="true">{/失敗|無法|錯誤/.test(notice) ? '!' : '✓'}</span>
          <span className="admin-toast-text">{notice}</span>
          <button type="button" className="admin-toast-close" aria-label="關閉提示"
            onClick={() => setNotice('')}>×</button>
        </div>
      )}
      {cancelTarget && (
        <ConfirmModal
          title="取消這筆訂單？"
          message={`訂單 ${cancelTarget.order_no}（${cancelTarget.customer_name}）。請填取消原因，消費者會收到原因通知；已完成線上付款會自動退款，費用退回原付款管道（示範付款未真扣款）。`}
          confirmLabel="確定取消並通知消費者"
          busy={cancelBusy}
          confirmDisabled={!cancelReason.trim()}
          onCancel={() => { setCancelTarget(null); setCancelReason(''); }}
          onConfirm={async () => {
            setCancelBusy(true);
            const ok = await cancel(cancelTarget, cancelReason);
            setCancelBusy(false);
            if (ok) { setCancelTarget(null); setCancelReason(''); }
          }}
        >
          <label className="cancel-reason-field">取消原因（必填）
            <textarea value={cancelReason} maxLength={120} rows={3}
              placeholder="例如：今日品項已售完，無法供餐"
              onChange={(e) => setCancelReason(e.target.value)} />
          </label>
          <div className="cancel-reason-chips" aria-label="常用取消原因">
            {['品項已售完', '保存狀況不佳', '門市臨時休息'].map((r) => (
              <button key={r} type="button" className={cancelReason === r ? 'chip on' : 'chip'}
                onClick={() => setCancelReason(r)}>{r}</button>
            ))}
          </div>
        </ConfirmModal>
      )}
    </div>
  );
}


/** 選擇分店：全台門市多，改縣市＋關鍵字搜尋（結果上限 30 家），徽章數字由各頁傳入 */

/** 消費者買不到警示：點「統一處理」開同一個處理視窗，勾選批次報廢、單項編輯都在視窗內完成，不跳頁。 */
function UnavailableBanner({ items, storeById, refresh, setNotice }: {
  items: Product[];
  storeById: Record<string, Store>;
  refresh: () => Promise<unknown>;
  setNotice: (s: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'list' | 'edit' | 'confirm'>('list');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState('');
  const [disposalMethod, setDisposalMethod] = useState<DisposalMethod>('discard');
  const [disposalReason, setDisposalReason] = useState<string>('時段結束未售完');
  const [editForm, setEditForm] = useState({
    id: '', name: '', store_id: '', category: '', original_price: 0,
    rescue_price: 0, stock: 0, is_on_shelf: true, expiresLocal: '',
  });
  useBodyScrollLock(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy]);
  const eligible = items.filter((item) => isScrapEligible(item, storeById[item.store_id]));
  const eligibleIds = eligible.map((item) => item.id).join(',');
  // 商品處理完或清單變動時，清掉已不存在的勾選
  useEffect(() => {
    setSelectedIds((prev) => prev.filter((id) => eligibleIds.split(',').includes(id)));
  }, [eligibleIds]);
  if (items.length === 0 && !open) return null;
  const reasonCounts = new Map<string, number>();
  for (const item of items) {
    const reason = productUnavailableReason(item, storeById[item.store_id]) ?? '消費者看不到';
    reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
  }
  const selectedItems = eligible.filter((item) => selectedIds.includes(item.id));
  const selectedPortions = selectedItems.reduce((sum, item) => sum + item.stock, 0);
  const allSelected = eligible.length > 0 && selectedItems.length === eligible.length;
  const toggleSelected = (id: string, checked: boolean) =>
    setSelectedIds((prev) => checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id));
  const openEdit = (item: Product) => {
    setModalError('');
    setEditForm({
      id: item.id, name: item.name, store_id: item.store_id,
      category: (CATEGORIES as readonly string[]).includes(item.category) ? item.category : CATEGORIES[0],
      original_price: item.original_price, rescue_price: item.rescue_price,
      stock: item.stock, is_on_shelf: item.is_on_shelf,
      expiresLocal: taipeiLocalInput(item.expires_at),
    });
    setView('edit');
  };
  const saveEdit = async () => {
    if (!supabase || busy) return;
    if (!editForm.name.trim()) { setModalError('請填寫商品名稱。'); return; }
    if (![editForm.original_price, editForm.rescue_price, editForm.stock]
      .every((n) => Number.isFinite(n) && n >= 0) || !Number.isInteger(editForm.stock)) {
      setModalError('價格與份數請填 0 以上的數字，份數需為整數。'); return;
    }
    if (editForm.is_on_shelf) {
      const expiry = editForm.expiresLocal ? new Date(`${editForm.expiresLocal}:00+08:00`) : null;
      if (!expiry || taipeiDateStr(expiry) !== taipeiDateStr() || expiry.getTime() <= Date.now()) {
        setModalError('重新上架前請把保存期限改成今日尚未過期的時間，並確認金額與份數。'); return;
      }
      if (editForm.stock <= 0 || editForm.original_price <= 0 || editForm.rescue_price <= 0) {
        setModalError('重新上架前請確認金額與份數大於 0。'); return;
      }
    }
    const patch: Record<string, unknown> = {
      name: editForm.name.trim(), store_id: editForm.store_id, category: editForm.category,
      original_price: editForm.original_price, rescue_price: editForm.rescue_price,
      stock: editForm.stock, is_on_shelf: editForm.is_on_shelf,
    };
    if (editForm.expiresLocal) {
      patch.expires_at = new Date(`${editForm.expiresLocal}:00+08:00`).toISOString();
    }
    if (editForm.is_on_shelf) {
      patch.disposal_status = null; patch.disposal_qty = null; patch.disposed_at = null;
      patch.disposal_reason = null; patch.disposal_cost = null;
    }
    setBusy(true); setModalError('');
    let { data, error } = await supabase.from('products').update(patch).eq('id', editForm.id).select('id');
    while (error) {
      const col = ['expires_at', 'disposal_status', 'disposal_qty', 'disposed_at', 'disposal_reason', 'disposal_cost']
        .find((c) => c in patch && error!.message.includes(c));
      if (!col) break;
      delete patch[col];
      ({ data, error } = await supabase.from('products').update(patch).eq('id', editForm.id).select('id'));
    }
    setBusy(false);
    if (error || !data || data.length === 0) {
      setModalError(`儲存失敗：${error?.message ?? '沒有更新到商品，可能是帳號沒有這家門市的管理權限。'}`);
      return;
    }
    setNotice(`「${editForm.name.trim()}」已更新`);
    setView('list');
    await refresh();
  };
  const confirmBatchScrap = async () => {
    if (busy || selectedItems.length === 0) return;
    setBusy(true); setModalError('');
    const result = await scrapProducts(selectedItems, disposalMethod, disposalReason);
    setBusy(false);
    setNotice(scrapResultNotice(result, selectedItems.length, disposalMethod));
    if (result.fail > 0 && result.ok + result.fallback === 0) {
      setModalError(`報廢失敗：${result.firstError}`);
      setView('list');
    } else {
      setSelectedIds([]);
      setView('list');
    }
    await refresh();
  };
  const closeModal = () => { if (!busy) { setOpen(false); setView('list'); setModalError(''); } };
  return (
    <>
      {items.length > 0 && (
        <div className="alert-banner unavailable-banner" role="alert">
          <div className="unavailable-summary">
            <strong>⚠ {items.length} 項消費者買不到</strong>
            <span className="unavailable-reasons">
              {[...reasonCounts].map(([reason, count]) => `${reason} ${count}`).join('・')}
            </span>
            <span className="unavailable-actions-row">
              <button type="button" className="ghost unavailable-toggle"
                onClick={() => { setView('list'); setOpen(true); }}>統一處理</button>
            </span>
          </div>
        </div>
      )}
      {open && (
        <div className="modal-back" onClick={closeModal}>
          <div className="modal unavailable-modal" role="dialog" aria-modal="true" aria-label="統一處理消費者買不到的商品"
            onClick={(e) => e.stopPropagation()}>
            <button className="close-x" aria-label="關閉" disabled={busy} onClick={closeModal}>✕</button>
            <h2>{view === 'edit' ? '編輯商品' : view === 'confirm' ? '批次記錄報廢？' : '統一處理'}</h2>
            {modalError && <div className="form-error" role="alert" style={{ marginTop: 10 }}>{modalError}</div>}
            {view === 'list' && (
              <>
                <p className="muted" style={{ marginTop: 8 }}>
                  勾選過期／時段結束商品，選丟掉／員工／社福後批次記錄報廢（三種都計成本）；其他項目點「編輯」改好。
                </p>
                {eligible.length > 0 && (
                  <div className="batch-toolbar">
                    <label className="batch-select-all">
                      <input type="checkbox" checked={allSelected}
                        aria-label="全選過期與時段結束商品"
                        onChange={(e) => setSelectedIds(e.target.checked ? eligible.map((x) => x.id) : [])} />
                      全選過期（{eligible.length} 項）
                    </label>
                    <span className="batch-selected-count" aria-live="polite">
                      已選 {selectedItems.length} 項・共 {selectedPortions} 份
                    </span>
                    <button type="button" className="unavailable-item-btn scrap batch-scrap-btn"
                      disabled={selectedItems.length === 0 || busy}
                      onClick={() => setView('confirm')}>
                      選擇處理方式並記錄報廢
                    </button>
                  </div>
                )}
                {items.length === 0 ? (
                  <div className="unavailable-done">
                    <p>全部處理完了，消費者買不到的商品已清空。</p>
                    <button type="button" className="brown" onClick={closeModal}>完成</button>
                  </div>
                ) : (
                  <ul className="unavailable-list in-modal">
                    {items.map((item) => {
                      const canScrap = isScrapEligible(item, storeById[item.store_id]);
                      const checked = selectedIds.includes(item.id);
                      return (
                        <li key={item.id} className={checked ? 'selected' : ''}>
                          {canScrap && (
                            <label className="unavailable-check">
                              <input type="checkbox" checked={checked}
                                aria-label={`勾選報廢 ${item.name}`}
                                onChange={(e) => toggleSelected(item.id, e.target.checked)} />
                              <span>勾選報廢・剩 {item.stock} 份</span>
                            </label>
                          )}
                          <button type="button" className="unavailable-item-main"
                            onClick={() => openEdit(item)} aria-label={`編輯 ${item.name}`}>
                            <strong>{item.name}</strong>
                            <span>{storeShortName(storeById[item.store_id]?.name)}・{productUnavailableReason(item, storeById[item.store_id])}・剩 {item.stock} 份</span>
                            <span className="unavailable-item-go" aria-hidden="true">›</span>
                          </button>
                          <span className="unavailable-item-actions">
                            <button type="button" className="ghost unavailable-item-btn"
                              onClick={() => openEdit(item)}>編輯</button>
                            {canScrap && (
                              <button type="button" className="unavailable-item-btn scrap" disabled={busy}
                                onClick={() => { setSelectedIds([item.id]); setView('confirm'); }}>
                                🗑 記錄報廢
                              </button>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
            {view === 'edit' && (
              <div className="unavailable-edit-form">
                <label>商品名稱
                  <input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
                </label>
                <div className="fixed-store-field">
                  <span>門市（目前門市）</span>
                  <strong>{storeShortName(storeById[editForm.store_id]?.name) || '目前門市'}</strong>
                  <small>要換門市請在後台頂部切換目前門市</small>
                </div>
                <label>分類
                  <select value={editForm.category} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}>
                    {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
                <div className="unavailable-edit-grid">
                  <label>原價
                    <input type="number" inputMode="numeric" min="0" value={editForm.original_price}
                      onChange={(e) => setEditForm({ ...editForm, original_price: Number(e.target.value) })} />
                  </label>
                  <label>惜食價
                    <input type="number" inputMode="numeric" min="0" value={editForm.rescue_price}
                      onChange={(e) => setEditForm({ ...editForm, rescue_price: Number(e.target.value) })} />
                  </label>
                  <label>份數
                    <input type="number" inputMode="numeric" min="0" step="1" value={editForm.stock}
                      onChange={(e) => setEditForm({ ...editForm, stock: Number(e.target.value) })} />
                  </label>
                </div>
                <label>保存期限
                  <input type="datetime-local" value={editForm.expiresLocal}
                    onChange={(e) => setEditForm({ ...editForm, expiresLocal: e.target.value })} />
                </label>
                <label className="batch-select-all">
                  <input type="checkbox" checked={editForm.is_on_shelf}
                    onChange={(e) => setEditForm({ ...editForm, is_on_shelf: e.target.checked })} />
                  販售中
                </label>
                <div className="row unavailable-modal-actions">
                  <button type="button" className="ghost" disabled={busy}
                    onClick={() => { setModalError(''); setView('list'); }}>← 回清單</button>
                  <button type="button" className="brown" disabled={busy} onClick={saveEdit}>
                    {busy ? '儲存中…' : '儲存修改'}
                  </button>
                </div>
              </div>
            )}
            {view === 'confirm' && (
              <div className="unavailable-confirm">
                <p style={{ marginTop: 10, lineHeight: 1.6 }}>
                  把勾選的 <strong>{selectedItems.length} 項・共 {selectedPortions} 份</strong> 記錄報廢。
                  記錄後份數歸零並下架，報表會列入報廢量與成本。
                </p>
                <DisposalPicker method={disposalMethod} setMethod={setDisposalMethod}
                  reason={disposalReason} setReason={setDisposalReason}
                  portions={selectedPortions}
                  cost={selectedItems.reduce((sum, x) => sum + x.original_price * x.stock, 0)} />
                <ul className="unavailable-confirm-list">
                  {selectedItems.map((item) => (
                    <li key={item.id}>{item.name}（{storeShortName(storeById[item.store_id]?.name)}）・{item.stock} 份</li>
                  ))}
                </ul>
                <div className="row unavailable-modal-actions">
                  <button type="button" className="ghost" disabled={busy}
                    onClick={() => setView('list')}>← 回清單</button>
                  <button type="button" className="danger" disabled={busy || selectedItems.length === 0}
                    onClick={confirmBatchScrap}>
                    {busy ? '處理中…' : `確定報廢 ${selectedPortions} 份`}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/** 掃 QR 取貨大區塊：總覽最上方與訂單管理共用。掃到先看摘要、確認後才完成。 */
function PickupQrPanel({ orders, stores, products, refresh, currentStoreId }: {
  orders: Order[]; stores: Store[]; products: Product[]; refresh: () => Promise<unknown>;
  currentStoreId: string;
}) {
  const [scanning, setScanning] = useState(false);
  const [cameraMsg, setCameraMsg] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; order?: Order } | null>(null);
  const [pending, setPending] = useState<Order | null>(null);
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
    const match = raw.trim().match(/^lcafe:order:([0-9a-fA-F-]{36}):(\d{4}|\d{6})$/);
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
    if (order.store_id !== currentStoreId) {
      setPending(null);
      const orderStore = stores.find((x) => x.id === order.store_id);
      const hereStore = stores.find((x) => x.id === currentStoreId);
      setResult({ ok: false, text: `這是${storeShortName(orderStore?.name)}的訂單，目前門市是${storeShortName(hereStore?.name)}，請在頂部切換目前門市再掃` });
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
    setCode('');
    setResult({ ok: true, text: '取貨完成', order });
    await refresh();
  }

  function submitManual() {
    const c = code.trim();
    // 新訂單 6 碼；舊訂單 4 碼相容。QR 仍為唯一識別，手動只是備案。
    if (!/^(\d{6}|\d{4})$/.test(c)) {
      setResult({ ok: false, text: '請輸入 6 位數備用取餐碼（舊訂單 4 位）' });
      return;
    }
    // 限定目前門市（頂部選定），備用碼只找這間的未取貨訂單
    const scoped = orders.filter((o) => o.store_id === currentStoreId);
    const rank = (o: Order) => (effectiveStatus(o.status) === 'ready' ? 0 : 1);
    const matches = scoped
      .filter((o) => o.pickup_code === c && isActiveOrder(o.status))
      .sort((a, b) => rank(a) - rank(b) || b.created_at.localeCompare(a.created_at));
    if (matches.length === 0) {
      const done = scoped.find((o) => o.pickup_code === c && o.status === 'completed');
      const cancelled = scoped.find((o) => o.pickup_code === c && o.status === 'cancelled');
      setPending(null);
      setResult({
        ok: false,
        text: done ? `訂單 ${done.order_no} 已完成取貨` : cancelled ? `訂單 ${cancelled.order_no} 已取消`
          : '目前門市找不到這筆未取貨訂單，請確認目前門市或改掃 QR',
      });
      return;
    }
    if (matches.length > 1) {
      setPending(null);
      setResult({ ok: false, text: '備用碼撞碼，無法分辨訂單，請改掃客人 QR Code' });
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
            maxLength={6}
            placeholder="輸入 6 位備用碼（舊訂單 4 位）"
            aria-label="手動備案碼"
            value={code}
            onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setResult(null); }}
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

function OrdersTab({ orders, stores, products, storeById, renderCard, refresh, currentStoreId, currentStoreName }: {
  orders: Order[]; stores: Store[]; products: Product[];
  storeById: Record<string, { name: string }>; renderCard: (o: Order) => JSX.Element;
  refresh: () => Promise<unknown>;
  currentStoreId: string; currentStoreName: string;
}) {
  const [status, setStatus] = useState<'all' | OrderStatus>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'new' | 'old' | 'amount'>('new');
  const storeOrders = orders.filter((o) => o.store_id === currentStoreId);
  const filtered = storeOrders
    .filter((o) => status === 'all' || effectiveStatus(o.status) === status)
    .filter((o) => o.order_no.includes(query) || o.customer_name.includes(query) ||
      (storeById[o.store_id]?.name ?? '').includes(query))
    .sort((a, b) => sort === 'amount' ? b.total - a.total
      : sort === 'old' ? a.created_at.localeCompare(b.created_at)
      : b.created_at.localeCompare(a.created_at));
  return (
    <>
      <h2 className="admin-title">訂單管理・{currentStoreName}</h2>
      <div style={{ marginTop: 12 }}>
        <PickupQrPanel orders={orders} stores={stores} products={products} refresh={refresh} currentStoreId={currentStoreId} />
      </div>
      <div className="chips" style={{ margin: '12px 0' }}>
        {(['all', 'pending', 'ready', 'completed', 'cancelled'] as const).map((s) => (
          <button key={s} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>
            {/* 全部不顯示總數：各狀態數字加總就是總數，不重複 */}
            {s === 'all' ? '全部' : `${STATUS_LABEL[s]}（${storeOrders.filter((o) => effectiveStatus(o.status) === s).length}）`}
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
        ? <p className="muted">{currentStoreName}沒有符合的訂單。</p>
        : <div className="admin-order-list">{filtered.map(renderCard)}</div>}
    </>
  );
}

function ProductsTab({ products, stores, storeById, refresh, setNotice, currentStoreId, currentStoreName }: {
  products: Product[]; stores: Store[];
  storeById: Record<string, Store>;
  refresh: () => Promise<unknown>; setNotice: (s: string) => void;
  currentStoreId: string; currentStoreName: string;
}) {
  const [query, setQuery] = useState('');
  // 正常上架與待處理分開：預設看販售中，過期/買不到集中在待處理同一頁處理
  const [productView, setProductView] = useState<'selling' | 'pending' | 'off'>('selling');
  const [selectedPendingIds, setSelectedPendingIds] = useState<string[]>([]);
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [category, setCategory] = useState<'all' | string>('all');
  const [sort, setSort] = useState<'default' | 'expiry' | 'price'>('default');
  const [listingPrefs, setListingPrefs] = useState<ListingPrefs>(loadListingPrefs);
  // 上架固定目前門市（頂部選定），不用每次重選
  const defaultAddStoreId = currentStoreId;
  const defaultCategory = listingPrefs.category && CATEGORIES.includes(listingPrefs.category as typeof CATEGORIES[number])
    ? listingPrefs.category : CATEGORIES[0] as string;
  const [form, setForm] = useState({
    id: '', store_id: defaultAddStoreId, name: '', category: defaultCategory,
    description: '', original_price: 110, rescue_price: rescueFromOriginal(110),
    stock: Math.max(1, Math.min(99, listingPrefs.stock ?? 5)),
    ingredients: '', allergens: '', calories: '' as string,
    shelfLife: defaultShelfLife(defaultCategory,
      storeById[defaultAddStoreId]?.closing_time, listingPrefs.shelfLife) as ShelfLifeChoice | 'keep',
    existingExpiresAt: '' as string, relist: false,
  });
  const [discountRatio, setDiscountRatio] = useState(0.6);
  const [discountMode, setDiscountMode] = useState<'percentOff' | 'fold'>('percentOff');
  const [disposeMethod, setDisposeMethod] = useState<DisposalMethod>('discard');
  const [disposeReason, setDisposeReason] = useState<string>('時段結束未售完');
  const [allergenSelection, setAllergenSelection] = useState<string[]>([]);
  const [allergenOther, setAllergenOther] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [yesterdayStock, setYesterdayStock] = useState(5);
  const [showForm, setShowForm] = useState(false);
  const [formError, setFormError] = useState('');
  const [timeHint, setTimeHint] = useState('');
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLElement | null>(null);
  const shelfSyncedStoreRef = useRef('');
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [disposeTarget, setDisposeTarget] = useState<Product | null>(null);
  const [disposeBusy, setDisposeBusy] = useState(false);
  const [highlightProductId, setHighlightProductId] = useState('');
  // 最大類＝目前門市（頂部選定），下面只看這間的商品分類
  const branchProducts = products.filter((p) => p.store_id === currentStoreId);
  const categoryCounts: Record<string, number> = {};
  for (const p of branchProducts) categoryCounts[p.category] = (categoryCounts[p.category] ?? 0) + 1;
  const viewOf = (p: Product): 'selling' | 'pending' | 'off' =>
    isEndedUnsold(p, storeById[p.store_id]) ? 'pending'
      : !p.is_on_shelf ? 'off'
        : productUnavailableReason(p, storeById[p.store_id]) !== null ? 'pending' : 'selling';
  const viewCounts = { selling: 0, pending: 0, off: 0 };
  for (const p of branchProducts) viewCounts[viewOf(p)] += 1;
  const filtered = branchProducts
    .filter((p) => category === 'all' || p.category === category)
    .filter((p) => viewOf(p) === productView)
    .filter((p) => p.name.includes(query))
    .sort((a, b) => sort === 'price' ? a.rescue_price - b.rescue_price
      : sort === 'expiry'
        ? expiryInfo(a, storeById[a.store_id]).minutesLeft - expiryInfo(b, storeById[b.store_id]).minutesLeft
        : 0);
  // 剩餘商品價格列表彙總（目前篩選範圍、販售中）
  const remaining = filtered.filter((p) => p.is_on_shelf && productUnavailableReason(p, storeById[p.store_id]) === null);
  const unavailableInBranch = branchProducts.filter((x) =>
    (x.is_on_shelf && productUnavailableReason(x, storeById[x.store_id]) !== null)
    || isEndedUnsold(x, storeById[x.store_id]));
  const pendingEligible = unavailableInBranch.filter((x) => isScrapEligible(x, storeById[x.store_id]));
  const pendingEligibleIds = pendingEligible.map((x) => x.id).join(',');
  useEffect(() => {
    setSelectedPendingIds((prev) => prev.filter((id) => pendingEligibleIds.split(',').includes(id)));
  }, [pendingEligibleIds]);
  const selectedPending = pendingEligible.filter((x) => selectedPendingIds.includes(x.id));
  const selectedPendingPortions = selectedPending.reduce((sum, x) => sum + x.stock, 0);
  const remainPortions = remaining.reduce((s, p) => s + p.stock, 0);
  const remainOriginal = remaining.reduce((s, p) => s + p.original_price * p.stock, 0);
  const remainRescue = remaining.reduce((s, p) => s + p.rescue_price * p.stock, 0);
  /** 切換上架門市：保存期限與剩食時段依新門市打烊時間即時重算，並提示店員。 */
  const changeFormStore = (storeId: string) => {
    const store = storeById[storeId];
    const closing = store?.closing_time ?? '22:00';
    const preferred = form.shelfLife === 'keep' ? undefined : form.shelfLife;
    const shelfLife = defaultShelfLife(form.category, closing, preferred);
    shelfSyncedStoreRef.current = storeId;
    setForm({ ...form, store_id: storeId, shelfLife });
    if (store) {
      setTimeHint(`已依${storeShortName(store.name)} ${closingLabel(closing)} 打烊重算：`
        + `剩食時段 ${storeWindowLabel(closing)}，保存期限改為「${shelfChoiceLabel(shelfLife, closing)}」。`);
    }
  };
  // 頂部切換目前門市時，未在編輯的上架表單跟著換店並重算保存期限；勾選清空避免跨店批次報廢
  useEffect(() => {
    setSelectedPendingIds([]);
    if (!form.id && form.store_id !== currentStoreId) changeFormStore(currentStoreId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStoreId]);
  const recentProducts = [...branchProducts].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const branchRecentProducts = recentProducts;
  const lastProduct = branchRecentProducts[0];
  const yesterday = taipeiDateStr(new Date(Date.now() - 86400000));
  const yesterdayProduct = branchRecentProducts.find(
    (p) => taipeiDateStr(new Date(p.created_at)) === yesterday);
  useEffect(() => {
    if (yesterdayProduct) setYesterdayStock(Math.max(1, yesterdayProduct.stock || listingPrefs.stock || 5));
    // 只在昨日商品切換時帶入預設份數，店員手動調整後不要被覆蓋
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yesterdayProduct?.id]);
  // 門市資料晚載入時，表單預設門市／保存期限要補依該店打烊時間重算一次
  useEffect(() => {
    if (form.id || stores.length === 0) return;
    const storeId = form.store_id && storeById[form.store_id] ? form.store_id : defaultAddStoreId;
    if (!storeId || shelfSyncedStoreRef.current === storeId) return;
    shelfSyncedStoreRef.current = storeId;
    const closing = storeById[storeId]?.closing_time;
    setForm((prev) => prev.id ? prev : {
      ...prev, store_id: storeId,
      shelfLife: defaultShelfLife(prev.category, closing,
        prev.shelfLife === 'keep' ? listingPrefs.shelfLife : prev.shelfLife),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stores.length, form.store_id, form.id]);

  const rememberListing = (next: typeof form) => {
    if (next.id || next.shelfLife === 'keep') return;
    const prefs: ListingPrefs = {
      store_id: next.store_id, category: next.category,
      shelfLife: next.shelfLife, stock: next.stock,
    };
    setListingPrefs(prefs);
    try { localStorage.setItem(LISTING_PREFS_KEY, JSON.stringify(prefs)); } catch { /* 裝置不允許儲存時忽略 */ }
  };
  const openQuickForm = (next: typeof form) => {
    const parsed = parseAllergens(next.allergens);
    setAllergenSelection(parsed.selected);
    setAllergenOther(parsed.other);
    setForm({ ...next, allergens: composeAllergens(parsed.selected, parsed.other) });
    const nextStore = storeById[next.store_id];
    setTimeHint(nextStore && next.shelfLife !== 'keep'
      ? `${storeShortName(nextStore.name)} ${closingLabel(nextStore.closing_time)} 打烊，`
        + `剩食時段 ${storeWindowLabel(nextStore.closing_time)}，`
        + `保存期限「${shelfChoiceLabel(next.shelfLife, nextStore.closing_time)}」。`
      : '');
    setFormError('');
    setDetailsOpen(Boolean(next.id));
    setShowForm(true);
    window.setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  const toggleAllergen = (value: string, checked: boolean) => {
    const nextSelection = value === NO_ALLERGEN
      ? (checked ? [NO_ALLERGEN] : [])
      : checked
        ? [...allergenSelection.filter((v) => v !== NO_ALLERGEN), value]
        : allergenSelection.filter((v) => v !== value);
    const nextOther = value === NO_ALLERGEN && checked ? '' : allergenOther;
    setAllergenSelection(nextSelection);
    setAllergenOther(nextOther);
    setForm({ ...form, allergens: composeAllergens(nextSelection, nextOther) });
  };
  const updateAllergenOther = (value: string) => {
    const nextSelection = value.trim()
      ? allergenSelection.filter((v) => v !== NO_ALLERGEN) : allergenSelection;
    setAllergenSelection(nextSelection);
    setAllergenOther(value);
    setForm({ ...form, allergens: composeAllergens(nextSelection, value) });
  };
  const blankForm = (storeId = currentStoreId) => ({
    ...form, id: '', store_id: storeId, name: '', category: defaultCategory,
    description: '', original_price: 110, rescue_price: rescueFromOriginal(110, discountRatio),
    stock: Math.max(1, Math.min(99, listingPrefs.stock ?? 5)),
    ingredients: '', allergens: '', calories: '',
    shelfLife: defaultShelfLife(defaultCategory, storeById[storeId]?.closing_time, listingPrefs.shelfLife) as ShelfLifeChoice | 'keep',
    existingExpiresAt: '', relist: false,
  });
  const applyTemplate = (t: QuickTemplate) => {
    const storeId = form.store_id || defaultAddStoreId;
    openQuickForm({
      ...form, id: '', store_id: storeId, name: t.name, category: t.category,
      description: t.description, original_price: t.original_price,
      rescue_price: rescueFromOriginal(t.original_price, discountRatio),
      ingredients: t.ingredients, allergens: t.allergens, calories: String(t.calories),
      shelfLife: defaultShelfLife(t.category, storeById[storeId]?.closing_time, t.shelfLife),
      existingExpiresAt: '', relist: false,
    });
    setNotice(`已帶入「${t.name}」，確認份數後按開始販售`);
  };
  const copyProduct = (p: Product, label: string, stockOverride?: number) => {
    if (p.category === '咖啡飲品') {
      setNotice('飲品現做、不列入剩食，不能複製上架；請改上架麵包、輕食、甜點或盲包。');
      return;
    }
    const storeId = currentStoreId;
    const ratio = p.original_price > 0 ? p.rescue_price / p.original_price : 0.6;
    setDiscountRatio(Math.min(0.9, Math.max(0.3, ratio)));
    openQuickForm({
      ...form, id: '', store_id: storeId, name: p.name, category: p.category,
      description: p.description, original_price: p.original_price, rescue_price: p.rescue_price,
      stock: Math.max(1, stockOverride ?? p.stock ?? listingPrefs.stock ?? 5),
      ingredients: p.ingredients ?? '', allergens: p.allergens ?? '',
      calories: p.calories != null ? String(p.calories) : '',
      shelfLife: defaultShelfLife(p.category, storeById[storeId]?.closing_time, listingPrefs.shelfLife),
      existingExpiresAt: '', relist: false,
    });
    setNotice(`已帶入${label}「${p.name}」，請確認今日日期、金額與份數後再手動開始販售`);
  };

  async function save(keepOpen = false) {
    if (!supabase || saving) return;
    const fail = (msg: string) => { setFormError(msg); setNotice(msg); };
    if (!form.name.trim()) return fail('儲存失敗：請填寫商品名稱。');
    if (!form.store_id) return fail('儲存失敗：請選擇門市（門市資料尚未載入時請重新整理）。');
    if (!(CATEGORIES as readonly string[]).includes(form.category)) {
      return fail('儲存失敗：飲品現做、不列入剩食，請改選麵包糕點、輕食三明治、甜點蛋糕或盲包。');
    }
    const original = Number(form.original_price);
    const rescue = Number(form.rescue_price);
    const stock = Number(form.stock);
    const calories = form.calories === '' ? null : Number(form.calories);
    if (![original, rescue, stock].every((n) => Number.isFinite(n) && n >= 0)
      || (calories !== null && (!Number.isFinite(calories) || calories < 0))) {
      return fail('儲存失敗：價格、份數、熱量請填 0 以上的數字，不要留空。');
    }
    if (!Number.isInteger(stock)) return fail('儲存失敗：可賣份數請填整數。');
    {
      const store = storeById[form.store_id];
      const closingTime = store?.closing_time ?? '22:00';
      const expiryIso = form.shelfLife === 'keep'
        ? (form.existingExpiresAt || expiryFromChoice('closing', closingTime))
        : expiryFromChoice(form.shelfLife, closingTime);
      const expiry = new Date(expiryIso);
      const windowEnd = pickupWindowEnd(taipeiDateStr(), closingTime);
      if (expiry.getTime() <= Date.now()) {
        return fail('儲存失敗：選的保存時限已經過了，請改選較晚的時段。');
      }
      if (taipeiDateStr(expiry) !== taipeiDateStr()) {
        return fail('儲存失敗：惜食只賣當天，保存期限不能是明日，請改選今日時段。');
      }
      if (isShortShelfCategory(form.category) && expiry.getTime() > windowEnd.getTime()) {
        return fail(`儲存失敗：${form.category}保存期限不能超過${storeShortName(store?.name)}剩食時段結束 ${taipeiTimeLabel(windowEnd)}，請改選「時段結束 ${taipeiTimeLabel(windowEnd)} 前」。`);
      }
      const range = productPickupRange({ expires_at: expiryIso } as Product, store);
      if (stock > 0 && !range.available) {
        return fail(range.reason === 'too-early'
          ? `儲存失敗：保存期限早於${storeShortName(store?.name)}剩食時段開始 ${taipeiTimeLabel(pickupWindowStart(taipeiDateStr(), closingTime))}，消費者會看不到，請改選較晚的保存時限。`
          : `儲存失敗：${storeShortName(store?.name)}剩食時段 ${storeWindowLabel(closingTime)} 已結束，消費者會看不到，請換門市或記錄去向。`);
      }
    }
    setSaving(true);
    setFormError('');
    const closing = storeById[form.store_id]?.closing_time ?? '22:00';
    const payload: Record<string, unknown> = {
      store_id: form.store_id, name: form.name.trim(), category: form.category,
      description: form.description, original_price: original,
      rescue_price: rescue, stock,
      ingredients: form.ingredients.trim(),
      allergens: composeAllergens(allergenSelection, allergenOther),
      calories,
    };
    if (form.shelfLife !== 'keep') {
      payload.expires_at = expiryFromChoice(form.shelfLife, closing);
    }
    if (form.id && form.relist) {
      // 員工已編輯今日日期/金額/份數後手動重新上架：清掉舊報廢標記。
      payload.is_on_shelf = true;
      payload.disposal_status = null; payload.disposal_qty = null; payload.disposed_at = null;
      payload.disposal_reason = null; payload.disposal_cost = null;
    }
    // 寫入並回讀 id：RLS 擋下時 Supabase 不報錯、只影響 0 筆，必須檢查筆數才不會靜默失敗
    const write = (body: Record<string, unknown>) => form.id
      ? supabase!.from('products').update(body).eq('id', form.id).select('id')
      : supabase!.from('products').insert({ ...body, is_on_shelf: true }).select('id');
    let { data: written, error } = await write(payload);
    let droppedNote = '';
    // 資料庫還沒跑升級 SQL、缺欄位被整筆拒絕：逐一剝除不存在的欄位重試，其餘欄位照樣存
    const optionalCols = ['expires_at', 'ingredients', 'allergens', 'calories', 'disposal_status', 'disposal_qty', 'disposed_at', 'disposal_reason', 'disposal_cost'];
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
    rememberListing(form);
    setNotice(`${form.id && form.relist ? `「${form.name.trim()}」已手動重新上架` : form.id ? '商品已更新' : `「${form.name.trim()}」已開始販售`}${keepOpen && !form.id ? '，可繼續上架下一筆' : ''}${droppedNote}`);
    const next = blankForm(form.store_id);
    setAllergenSelection([]);
    setAllergenOther('');
    setDetailsOpen(false);
    setForm(next);
    setShowForm(keepOpen && !form.id);
    await refresh();
  }

  /** 列表列的份數/販售切換：同樣檢查是否真的更新到，失敗要跳提示不要靜默 */
  async function patchProduct(p: Product, patch: Partial<Product>, okMsg: string): Promise<boolean> {
    if (!supabase) return false;
    const { data, error } = await supabase.from('products').update(patch).eq('id', p.id).select('id');
    let ok = false;
    if (error) setNotice(`操作失敗：${error.message}`);
    else if (!data || data.length === 0) {
      setNotice('操作失敗：沒有更新到商品，可能是帳號沒有這家門市的管理權限。');
    } else { ok = true; setNotice(okMsg); }
    await refresh();
    return ok;
  }

  /** 販售狀態切換後商品會換頁籤：自動跟到新頁籤並高亮捲到該品項，不要讓店員以為品項消失。 */
  async function toggleShelf(p: Product) {
    if (!p.is_on_shelf && (isEndedUnsold(p, storeById[p.store_id]) || p.category === '咖啡飲品')) {
      setNotice(p.category === '咖啡飲品'
        ? '飲品不列入剩食，不能重新上架。'
        : '已自動下架、隔天不自動上架。請先編輯今日日期、金額與份數，再手動重新上架。');
      openEditProduct(p, true);
      return;
    }
    const nextOnShelf = !p.is_on_shelf;
    const nextView: 'selling' | 'pending' | 'off' = !nextOnShelf ? 'off'
      : productUnavailableReason({ ...p, is_on_shelf: true }, storeById[p.store_id]) !== null
        ? 'pending' : 'selling';
    const viewLabel = nextView === 'off' ? '未販售' : nextView === 'pending' ? '待處理（過期）' : '販售中';
    const ok = await patchProduct(p, { is_on_shelf: nextOnShelf },
      `「${p.name}」已${nextOnShelf ? '開始販售' : '停止販售'}，已移到「${viewLabel}」頁籤`);
    if (!ok) return;
    setProductView(nextView);
    setHighlightProductId(p.id);
    window.setTimeout(() => {
      document.getElementById(`merchant-product-${p.id}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 90);
    window.setTimeout(() => setHighlightProductId((cur) => cur === p.id ? '' : cur), 2800);
  }

  /** 剩食時段結束沒賣掉：選處理方式記錄報廢，份數歸零並下架。 */
  async function disposeProduct(p: Product) {
    if (p.stock <= 0) return;
    const result = await scrapProducts([p], disposeMethod, disposeReason);
    setNotice(result.fail > 0 && result.ok + result.fallback === 0
      ? `操作失敗：${result.firstError}`
      : `「${p.name}」${p.stock} 份已記錄報廢（${disposalLabel(disposeMethod)}・${disposeReason}・成本 ${nt(p.original_price * p.stock)}）${result.fallback > 0 ? '；處理方式/原因/成本未完整記錄，請跑 upgrade-all.sql' : ''}`);
    await refresh();
  }
  /** 待處理頁批次報廢：同一頁勾選、一鍵全部記錄。 */
  async function disposePendingBatch() {
    if (batchBusy || selectedPending.length === 0) return;
    setBatchBusy(true);
    const result = await scrapProducts(selectedPending, disposeMethod, disposeReason);
    setBatchBusy(false);
    setBatchConfirmOpen(false);
    setNotice(scrapResultNotice(result, selectedPending.length, disposeMethod));
    if (result.ok + result.fallback > 0) setSelectedPendingIds([]);
    await refresh();
  }

  /** 開啟某商品的編輯表單（警示清單與商品卡共用）。 */
  const openEditProduct = (p: Product, relist = false) => {
    if (p.original_price > 0) {
      setDiscountRatio(Math.min(1, Math.max(0.1, p.rescue_price / p.original_price)));
    }
    const category = (CATEGORIES as readonly string[]).includes(p.category) ? p.category : CATEGORIES[0] as string;
    openQuickForm({
      ...form, id: p.id, store_id: p.store_id, name: p.name, category,
      description: p.description, original_price: p.original_price,
      rescue_price: p.rescue_price, stock: Math.max(1, p.stock),
      shelfLife: relist
        ? defaultShelfLife(category, storeById[p.store_id]?.closing_time, listingPrefs.shelfLife)
        : 'keep',
      existingExpiresAt: relist ? '' : (p.expires_at ?? ''), relist,
      ingredients: p.ingredients ?? '', allergens: p.allergens ?? '',
      calories: p.calories != null ? String(p.calories) : '',
    });
  };
  const actualDiscountPct = form.original_price > 0
    ? Math.round((1 - form.rescue_price / form.original_price) * 100) : 0;
  const actualFold = form.original_price > 0
    ? Math.round((form.rescue_price / form.original_price) * 100) / 10 : 0;
  const formStore = storeById[form.store_id];
  const formClosing = formStore?.closing_time ?? '22:00';
  const shelfOptions: { value: ShelfLifeChoice | 'keep'; label: string; disabled?: boolean; title?: string }[] = [
    ...(form.id ? [{
      value: 'keep' as const,
      label: form.existingExpiresAt
        ? `不變（${taipeiTimeLabel(new Date(form.existingExpiresAt))}）` : '不變',
    }] : []),
    ...(['windowEnd', 'today18', 'today20', 'closing', '2h', '4h'] as ShelfLifeChoice[])
      .map((value) => {
        const expiry = new Date(expiryFromChoice(value, formClosing));
        const allowed = shelfChoiceAllowed(value, form.category, formClosing);
        const windowEnd = pickupWindowEnd(taipeiDateStr(), formClosing);
        return {
          value,
          label: shelfChoiceLabel(value, formClosing),
          disabled: !allowed,
          title: allowed ? undefined
            : isShortShelfCategory(form.category) && expiry.getTime() > windowEnd.getTime()
              ? `${form.category}不能超過剩食時段結束 ${taipeiTimeLabel(windowEnd)}`
              : expiry.getTime() <= Date.now() ? '這個時間已過'
                : taipeiDateStr(expiry) !== taipeiDateStr() ? '惜食只賣當天'
                  : '留不到可選取餐時段',
        };
      }),
  ];

  return (
    <>
      <div className="spread">
        <h2 className="admin-title">商品管理・{currentStoreName}</h2>
        <button className="brown quick-add-btn" onClick={() => {
          if (showForm && !form.id) { setShowForm(false); return; }
          const next = blankForm();
          if (category !== 'all') {
            next.category = category;
            next.shelfLife = defaultShelfLife(category, storeById[next.store_id]?.closing_time, listingPrefs.shelfLife);
          }
          openQuickForm(next);
        }}>{showForm && !form.id ? '收起' : '＋ 快速上架'}</button>
      </div>
      {showForm && (
      <section ref={formRef} className="card product-form-card quick-listing" style={{ margin: '14px 0' }}>
        <div className="spread">
          <h3>{form.id && form.relist ? '編輯後手動重新上架' : form.id ? '編輯商品' : '快速上架'}</h3>
          <span className="badge">{storeShortName(storeById[form.store_id]?.name) || '選門市'}</span>
        </div>
        {formError && <div className="form-error" role="alert">{formError}</div>}

        {!form.id && (
          <div className="quick-section">
            <div className="quick-label">常用品項・點一下帶入<small className="quick-label-note">無夾餡歸麵包糕點，夾餡歸輕食三明治</small></div>
            <div className="quick-template-grid">
              {QUICK_TEMPLATES.map((t) => (
                <button key={t.name} type="button"
                  className={`quick-template ${form.name === t.name ? 'on' : ''}`}
                  onClick={() => applyTemplate(t)}>
                  <span className="quick-template-art"><ProductIllustration category={t.category} name={t.name} /></span>
                  <strong>{t.name}</strong>
                  <span className="quick-template-category">{t.category}</span>
                  <small>{nt(rescueFromOriginal(t.original_price, discountRatio))}・原價 {nt(t.original_price)}</small>
                </button>
              ))}
            </div>
            {yesterdayProduct ? (
              <div className="yesterday-relist">
                <div className="yesterday-main">
                  <span className="yesterday-art"><ProductIllustration category={yesterdayProduct.category} name={yesterdayProduct.name} /></span>
                  <span><small>昨日上架・不自動上架</small><strong>{yesterdayProduct.name}</strong>
                    <small>{nt(yesterdayProduct.rescue_price)}・{yesterdayProduct.category}</small></span>
                </div>
                <div className="yesterday-stock" aria-label="昨日再上架份數">
                  <button type="button" aria-label="減少再上架份數"
                    onClick={() => setYesterdayStock(Math.max(1, yesterdayStock - 1))}>−</button>
                  <input type="number" inputMode="numeric" min="1" value={yesterdayStock}
                    aria-label="再上架份數"
                    onChange={(e) => setYesterdayStock(Math.max(1, Number(e.target.value) || 1))} />
                  <span>份</span>
                  <button type="button" aria-label="增加再上架份數"
                    onClick={() => setYesterdayStock(yesterdayStock + 1)}>＋</button>
                </div>
                <button type="button" className="brown yesterday-btn"
                  onClick={() => copyProduct(yesterdayProduct, '昨日', yesterdayStock)}>
                  編輯日期金額後上架
                </button>
              </div>
            ) : (
              <p className="muted quick-yesterday-empty">昨日沒有上架紀錄，可用上方模板快速上架。</p>
            )}
            <div className="quick-copy-row">
              <button type="button" className="ghost quick-copy-btn" disabled={!lastProduct}
                onClick={() => lastProduct && copyProduct(lastProduct, '上一筆')}>
                ⧉ 複製上一筆{lastProduct ? `・${lastProduct.name}` : ''}
              </button>
            </div>
          </div>
        )}

        <div className="quick-basic-grid">
          <div><label>商品名稱</label>
            <input ref={nameInputRef} value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="點上方模板或自己填" /></div>
          <div className="fixed-store-field">
            <span>門市（目前門市）</span>
            <strong>{storeShortName(formStore?.name) || currentStoreName}</strong>
            <small>上架固定這間；要換店請在後台頂部切換目前門市</small>
          </div>
        </div>

        <div className="quick-label" style={{ marginTop: 16 }}>分類</div>
        <div className="quick-category-grid" role="group" aria-label="選擇分類">
          {CATEGORIES.map((c) => (
            <button key={c} type="button" aria-pressed={form.category === c}
              className={`quick-category ${form.category === c ? 'on' : ''}`}
              onClick={() => {
                const shelfLife = defaultShelfLife(c, formClosing,
                  form.shelfLife === 'keep' ? undefined : form.shelfLife);
                setForm({ ...form, category: c, shelfLife });
                setTimeHint(`已依${storeShortName(formStore?.name)} ${closingLabel(formClosing)} 打烊重算：`
                  + `剩食時段 ${storeWindowLabel(formClosing)}，保存期限「${shelfChoiceLabel(shelfLife, formClosing)}」。`);
              }}>
              <span className="quick-category-art"><ProductIllustration category={c} /></span>
              <span>{c}</span>
            </button>
          ))}
        </div>

        <div className="quick-price-panel">
          <div className="quick-price-grid">
            <div><label>原價</label>
              <input type="number" inputMode="numeric" min="0" value={form.original_price}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setForm({ ...form, original_price: v, rescue_price: rescueFromOriginal(v, discountRatio) });
                }} /></div>
            <div><label>惜食價（可微調）</label>
              <input type="number" inputMode="numeric" min="0" value={form.rescue_price}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (form.original_price > 0 && Number.isFinite(v)) {
                    setDiscountRatio(Math.min(1, Math.max(0.1, v / form.original_price)));
                  }
                  setForm({ ...form, rescue_price: v });
                }} /></div>
            <div className="discount-label" aria-live="polite">
              <strong>{discountMode === 'percentOff' ? `${actualDiscountPct}% OFF` : `約 ${actualFold} 折`}</strong>
              <span>{discountMode === 'percentOff' ? `約 ${actualFold} 折` : `${actualDiscountPct}% OFF`}・省 {nt(Math.max(0, form.original_price - form.rescue_price))}</span>
            </div>
          </div>
          <div className="discount-format-row">
            <span className="quick-label">折扣格式</span>
            <div className="discount-mode-toggle" role="group" aria-label="折扣格式二選一">
              <button type="button" aria-pressed={discountMode === 'percentOff'}
                className={discountMode === 'percentOff' ? 'on' : ''}
                onClick={() => setDiscountMode('percentOff')}>% off</button>
              <button type="button" aria-pressed={discountMode === 'fold'}
                className={discountMode === 'fold' ? 'on' : ''}
                onClick={() => setDiscountMode('fold')}>打幾折</button>
            </div>
          </div>
          <div className="discount-chip-row" role="group"
            aria-label={discountMode === 'percentOff' ? '選擇折扣百分比' : '選擇打幾折'}>
            {[20, 30, 40, 50, 60].map((pct) => {
              const ratio = 1 - pct / 100;
              const fold = Math.round(ratio * 100) / 10;
              return (
                <button key={pct} type="button" aria-pressed={Math.abs(actualDiscountPct - pct) <= 2}
                  className={`discount-chip ${Math.abs(actualDiscountPct - pct) <= 2 ? 'on' : ''}`}
                  onClick={() => {
                    setDiscountRatio(ratio);
                    setForm({ ...form, rescue_price: rescueFromOriginal(form.original_price, ratio) });
                  }}>
                  {discountMode === 'percentOff'
                    ? <>{pct}% off<small>{fold}折</small></>
                    : <>{fold}折<small>{pct}% off</small></>}
                </button>
              );
            })}
            <label className="discount-custom">自訂
              {discountMode === 'percentOff' ? (
                <span className="discount-custom-control">
                  <input type="number" inputMode="numeric" min="0" max="90"
                    value={Math.round((1 - discountRatio) * 100)} aria-label="自訂折扣百分比"
                    onChange={(e) => {
                      const pct = Math.min(90, Math.max(0, Number(e.target.value) || 0));
                      const ratio = 1 - pct / 100;
                      setDiscountRatio(ratio);
                      setForm({ ...form, rescue_price: rescueFromOriginal(form.original_price, ratio) });
                    }} />
                  <span className="discount-unit">% off</span>
                </span>
              ) : (
                <span className="discount-custom-control">
                  <span className="discount-unit">打</span>
                  <input type="number" inputMode="decimal" min="1" max="10" step="0.1"
                    value={Math.round(discountRatio * 100) / 10} aria-label="自訂打幾折"
                    onChange={(e) => {
                      const fold = Math.min(10, Math.max(1, Number(e.target.value) || 10));
                      const ratio = fold / 10;
                      setDiscountRatio(ratio);
                      setForm({ ...form, rescue_price: rescueFromOriginal(form.original_price, ratio) });
                    }} />
                  <span className="discount-unit">折</span>
                </span>
              )}
            </label>
          </div>
        </div>

        <div className="quick-stock-shelf">
          <div>
            <div className="quick-label">可賣份數</div>
            <div className="quick-stock-stepper">
              <button type="button" aria-label="減少份數"
                onClick={() => setForm({ ...form, stock: Math.max(0, form.stock - 1) })}>−</button>
              <input type="number" inputMode="numeric" min="0" value={form.stock} aria-label="可賣份數"
                onChange={(e) => setForm({ ...form, stock: Number(e.target.value) })} />
              <button type="button" aria-label="增加份數"
                onClick={() => setForm({ ...form, stock: form.stock + 1 })}>＋</button>
            </div>
            <div className="quick-stock-chips">
              {[1, 3, 5, 10].map((n) => (
                <button key={n} type="button" className={form.stock === n ? 'on' : ''}
                  onClick={() => setForm({ ...form, stock: n })}>{n} 份</button>
              ))}
              <button type="button" onClick={() => setForm({ ...form, stock: form.stock + 5 })}>＋5</button>
            </div>
          </div>
          <div>
            <div className="quick-label">保存期限（依{storeShortName(formStore?.name)} {closingLabel(formClosing)} 打烊預設）</div>
            <div className="quick-shelf-grid" role="group" aria-label="選擇保存期限">
              {shelfOptions.map((o) => (
                <button key={o.value} type="button" disabled={o.disabled} title={o.title}
                  aria-pressed={form.shelfLife === o.value}
                  className={`quick-shelf-btn ${form.shelfLife === o.value ? 'on' : ''}`}
                  onClick={() => setForm({ ...form, shelfLife: o.value })}>{o.label}</button>
              ))}
            </div>
          </div>
        </div>
        {(() => {
          const store = storeById[form.store_id];
          const closing = store?.closing_time ?? '22:00';
          const expiryIso = form.shelfLife === 'keep'
            ? (form.existingExpiresAt || expiryFromChoice('closing', closing))
            : expiryFromChoice(form.shelfLife, closing);
          const preview = productPickupRange({ expires_at: expiryIso } as Product, store);
          const expiry = new Date(expiryIso);
          const expired = expiry.getTime() <= Date.now();
          const windowEnd = pickupWindowEnd(taipeiDateStr(), closing);
          const shortExceeds = isShortShelfCategory(form.category) && expiry.getTime() > windowEnd.getTime();
          const prefix = `${storeShortName(store?.name)} ${closingLabel(closing)} 打烊｜剩食 ${storeWindowLabel(closing)}｜保存至 ${taipeiTimeLabel(expiry)}。`;
          return (
            <>
              {timeHint && <p className="shelf-preview" role="status">{timeHint}</p>}
              <p className={`shelf-preview ${expired || shortExceeds || !preview.available ? 'expired' : ''}`} role="status">
                {prefix}
                {expired
                  ? '這個保存時限已經過了，消費者會看不到，請改選較晚時段。'
                  : shortExceeds
                    ? `${form.category}保存期限不能超過時段結束 ${taipeiTimeLabel(windowEnd)}，請改選「時段結束 ${taipeiTimeLabel(windowEnd)} 前」。`
                    : preview.reason === 'too-early'
                      ? `保存期限早於剩食時段開始 ${taipeiTimeLabel(pickupWindowStart(taipeiDateStr(), closing))}，賣不了，消費者會看不到，請改選較晚的保存時限。`
                      : preview.reason === 'not-today'
                        ? '保存期限不是今日，惜食只賣當天、不能預約明日，消費者會看不到。'
                        : preview.reason === 'no-slot'
                          ? '剩食時段已結束，商品已自動下架、隔天不自動上架；請記錄報廢，或編輯今日日期金額後手動上架。'
                          : `客人可在 ${preview.info?.dateLabel} ${preview.info?.windowLabel} 選取餐時間（不晚於保存期限）。`}
              </p>
            </>
          );
        })()}

        <button type="button" className="ghost quick-details-toggle" aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen(!detailsOpen)}>
          {detailsOpen ? '收起' : '展開'}成分・過敏原・熱量
          <span>{form.ingredients || form.allergens ? '已帶入' : '未填'}</span>
        </button>
        {detailsOpen && (
          <div className="quick-details">
            <label>商品說明</label>
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="今日現烤，售完為止" />
            <label>成分（消費者詳情頁顯示）</label>
            <input value={form.ingredients} onChange={(e) => setForm({ ...form, ingredients: e.target.value })} placeholder="麵粉、奶油、雞蛋、牛奶、糖" />
            <fieldset className="allergen-fieldset">
              <legend>過敏原（勾選）</legend>
              <div className="allergen-grid">
                {ALLERGEN_OPTIONS.map((o) => (
                  <label key={o.value} className={`allergen-check ${allergenSelection.includes(o.value) ? 'on' : ''}`}>
                    <input type="checkbox" checked={allergenSelection.includes(o.value)}
                      onChange={(e) => toggleAllergen(o.value, e.target.checked)} />
                    <span>{o.value}</span>
                  </label>
                ))}
                <label className={`allergen-check none ${allergenSelection.includes(NO_ALLERGEN) ? 'on' : ''}`}>
                  <input type="checkbox" checked={allergenSelection.includes(NO_ALLERGEN)}
                    onChange={(e) => toggleAllergen(NO_ALLERGEN, e.target.checked)} />
                  <span>{NO_ALLERGEN}</span>
                </label>
              </div>
              <label>其他過敏原（手打補充）</label>
              <input value={allergenOther} onChange={(e) => updateAllergenOther(e.target.value)}
                placeholder="例如：芹菜、芥末" />
              <p className="allergen-preview" aria-live="polite">
                消費者看到：<strong>{composeAllergens(allergenSelection, allergenOther) || '未勾選（顯示分類常見提示）'}</strong>
              </p>
            </fieldset>
            <label>熱量（kcal，估算）</label>
            <input type="number" inputMode="numeric" value={form.calories}
              onChange={(e) => setForm({ ...form, calories: e.target.value })} placeholder="320" />
            <p className="muted" style={{ marginTop: 6 }}>成分/過敏原沒填時，消費者端會先顯示該分類的常見內容提示。</p>
          </div>
        )}

        <div className="quick-save-bar">
          <button className="brown quick-save-main" disabled={saving} onClick={() => save(false)}>
            {saving ? '儲存中…' : form.id && form.relist ? '確認日期金額・手動重新上架' : form.id ? '儲存修改' : '開始販售'}
          </button>
          {!form.id && (
            <button className="ghost quick-save-next" disabled={saving} onClick={() => save(true)}>
              販售並再上架一筆
            </button>
          )}
          {form.id && <button className="ghost" onClick={() => {
            setAllergenSelection([]); setAllergenOther(''); setDetailsOpen(false);
            setForm(blankForm()); setFormError(''); setShowForm(false);
          }}>取消編輯</button>}
        </div>
      </section>
      )}

      <div className="product-view-tabs" role="tablist" aria-label="商品狀態分頁">
        {([['selling', '販售中'], ['pending', '待處理（過期）'], ['off', '未販售']] as const).map(([v, label]) => (
          <button key={v} type="button" role="tab" aria-selected={productView === v}
            className={`product-view-tab ${productView === v ? 'on' : ''} ${v === 'pending' && viewCounts.pending > 0 ? 'alert' : ''}`}
            onClick={() => setProductView(v)}>
            {label}<span className="chip-badge small">{viewCounts[v]}</span>
          </button>
        ))}
      </div>
      <UnavailableBanner items={unavailableInBranch} storeById={storeById}
        refresh={refresh} setNotice={setNotice} />
      {productView === 'pending' && pendingEligible.length > 0 && (
        <div className="batch-toolbar page">
          <label className="batch-select-all">
            <input type="checkbox"
              checked={selectedPending.length === pendingEligible.length}
              aria-label="全選過期與時段結束商品"
              onChange={(e) => setSelectedPendingIds(e.target.checked ? pendingEligible.map((x) => x.id) : [])} />
            全選過期（{pendingEligible.length} 項）
          </label>
          <span className="batch-selected-count" aria-live="polite">
            已選 {selectedPending.length} 項・共 {selectedPendingPortions} 份
          </span>
          <button type="button" className="unavailable-item-btn scrap batch-scrap-btn"
            disabled={selectedPending.length === 0 || batchBusy}
            onClick={() => setBatchConfirmOpen(true)}>
            選擇處理方式並記錄報廢
          </button>
        </div>
      )}
      <div className="product-filter-bar">
      <div className="chips category-chips" role="group" aria-label="選擇分類">
        {(['all', ...CATEGORIES] as const).map((c) => (
          <button key={c} className={`chip category-chip ${category === c ? 'on' : ''}`}
            aria-pressed={category === c} onClick={() => setCategory(c)}>
            {c === 'all' ? '全部分類' : c}
            {/* 全部分類不顯示總數：右邊各分類數字加總就是總數，不重複 */}
            {c !== 'all' && (
              <span className={`chip-badge small ${(categoryCounts[c] ?? 0) === 0 ? 'zero' : ''}`}>{categoryCounts[c] ?? 0}</span>
            )}
          </button>
        ))}
      </div>
      </div>

      <div className="row product-search-row">
        <input style={{ flex: 2 }} placeholder="搜尋商品" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select style={{ flex: 1, minWidth: 140 }} value={sort} aria-label="商品排序"
          onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="default">預設排序</option>
          <option value="expiry">保存時限快到期</option>
          <option value="price">惜食價低到高</option>
        </select>
      </div>

      <section className="card price-summary" aria-label="剩餘商品價格列表彙總">
        <span>剩餘 <strong>{remainPortions} 份</strong></span>
        <span>原價總值 <strong>{nt(remainOriginal)}</strong></span>
        <span>惜食價總值 <strong>{nt(remainRescue)}</strong></span>
      </section>

      <div className="product-list">
        {filtered.map((p) => (
          <article key={p.id} id={`merchant-product-${p.id}`} className={`card product-row ${highlightProductId === p.id ? 'highlight' : ''} ${selectedPendingIds.includes(p.id) ? 'batch-selected' : ''} ${p.is_on_shelf ? '' : 'off'} ${
            p.is_on_shelf && productUnavailableReason(p, storeById[p.store_id]) !== null
              ? 'unavailable-row' : ''}`}>
            <span className="product-thumb lg"><ProductIllustration category={p.category} /></span>
            <div className="product-main">
              {productView === 'pending' && isScrapEligible(p, storeById[p.store_id]) && (
                <label className="unavailable-check card-check">
                  <input type="checkbox" checked={selectedPendingIds.includes(p.id)}
                    aria-label={`勾選報廢 ${p.name}`}
                    onChange={(e) => setSelectedPendingIds((prev) => e.target.checked
                      ? [...new Set([...prev, p.id])] : prev.filter((x) => x !== p.id))} />
                  <span>勾選報廢・剩 {p.stock} 份</span>
                </label>
              )}
              <strong>{p.name}</strong>
              {productUnavailableReason(p, storeById[p.store_id]) &&
                (p.is_on_shelf || isEndedUnsold(p, storeById[p.store_id])) &&
                <span className="unavailable-tag">{productUnavailableReason(p, storeById[p.store_id])}・消費者看不到</span>}
              <div className="muted">{storeShortName(storeById[p.store_id]?.name)}</div>
              <div className="product-price">{nt(p.rescue_price)} <span className="muted">惜食價／原價 {nt(p.original_price)}</span></div>
              <div style={{ marginTop: 6 }}><ExpiryPill product={p} store={storeById[p.store_id]} /></div>
              <div className="muted" style={{ marginTop: 4 }}>{productPickupRange(p, storeById[p.store_id]).label}</div>
              {(() => {
                const exp = expiryInfo(p, storeById[p.store_id]);
                const unavailableReason = (p.is_on_shelf || isEndedUnsold(p, storeById[p.store_id]))
                  ? productUnavailableReason(p, storeById[p.store_id]) : null;
                if (unavailableReason) {
                  const range = productPickupRange(p, storeById[p.store_id]);
                  const ended = isEndedUnsold(p, storeById[p.store_id]);
                  const editLabel = range.reason === 'too-early' || range.reason === 'not-today' ? '改保存期限'
                    : p.stock <= 0 ? '補份數' : '編輯處理';
                  const openEdit = () => {
                    if (p.stock <= 0 && range.available) {
                      patchProduct(p, { stock: p.stock + 5 }, `「${p.name}」已補 5 份`);
                      return;
                    }
                    openEditProduct(p);
                  };
                  if (ended && p.stock > 0) {
                    return (
                      <div className="clearance-actions unavailable-actions disposal-actions">
                        <span>已自動下架・剩 {p.stock} 份・隔天不自動上架</span>
                        <button type="button" className="clearance-btn" onClick={() => setDisposeTarget(p)}>記錄報廢</button>
                        <button type="button" className="clearance-btn blind"
                          onClick={() => openEditProduct(p, true)}>編輯後手動上架</button>
                      </div>
                    );
                  }
                  return (
                    <div className="clearance-actions unavailable-actions fix-actions">
                      <button type="button" className="clearance-btn" onClick={openEdit}>{editLabel}</button>
                      <button type="button" className="clearance-btn blind"
                        onClick={() => toggleShelf(p)}>下架</button>
                      <button type="button" className="clearance-btn"
                        onClick={() => setDeleteTarget(p)}>刪除</button>
                    </div>
                  );
                }
                if (!p.is_on_shelf || p.stock <= 0 || exp.minutesLeft <= 0 || exp.minutesLeft > 120) return null;
                let clearance = rescueFromOriginal(p.original_price, 0.5);
                if (clearance >= p.rescue_price) {
                  clearance = Math.max(5, Math.round((p.rescue_price * 0.8) / 5) * 5);
                }
                if (clearance >= p.rescue_price) clearance = Math.max(1, p.rescue_price - 5);
                return (
                  <div className="clearance-actions">
                    <span>⏰ 快到期・剩 {exp.minutesLeft} 分</span>
                    <button type="button" className="clearance-btn"
                      onClick={() => patchProduct(p, { rescue_price: clearance },
                        `「${p.name}」已降價為 ${nt(clearance)}`)}>一鍵降價 {nt(clearance)}</button>
                    {p.category !== '盲包' && (
                      <button type="button" className="clearance-btn blind"
                        onClick={() => patchProduct(p, {
                          category: '盲包',
                          name: p.name.includes('盲包') ? p.name : `惜食盲包・${p.name}`,
                          description: `惜食盲包：隨機組合當日剩餘品項（原品項：${p.name}），內容以取餐時為準`,
                          rescue_price: clearance,
                          ingredients: p.ingredients || '隨機組合當日剩餘麵包、甜點或輕食，內容以取餐時為準',
                          allergens: p.allergens || '可能含麩質、蛋、奶、堅果，請先詢問店員',
                        }, `「${p.name}」已轉盲包，惜食價 ${nt(clearance)}`)}>轉盲包</button>
                    )}
                  </div>
                );
              })()}
            </div>
            <div className="product-side">
              <span className="stock-stepper" aria-label="還剩份數">
                <button className="ghost" aria-label="減少份數"
                  onClick={() => patchProduct(p, { stock: Math.max(0, p.stock - 1) }, `「${p.name}」份數已更新`)}>−</button>
                <strong>{p.stock} 份</strong>
                <button className="ghost" aria-label="增加份數"
                  onClick={() => patchProduct(p, { stock: p.stock + 1 }, `「${p.name}」份數已更新`)}>＋</button>
              </span>
              <button className={`toggle-pill ${p.is_on_shelf && !isEndedUnsold(p, storeById[p.store_id]) ? 'on' : ''}`} aria-pressed={p.is_on_shelf && !isEndedUnsold(p, storeById[p.store_id])}
                title={p.is_on_shelf ? '停止販售（會移到未販售頁籤）'
                  : isEndedUnsold(p, storeById[p.store_id]) ? '先編輯今日日期金額，再手動重新上架' : '開始販售'}
                onClick={() => toggleShelf(p)}>
                {p.is_on_shelf && !isEndedUnsold(p, storeById[p.store_id]) ? '販售中'
                  : isEndedUnsold(p, storeById[p.store_id]) ? '已自動下架' : '未販售'}
              </button>
              <span className="row">
                <button className="ghost" onClick={() => copyProduct(p, '這筆')}>複製上架</button>
                <button className="ghost" onClick={() => openEditProduct(p)}>編輯</button>
                <button className="danger" onClick={() => setDeleteTarget(p)}>刪除</button>
              </span>
            </div>
          </article>
        ))}
        {filtered.length === 0 && <p className="muted">{productView === 'pending' ? '沒有待處理商品，過期或買不到的會集中在這裡。' : productView === 'selling' ? '目前沒有販售中商品，待處理請切到「待處理（過期）」頁籤。' : '這間門市這個分類沒有未販售商品。'}</p>}
      </div>
      {batchConfirmOpen && (
        <ConfirmModal
          title="批次記錄報廢？"
          message={`把勾選的 ${selectedPending.length} 項・共 ${selectedPendingPortions} 份記錄報廢（${selectedPending.map((x) => `${x.name} ${x.stock} 份`).join('、')}）。`}
          confirmLabel={`確定報廢 ${selectedPendingPortions} 份`}
          busy={batchBusy}
          onCancel={() => setBatchConfirmOpen(false)}
          onConfirm={disposePendingBatch}
        >
          <DisposalPicker method={disposeMethod} setMethod={setDisposeMethod}
            reason={disposeReason} setReason={setDisposeReason}
            portions={selectedPendingPortions}
            cost={selectedPending.reduce((sum, x) => sum + x.original_price * x.stock, 0)} />
        </ConfirmModal>
      )}
      {disposeTarget && (
        <ConfirmModal
          title="記錄報廢？"
          message={`把「${disposeTarget.name}」剩下的 ${disposeTarget.stock} 份記錄報廢。`}
          confirmLabel="確定報廢"
          busy={disposeBusy}
          onCancel={() => setDisposeTarget(null)}
          onConfirm={async () => {
            setDisposeBusy(true);
            await disposeProduct(disposeTarget);
            setDisposeBusy(false);
            setDisposeTarget(null);
          }}
        >
          <DisposalPicker method={disposeMethod} setMethod={setDisposeMethod}
            reason={disposeReason} setReason={setDisposeReason}
            portions={disposeTarget.stock}
            cost={disposeTarget.original_price * disposeTarget.stock} />
        </ConfirmModal>
      )}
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

interface ReportImpact { portions: number; foodKg: number; co2Kg: number }
interface ReportRangeAgg {
  listed: number; sold: number; categorySold: Map<string, number>;
}
interface ReportStoreAgg {
  id: string; name: string; active: boolean;
  impact: ReportImpact; monthImpact: ReportImpact; todayImpact: ReportImpact;
  monthOriginal: number; monthPromo: number; todayPromo: number; totalPromo: number; scrapLoss: number;
  monthListed: number; monthSold: number;
  todayListed: number; todaySold: number;
  totalListed: number; totalSold: number;
  monthScrap: number; todayScrap: number; totalScrap: number;
  monthScrapCost: number; todayScrapCost: number; totalScrapCost: number;
  scrapByMethod: Record<DisposalMethod, { qty: number; cost: number }>;
  monthScrapByMethod: Record<DisposalMethod, { qty: number; cost: number }>;
  todayScrapByMethod: Record<DisposalMethod, { qty: number; cost: number }>;
  monthWasteKg: number; monthWasteCo2Kg: number;
  todayWasteKg: number; totalWasteKg: number;
  daily7Listed: number; daily7Sold: number;
  range7: ReportRangeAgg; range30: ReportRangeAgg;
  stockByCategory: Map<string, number>;
  soldByCategory: Map<string, number>;
  todayOrderCount: number; todayOrderTotal: number; todaySaved: number;
  completedOrders: number; validOrders: number;
  categoryTotals: Map<string, { qty: number; foodKg: number; co2Kg: number }>;
  hotProduct: Product | null;
  leftover: Product[];
  scrapRows: ScrapRow[];
  scrapRowsToday: ScrapRow[];
  scrapRowsAll: ScrapRow[];
  trendByDate: Map<string, { listed: number; sold: number }>;
}
type ReportPeriod = 'today' | 'month' | 'total';
interface CategoryAdviceRow {
  name: string; stock: number; sold: number; reduce: number;
  advice: string; tone: 'cut' | 'keep';
}
interface StoreRankRow {
  id: string; name: string; city: string; address: string;
  portions: number; listed: number; sold: number; leftover: number;
  rate: number; hasData: boolean; foodKg: number; co2Kg: number;
}
// 分店排行不是賣越多越好：有數據優先，依救回率（賣出÷上架）高到低，
// 同率剩下越少越前面；無上架數據的門市排在後面顯示「尚無惜食數據」。
const byRescueRate = (a: StoreRankRow, b: StoreRankRow) =>
  Number(b.hasData) - Number(a.hasData)
  || b.rate - a.rate
  || a.leftover - b.leftover
  || a.name.localeCompare(b.name, 'zh-Hant');
interface LeftoverRow {
  key: string; name: string; category: string;
  stock: number; sold: number;
  /** 單一分店顯示店名；全部分店彙總且跨店時顯示「N 家分店合計」。 */
  storeName: string; storeNames: string[]; storeCount: number;
  reduce: number;
}
/** 本月報廢明細一筆：點報廢卡看報廢了什麼（品名／門市／份數／日期／分類）。 */
interface ScrapRow {
  id: string; name: string; category: string; storeId: string; storeName: string;
  qty: number; unit: '份'; disposedAt: string;
  method: DisposalMethod; reason: string; cost: number;
}
const emptyScrapByMethod = (): Record<DisposalMethod, { qty: number; cost: number }> => ({
  discard: { qty: 0, cost: 0 }, staff: { qty: 0, cost: 0 }, welfare: { qty: 0, cost: 0 },
});
/** 分店報廢率排行一列：報廢率＝報廢÷本月上架，最高排最前要檢討。 */
interface ScrapRankRow {
  id: string; name: string; city: string; address: string;
  listed: number; sold: number; scrap: number; scrapRate: number;
  hasData: boolean; rows: ScrapRow[];
}
const byScrapRate = (a: ScrapRankRow, b: ScrapRankRow) =>
  Number(b.hasData) - Number(a.hasData)
  || b.scrapRate - a.scrapRate
  || b.scrap - a.scrap
  || a.name.localeCompare(b.name, 'zh-Hant');
/** 檢討提示：本月報廢攤到每週，建議下次少進的份數（從源頭減少剩食）。 */
const scrapReducePerWeek = (scrap: number) => Math.max(1, Math.ceil(scrap / 4));
interface RangeReportData {
  byRange: Record<7 | 30, {
    totalListed: number; totalSold: number; sellRate: number;
    surplusStores: { id: string; name: string; listed: number; sold: number; left: number; suggest: number }[];
    surplusCategories: { name: string; sold: number; stock: number; suggest: number }[];
  }>;
  trendRows: Record<7 | 30, { date: string; label: string; listed: number; sold: number }[]>;
}

const emptyImpact = (): ReportImpact => ({ portions: 0, foodKg: 0, co2Kg: 0 });
const emptyRangeAgg = (): ReportRangeAgg => ({ listed: 0, sold: 0, categorySold: new Map() });

/**
 * 數據報表單次彙總：
 * 訂單/商品/daily 各掃一次，同時算全部分店與每一家有數據門市；
 * 切分店只查 Map，不再掃 496 家門市或重算整頁。
 */
function buildReportData(orders: Order[], products: Product[], daily: DailyListing[], stores: Store[]) {
  const today = taipeiDateStr();
  const ym = today.slice(0, 7);
  const start7 = taipeiDateStr(new Date(Date.now() - 6 * 86400000));
  const start30 = taipeiDateStr(new Date(Date.now() - 29 * 86400000));
  const storeNameById = new Map(stores.map((st) => [st.id, st.name]));
  const productById = new Map(products.map((prod) => [prod.id, prod]));

  const makeAgg = (id: string, name: string): ReportStoreAgg => ({
    id, name, active: id === 'all',
    impact: emptyImpact(), monthImpact: emptyImpact(), todayImpact: emptyImpact(),
    monthOriginal: 0, monthPromo: 0, todayPromo: 0, totalPromo: 0, scrapLoss: 0,
    monthListed: 0, monthSold: 0, todayListed: 0, todaySold: 0,
    totalListed: 0, totalSold: 0,
    monthScrap: 0, todayScrap: 0, totalScrap: 0,
    monthScrapCost: 0, todayScrapCost: 0, totalScrapCost: 0,
    scrapByMethod: emptyScrapByMethod(),
    monthScrapByMethod: emptyScrapByMethod(),
    todayScrapByMethod: emptyScrapByMethod(),
    monthWasteKg: 0, monthWasteCo2Kg: 0,
    todayWasteKg: 0, totalWasteKg: 0,
    daily7Listed: 0, daily7Sold: 0,
    range7: emptyRangeAgg(), range30: emptyRangeAgg(),
    stockByCategory: new Map(), soldByCategory: new Map(), leftover: [],
    todayOrderCount: 0, todayOrderTotal: 0, todaySaved: 0,
    completedOrders: 0, validOrders: 0,
    categoryTotals: new Map(CATEGORIES.map((c) => [c, { qty: 0, foodKg: 0, co2Kg: 0 }])),
    hotProduct: null,
    scrapRows: [], scrapRowsToday: [], scrapRowsAll: [], trendByDate: new Map(),
  });
  const all = makeAgg('all', '全部分店');
  const perStore = new Map<string, ReportStoreAgg>();
  const getAgg = (id: string): ReportStoreAgg => {
    if (id === 'all') return all;
    let agg = perStore.get(id);
    if (!agg) {
      agg = makeAgg(id, storeShortName(storeNameById.get(id)) || '未命名門市');
      perStore.set(id, agg);
    }
    return agg;
  };

  for (const order of orders) {
    const date = orderTaipeiDate(order);
    const isToday = date === today;
    const isMonth = date.startsWith(ym);
    const in7 = date >= start7;
    const in30 = date >= start30;
    const agg = getAgg(order.store_id);
    agg.active = true;
    for (const target of [all, agg]) {
      if (order.status === 'completed') target.completedOrders += 1;
    }
    if (order.status === 'cancelled') continue;
    for (const target of [all, agg]) {
      target.validOrders += 1;
      if (isToday) {
        target.todayOrderCount += 1;
        target.todayOrderTotal += order.total;
      }
    }
    for (const item of order.order_items ?? []) {
      const coef = COEFFICIENTS[item.category_snapshot] ?? DEFAULT_COEF;
      const foodKg = coef.foodKg * item.qty;
      const co2Kg = coef.co2Kg * item.qty;
      for (const target of [all, agg]) {
        target.impact.portions += item.qty;
        target.impact.foodKg += foodKg;
        target.impact.co2Kg += co2Kg;
        target.totalPromo += item.price * item.qty;
        if (isToday) {
          target.todayImpact.portions += item.qty;
          target.todayImpact.foodKg += foodKg;
          target.todayImpact.co2Kg += co2Kg;
          target.todayPromo += item.price * item.qty;
        }
        if (isMonth) {
          target.monthImpact.portions += item.qty;
          target.monthImpact.foodKg += foodKg;
          target.monthImpact.co2Kg += co2Kg;
          const prod = productById.get(item.product_id ?? '');
          target.monthOriginal += (prod?.original_price ?? item.price) * item.qty;
          target.monthPromo += item.price * item.qty;
        }
        if (in7) {
          target.range7.categorySold.set(item.category_snapshot,
            (target.range7.categorySold.get(item.category_snapshot) ?? 0) + item.qty);
        }
        if (in30) {
          target.range30.categorySold.set(item.category_snapshot,
            (target.range30.categorySold.get(item.category_snapshot) ?? 0) + item.qty);
        }
      }
      for (const target of [all, agg]) {
        const cat = target.categoryTotals.get(item.category_snapshot)
          ?? { qty: 0, foodKg: 0, co2Kg: 0 };
        cat.qty += item.qty; cat.foodKg += foodKg; cat.co2Kg += co2Kg;
        target.categoryTotals.set(item.category_snapshot, cat);
        if (isToday) {
          const prod = productById.get(item.product_id ?? '');
          if (prod) target.todaySaved += (prod.original_price - item.price) * item.qty;
        }
      }
    }
  }

  for (const prod of products) {
    const agg = getAgg(prod.store_id);
    agg.active = true;
    for (const target of [all, agg]) {
      if (!target.hotProduct || prod.sold_count > target.hotProduct.sold_count) {
        target.hotProduct = prod;
      }
    }
    // 報廢三種處理都計成本；今日／本月／累計用同一批記錄切期間。
    const disposalMethod = normalizeDisposalMethod(prod.disposal_status);
    if (disposalMethod && (prod.disposal_qty ?? 0) > 0 && prod.disposed_at) {
      const qty = prod.disposal_qty ?? 0;
      const cost = prod.disposal_cost ?? prod.original_price * qty;
      const coef = COEFFICIENTS[prod.category] ?? DEFAULT_COEF;
      const disposedDate = taipeiDateStr(new Date(prod.disposed_at));
      const row: ScrapRow = {
        id: prod.id, name: prod.name, category: prod.category, storeId: prod.store_id,
        storeName: storeShortName(storeNameById.get(prod.store_id)) || '未命名門市',
        qty, unit: '份', disposedAt: prod.disposed_at, method: disposalMethod,
        reason: prod.disposal_reason?.trim() || '未填原因（舊紀錄）', cost,
      };
      for (const target of [all, agg]) {
        target.totalScrap += qty;
        target.totalScrapCost += cost;
        target.totalWasteKg += coef.foodKg * qty;
        target.scrapByMethod[disposalMethod].qty += qty;
        target.scrapByMethod[disposalMethod].cost += cost;
        target.scrapRowsAll.push(row);
        if (disposedDate === today) {
          target.todayScrap += qty;
          target.todayScrapCost += cost;
          target.todayWasteKg += coef.foodKg * qty;
          target.todayScrapByMethod[disposalMethod].qty += qty;
          target.todayScrapByMethod[disposalMethod].cost += cost;
          target.scrapRowsToday.push(row);
        }
        if (disposedDate.startsWith(ym)) {
          target.monthScrap += qty;
          target.monthScrapCost += cost;
          target.monthWasteKg += coef.foodKg * qty;
          target.monthWasteCo2Kg += coef.co2Kg * qty;
          target.monthScrapByMethod[disposalMethod].qty += qty;
          target.monthScrapByMethod[disposalMethod].cost += cost;
          target.scrapRows.push(row);
        }
      }
    }
    if (!prod.is_on_shelf || prod.category === '咖啡飲品' || disposalMethod) continue;
    for (const target of [all, agg]) {
      target.scrapLoss += prod.original_price * prod.stock;
      target.stockByCategory.set(prod.category,
        (target.stockByCategory.get(prod.category) ?? 0) + prod.stock);
      target.soldByCategory.set(prod.category,
        (target.soldByCategory.get(prod.category) ?? 0) + prod.sold_count);
      if (prod.stock > 0) target.leftover.push(prod);
    }
  }

  for (const target of [all, ...perStore.values()]) {
    const byDate = (a: ScrapRow, b: ScrapRow) =>
      b.disposedAt.localeCompare(a.disposedAt) || b.qty - a.qty;
    target.scrapRows.sort(byDate);
    target.scrapRowsToday.sort(byDate);
    target.scrapRowsAll.sort(byDate);
  }

  for (const row of daily) {
    const agg = getAgg(row.store_id);
    const isMonth = row.listing_date.startsWith(ym);
    const in7 = row.listing_date >= start7;
    const in30 = row.listing_date >= start30;
    for (const target of [all, agg]) {
      target.totalListed += row.listed_count;
      target.totalSold += row.sold_count;
      if (row.listing_date === today) {
        target.todayListed += row.listed_count;
        target.todaySold += row.sold_count;
      }
      if (isMonth) {
        target.monthListed += row.listed_count;
        target.monthSold += row.sold_count;
      }
      if (in7) {
        target.daily7Listed += row.listed_count;
        target.daily7Sold += row.sold_count;
        target.range7.listed += row.listed_count;
        target.range7.sold += row.sold_count;
      }
      if (in30) {
        target.range30.listed += row.listed_count;
        target.range30.sold += row.sold_count;
        const cur = target.trendByDate.get(row.listing_date) ?? { listed: 0, sold: 0 };
        cur.listed += row.listed_count;
        cur.sold += row.sold_count;
        target.trendByDate.set(row.listing_date, cur);
      }
    }
  }

  const getCategoryRows = (filter: 'all' | string) => {
    const totals = getAgg(filter).categoryTotals;
    const totalQty = [...totals.values()].reduce((sum, row) => sum + row.qty, 0) || 1;
    return [...totals.entries()]
      .map(([name, row]) => ({ name, ...row, pct: Math.round((row.qty / totalQty) * 100) }))
      .sort((a, b) => b.qty - a.qty);
  };

  // 查看全部要能看到全部門市（496 家）：有本月上架數據的依救回率排前面，
  // 其餘門市顯示「尚無惜食數據」，可搜尋名稱／縣市／地址找到。
  const monthRankingAll: StoreRankRow[] = stores
    .map((store) => {
      const agg = perStore.get(store.id);
      const listed = agg?.monthListed ?? 0;
      const sold = agg?.monthSold ?? 0;
      return {
        id: store.id,
        name: storeShortName(store.name) || '未命名門市',
        city: store.city ?? '',
        address: store.address ?? '',
        portions: agg?.monthImpact.portions ?? 0,
        listed, sold,
        leftover: Math.max(0, listed - sold),
        rate: listed ? Math.round((sold / listed) * 100) : 0,
        hasData: listed > 0,
        foodKg: agg?.monthImpact.foodKg ?? 0,
        co2Kg: agg?.monthImpact.co2Kg ?? 0,
      };
    })
    .sort(byRescueRate);

  // 分店報廢率排行：最高排最前、紅色警示要檢討；查看全部可看 496 家，
  // 無本月上架數據者排後面顯示「尚無惜食數據」。點門市看該店報廢明細。
  const scrapRankingAll: ScrapRankRow[] = stores
    .map((store) => {
      const agg = perStore.get(store.id);
      const listed = agg?.monthListed ?? 0;
      const scrap = agg?.monthScrap ?? 0;
      return {
        id: store.id,
        name: storeShortName(store.name) || '未命名門市',
        city: store.city ?? '',
        address: store.address ?? '',
        listed, sold: agg?.monthSold ?? 0, scrap,
        scrapRate: listed ? (scrap / listed) * 100 : 0,
        hasData: listed > 0,
        rows: agg?.scrapRows ?? [],
      };
    })
    .sort(byScrapRate);

  const comparisonAll: StoreRankRow[] = [...perStore.values()]
    .filter((agg) => agg.daily7Listed > 0)
    .map((agg) => ({
      id: agg.id, name: agg.name, city: '', address: '',
      portions: agg.impact.portions,
      listed: agg.daily7Listed, sold: agg.daily7Sold,
      leftover: Math.max(0, agg.daily7Listed - agg.daily7Sold),
      rate: agg.daily7Listed ? Math.round((agg.daily7Sold / agg.daily7Listed) * 100) : 0,
      hasData: agg.daily7Listed > 0,
      foodKg: agg.impact.foodKg, co2Kg: agg.impact.co2Kg,
    }))
    .sort(byRescueRate);

  const leftoverCache = new Map<string, LeftoverRow[]>();
  // 最常剩下・少進貨：可依單一分店看該店剩最多品項；
  // 全部分店則同品名＋同分類跨店合併成一列（同品名不再重複兩列），
  // 還剩／已賣份數加總，並標示來自幾家分店。
  const getLeftover = (filter: 'all' | string): LeftoverRow[] => {
    const cached = leftoverCache.get(filter);
    if (cached) return cached;
    const grouped = new Map<string, {
      name: string; category: string; stock: number; sold: number;
      storeIds: Set<string>; storeNames: Set<string>;
    }>();
    for (const product of getAgg(filter).leftover) {
      const name = product.name.trim();
      const key = `${name}\u0000${product.category}`;
      let row = grouped.get(key);
      if (!row) {
        row = { name, category: product.category, stock: 0, sold: 0, storeIds: new Set(), storeNames: new Set() };
        grouped.set(key, row);
      }
      row.stock += product.stock;
      row.sold += product.sold_count;
      row.storeIds.add(product.store_id);
      const storeName = storeShortName(storeNameById.get(product.store_id));
      if (storeName) row.storeNames.add(storeName);
    }
    const rows = [...grouped.entries()]
      .map(([key, row]) => ({
        key, name: row.name, category: row.category,
        stock: row.stock, sold: row.sold,
        storeName: row.storeIds.size > 1
          ? `${row.storeIds.size} 家分店合計`
          : [...row.storeNames][0] ?? '未命名門市',
        storeNames: [...row.storeNames],
        storeCount: row.storeIds.size,
        reduce: Math.max(1, Math.ceil(row.stock / 2)),
      }))
      .sort((a, b) => b.stock - a.stock || a.sold - b.sold
        || a.name.localeCompare(b.name, 'zh-Hant'));
    leftoverCache.set(filter, rows);
    return rows;
  };
  const categoryAdviceCache = new Map<string, CategoryAdviceRow[]>();
  // 進貨怎麼調整：依分店差異化。選單店只看該店分類剩下／已賣；
  // 全部分店看彙總。剩下多或剩下比例高，下次少進約一半；賣得好只剩一點就維持。
  const getCategoryAdvice = (filter: 'all' | string): CategoryAdviceRow[] => {
    const cached = categoryAdviceCache.get(filter);
    if (cached) return cached;
    const agg = getAgg(filter);
    const rows = CATEGORIES.map((name) => {
      const stock = agg.stockByCategory.get(name) ?? 0;
      const sold = agg.soldByCategory.get(name) ?? 0;
      const leftoverPct = stock + sold > 0 ? stock / (stock + sold) : 0;
      const shouldCut = stock > 0 && !(stock <= 2 && leftoverPct <= 0.25);
      const reduce = shouldCut ? Math.max(1, Math.ceil(stock / 2)) : 0;
      return {
        name, stock, sold, reduce,
        advice: shouldCut ? `下次少進 ${reduce} 份` : '維持進貨',
        tone: shouldCut ? 'cut' as const : 'keep' as const,
      };
    }).sort((a, b) => b.stock - a.stock || a.sold - b.sold
      || a.name.localeCompare(b.name, 'zh-Hant'));
    categoryAdviceCache.set(filter, rows);
    return rows;
  };

  const comparisonCache = new Map<string, StoreRankRow[]>();
  const getComparison = (filter: 'all' | string): StoreRankRow[] => {
    const cached = comparisonCache.get(filter);
    if (cached) return cached;
    let rows: StoreRankRow[];
    if (filter === 'all') rows = comparisonAll.slice(0, 5);
    else {
      const agg = getAgg(filter);
      rows = [{
        id: agg.id, name: agg.name, city: '', address: '',
        portions: agg.impact.portions,
        listed: agg.daily7Listed, sold: agg.daily7Sold,
        leftover: Math.max(0, agg.daily7Listed - agg.daily7Sold),
        rate: agg.daily7Listed ? Math.round((agg.daily7Sold / agg.daily7Listed) * 100) : 0,
        hasData: agg.daily7Listed > 0,
        foodKg: agg.impact.foodKg, co2Kg: agg.impact.co2Kg,
      }];
    }
    comparisonCache.set(filter, rows);
    return rows;
  };

  const trendDates = Array.from({ length: 30 }, (_, i) =>
    taipeiDateStr(new Date(Date.now() - (29 - i) * 86400000)));
  const rangeCache = new Map<string, RangeReportData>();
  const getRange = (filter: 'all' | string): RangeReportData => {
    const cached = rangeCache.get(filter);
    if (cached) return cached;
    const agg = getAgg(filter);
    // 建議下次上架量：有上架紀錄就至少 1 份/天，不出現「下次 0/天」；
    // 救回率低就往平均賣出量靠（少進貨、從源頭減少剩食），不是叫店家多備貨。
    const suggestPerDay = (listed: number, sold: number, days: number) => {
      if (listed <= 0) return 0;
      const avgListed = listed / days;
      const avgSold = sold / days;
      if (sold / listed >= 0.95) return Math.max(1, Math.ceil(avgListed * 1.1));
      return Math.max(1, Math.min(Math.round(avgListed), Math.round(avgSold / 0.9)));
    };
    const buildRange = (days: 7 | 30) => {
      const rangeAgg = days === 7 ? agg.range7 : agg.range30;
      const surplusStores = (filter === 'all'
        ? [...perStore.values()].filter((storeAgg) => storeAgg.active)
        : [agg])
        .map((storeAgg) => {
          const storeRange = days === 7 ? storeAgg.range7 : storeAgg.range30;
          return {
            id: storeAgg.id, name: storeAgg.name,
            listed: storeRange.listed, sold: storeRange.sold,
            left: Math.max(0, storeRange.listed - storeRange.sold),
            suggest: suggestPerDay(storeRange.listed, storeRange.sold, days),
          };
        })
        .filter((row) => row.listed > 0 || row.sold > 0 || filter !== 'all')
        .sort((a, b) => b.left - a.left || a.sold / Math.max(1, a.listed) - b.sold / Math.max(1, b.listed))
        .slice(0, 5);
      const surplusCategories = CATEGORIES.map((name) => {
        const sold = rangeAgg.categorySold.get(name) ?? 0;
        const stock = agg.stockByCategory.get(name) ?? 0;
        const avgSold = sold / days;
        let suggest = sold === 0 ? 0 : Math.max(1, Math.round(avgSold / 0.9));
        if (avgSold > 0 && stock > avgSold * 2) suggest = Math.max(1, Math.floor(suggest * 0.8));
        return { name, sold, stock, suggest };
      });
      return {
        totalListed: rangeAgg.listed, totalSold: rangeAgg.sold,
        sellRate: rangeAgg.listed ? Math.round((rangeAgg.sold / rangeAgg.listed) * 100) : 0,
        surplusStores, surplusCategories,
      };
    };
    const rows30 = trendDates.map((date) => {
      const value = agg.trendByDate.get(date) ?? { listed: 0, sold: 0 };
      return { date, label: date.slice(5).replace('-', '/'), ...value };
    });
    const data: RangeReportData = {
      byRange: { 7: buildRange(7), 30: buildRange(30) },
      trendRows: { 7: rows30.slice(-7), 30: weeklyTrendFromRows(rows30) },
    };
    rangeCache.set(filter, data);
    return data;
  };

  return {
    impact: {
      ...all.impact, moneySaved: 0, trees: all.impact.co2Kg / CO2_PER_TREE_YEAR,
    },
    getCategoryRows,
    monthRankingAll, monthRankingTop: monthRankingAll.filter((row) => row.hasData).slice(0, 5),
    scrapRankingAll, scrapRankingTop: scrapRankingAll.filter((row) => row.hasData).slice(0, 5),
    getAgg, getLeftover, getCategoryAdvice, getComparison, getRange,
  };
}

/** 下方報表區塊接近畫面才渲染，首屏不一次畫完整頁。 */
function DeferredReportSection({ minHeight, children }: { minHeight: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (visible) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: '700px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);
  return (
    <div ref={ref} className="report-deferred" style={visible ? undefined : { minHeight }}>
      {visible ? children : <LoadingSkeleton rows={1} label="報表區塊載入中" />}
    </div>
  );
}

type StoreRankSort = 'rate' | 'leftover' | 'food' | 'co2' | 'name';
const StoreRankingModal = memo(function StoreRankingModal({ rows, onClose }: {
  rows: StoreRankRow[]; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<StoreRankSort>('rate');
  const [visibleCount, setVisibleCount] = useState(50);
  useBodyScrollLock(true);
  useEffect(() => { setVisibleCount(50); }, [query, sort]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((row) => !q
        || `${row.name} ${row.city} ${row.address}`.toLowerCase().includes(q))
      .sort((a, b) => sort === 'leftover'
        ? Number(b.hasData) - Number(a.hasData) || a.leftover - b.leftover || b.rate - a.rate
        : sort === 'food' ? Number(b.hasData) - Number(a.hasData) || b.foodKg - a.foodKg
        : sort === 'co2' ? Number(b.hasData) - Number(a.hasData) || b.co2Kg - a.co2Kg
        : sort === 'name' ? Number(b.hasData) - Number(a.hasData)
          || a.name.localeCompare(b.name, 'zh-Hant')
        : byRescueRate(a, b));
  }, [rows, query, sort]);
  const withData = rows.filter((row) => row.hasData).length;
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal report-list-modal" role="dialog" aria-modal="true" aria-label="分店惜食排行全部"
        onClick={(e) => e.stopPropagation()}>
        <button className="close-x" aria-label="關閉" onClick={onClose}>✕</button>
        <h2>🏆 分店惜食排行</h2>
        <p className="muted">全部 {rows.length} 家・有數據 {withData} 家優先依救回率排・剩下越少越前面</p>
        <div className="report-list-tools">
          <input placeholder="搜尋分店、縣市或地址…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="搜尋分店" />
          <select value={sort} onChange={(e) => setSort(e.target.value as StoreRankSort)} aria-label="排行排序">
            <option value="rate">救回率</option>
            <option value="leftover">剩下最少</option>
            <option value="food">減少浪費</option>
            <option value="co2">減碳</option>
            <option value="name">分店名稱</option>
          </select>
        </div>
        <div className="report-list">
          {filtered.slice(0, visibleCount).map((row, i) => (
            <div key={row.id} className="report-list-row">
              <span className="boss-rank-no">{row.hasData ? i + 1 : '—'}</span>
              <span className="boss-rank-main">
                <span className="boss-rank-label"><strong>{row.name}</strong><span>{row.hasData ? `救回率 ${row.rate}%・剩下 ${row.leftover} 份` : '尚無惜食數據'}</span></span>
                <span className="boss-rank-track"><span style={{ width: `${row.hasData ? Math.min(100, row.rate) : 0}%` }} /></span>
                <small className="muted">{row.hasData
                  ? `上架 ${row.listed}・賣出 ${row.sold}・減少浪費 ${oneDecimal(row.foodKg)} kg・減碳 ${oneDecimal(row.co2Kg)} kg`
                  : [row.city, row.address].filter(Boolean).join('・') || '本月尚未上架惜食'}</small>
              </span>
            </div>
          ))}
          {filtered.length === 0 && <p className="muted">找不到分店。</p>}
        </div>
        {visibleCount < filtered.length && (
          <button className="ghost report-more-btn" onClick={() => setVisibleCount((n) => n + 50)}>
            顯示更多（還有 {filtered.length - visibleCount} 家）
          </button>
        )}
      </div>
    </div>
  );
});

type LeftoverSort = 'stock' | 'sold' | 'category' | 'name';
const LeftoverModal = memo(function LeftoverModal({ rows, storeLabel, onClose }: {
  rows: LeftoverRow[]; storeLabel: string; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<LeftoverSort>('stock');
  const [visibleCount, setVisibleCount] = useState(50);
  useBodyScrollLock(true);
  useEffect(() => { setVisibleCount(50); }, [query, sort]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((row) => !q
        || `${row.name} ${row.category} ${row.storeName} ${row.storeNames.join(' ')}`.toLowerCase().includes(q))
      .sort((a, b) => sort === 'sold' ? b.sold - a.sold || b.stock - a.stock
        : sort === 'category' ? a.category.localeCompare(b.category, 'zh-Hant')
          || b.stock - a.stock
        : sort === 'name' ? a.name.localeCompare(b.name, 'zh-Hant')
        : b.stock - a.stock || a.sold - b.sold);
  }, [rows, query, sort]);
  const max = Math.max(1, ...filtered.map((row) => row.stock));
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal report-list-modal" role="dialog" aria-modal="true" aria-label="最常剩下全部品項"
        onClick={(e) => e.stopPropagation()}>
        <button className="close-x" aria-label="關閉" onClick={onClose}>✕</button>
        <h2>📦 最常剩下・少進貨</h2>
        <p className="muted">{storeLabel}・目前還有剩餘的 {rows.length} 項商品{storeLabel === '全部分店' ? '・同品名已跨店合併' : ''}</p>
        <div className="report-list-tools">
          <input placeholder="搜尋品項、分類或分店…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="搜尋品項" />
          <select value={sort} onChange={(e) => setSort(e.target.value as LeftoverSort)} aria-label="品項排序">
            <option value="stock">還剩最多</option>
            <option value="sold">賣出最多</option>
            <option value="category">分類</option>
            <option value="name">品項名稱</option>
          </select>
        </div>
        <div className="report-list">
          {filtered.slice(0, visibleCount).map((row) => (
            <div key={row.key} className="report-list-row">
              <span className="boss-rank-art"><ProductIllustration category={row.category} name={row.name} /></span>
              <span className="boss-rank-main">
                <span className="boss-rank-label"><strong>{row.name}</strong><span>還剩 {row.stock} 份</span></span>
                <span className="boss-rank-track leftover"><span style={{ width: `${(row.stock / max) * 100}%` }} /></span>
                <small className="muted">{row.storeName}・{row.category}・已賣 {row.sold} 份・下次少進約 {row.reduce} 份</small>
              </span>
            </div>
          ))}
          {filtered.length === 0 && <p className="muted">找不到品項。</p>}
        </div>
        {visibleCount < filtered.length && (
          <button className="ghost report-more-btn" onClick={() => setVisibleCount((n) => n + 50)}>
            顯示更多（還有 {filtered.length - visibleCount} 項）
          </button>
        )}
      </div>
    </div>
  );
});

type ScrapSort = 'date' | 'qty' | 'cost' | 'store' | 'item';
/** 報廢明細：門市／品項／日期時間／原因篩選；顯示門市、品項、日期時間、單位、原因、成本。 */
const ScrapModal = memo(function ScrapModal({ rows, storeLabel, periodLabel = '本月', onClose }: {
  rows: ScrapRow[]; storeLabel: string; periodLabel?: string; onClose: () => void;
}) {
  const [storeId, setStoreId] = useState('all');
  const [itemQuery, setItemQuery] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reason, setReason] = useState('all');
  const [method, setMethod] = useState<'all' | DisposalMethod>('all');
  const [sort, setSort] = useState<ScrapSort>('date');
  const [visibleCount, setVisibleCount] = useState(50);
  useBodyScrollLock(true);
  useEffect(() => { setVisibleCount(50); },
    [storeId, itemQuery, fromDate, toDate, reason, method, sort]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const dateLabel = (iso: string) => {
    const d = new Date(iso);
    return `${taipeiDateStr(d).split('-').join('/')} ${taipeiTimeLabel(d)}`;
  };
  const storeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) map.set(row.storeId, row.storeName);
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], 'zh-Hant'));
  }, [rows]);
  const reasonOptions = useMemo(() => [...new Set(rows.map((r) => r.reason))]
    .sort((a, b) => a.localeCompare(b, 'zh-Hant')), [rows]);
  const filtered = useMemo(() => {
    const q = itemQuery.trim().toLowerCase();
    return rows
      .filter((row) => storeId === 'all' || row.storeId === storeId)
      .filter((row) => !q || `${row.name} ${row.category}`.toLowerCase().includes(q))
      .filter((row) => {
        const date = taipeiDateStr(new Date(row.disposedAt));
        return (!fromDate || date >= fromDate) && (!toDate || date <= toDate);
      })
      .filter((row) => reason === 'all' || row.reason === reason)
      .filter((row) => method === 'all' || row.method === method)
      .sort((a, b) => sort === 'qty' ? b.qty - a.qty || b.disposedAt.localeCompare(a.disposedAt)
        : sort === 'cost' ? b.cost - a.cost || b.disposedAt.localeCompare(a.disposedAt)
        : sort === 'store' ? a.storeName.localeCompare(b.storeName, 'zh-Hant')
          || b.disposedAt.localeCompare(a.disposedAt)
        : sort === 'item' ? a.name.localeCompare(b.name, 'zh-Hant')
          || b.disposedAt.localeCompare(a.disposedAt)
        : b.disposedAt.localeCompare(a.disposedAt) || b.qty - a.qty);
  }, [rows, storeId, itemQuery, fromDate, toDate, reason, method, sort]);
  const totalQty = filtered.reduce((sum, row) => sum + row.qty, 0);
  const totalCost = filtered.reduce((sum, row) => sum + row.cost, 0);
  const byMethod = DISPOSAL_OPTIONS.map((o) => ({
    ...o,
    qty: filtered.filter((r) => r.method === o.value).reduce((sum, r) => sum + r.qty, 0),
    cost: filtered.filter((r) => r.method === o.value).reduce((sum, r) => sum + r.cost, 0),
  }));
  const maxQty = Math.max(1, ...byMethod.map((x) => x.qty));
  const hasFilter = storeId !== 'all' || itemQuery || fromDate || toDate || reason !== 'all' || method !== 'all';
  const clearFilters = () => {
    setStoreId('all'); setItemQuery(''); setFromDate(''); setToDate('');
    setReason('all'); setMethod('all');
  };
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal report-list-modal scrap-detail-modal" role="dialog" aria-modal="true"
        aria-label={`${periodLabel}報廢明細`} onClick={(e) => e.stopPropagation()}>
        <button className="close-x" aria-label="關閉" onClick={onClose}>✕</button>
        <h2>🗑 {periodLabel}報廢明細</h2>
        <p className="muted">{storeLabel}・篩選後 {filtered.length} 筆・{totalQty} 份・成本 {nt(totalCost)}</p>
        <div className="scrap-method-bars" aria-label="報廢處理方式統計">
          {byMethod.map((x) => (
            <button key={x.value} type="button" aria-pressed={method === x.value}
              className={`scrap-method-bar ${x.value} ${method === x.value ? 'on' : ''}`}
              onClick={() => setMethod(method === x.value ? 'all' : x.value)}>
              <span>{x.icon} {x.label}</span><strong>{x.qty} 份</strong><small>{nt(x.cost)}</small>
              <span className="scrap-method-track"><span style={{ width: `${(x.qty / maxQty) * 100}%` }} /></span>
            </button>
          ))}
        </div>
        <div className="scrap-filter-grid" aria-label="報廢明細篩選">
          <label>門市
            <select value={storeId} onChange={(e) => setStoreId(e.target.value)}>
              <option value="all">全部門市</option>
              {storeOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label>品項
            <input placeholder="搜尋品項…" value={itemQuery}
              onChange={(e) => setItemQuery(e.target.value)} />
          </label>
          <label>開始日期
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </label>
          <label>結束日期
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </label>
          <label>原因
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="all">全部原因</option>
              {reasonOptions.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label>排序
            <select value={sort} onChange={(e) => setSort(e.target.value as ScrapSort)}>
              <option value="date">日期時間新到舊</option>
              <option value="qty">份數最多</option>
              <option value="cost">成本最高</option>
              <option value="store">門市</option>
              <option value="item">品項</option>
            </select>
          </label>
        </div>
        {hasFilter && (
          <button type="button" className="ghost scrap-clear-filter" onClick={clearFilters}>
            清除篩選
          </button>
        )}
        <div className="scrap-detail-head" aria-hidden="true">
          <span>品項／門市</span><span>日期時間</span><span>數量</span><span>原因／處理</span><span>成本</span>
        </div>
        <div className="report-list scrap-detail-list">
          {filtered.slice(0, visibleCount).map((row) => (
            <div key={row.id} className="scrap-detail-row">
              <span className="scrap-detail-item">
                <span className="boss-rank-art"><ProductIllustration category={row.category} name={row.name} /></span>
                <span><strong>{row.name}</strong><small>{row.storeName}・{row.category}</small></span>
              </span>
              <span className="scrap-detail-cell"><small>日期時間</small>{dateLabel(row.disposedAt)}</span>
              <span className="scrap-detail-cell"><small>數量</small><strong>{row.qty} {row.unit}</strong></span>
              <span className="scrap-detail-cell"><small>原因／處理</small>{row.reason}<em>{disposalLabel(row.method)}</em></span>
              <span className="scrap-detail-cell cost"><small>成本</small><strong>{nt(row.cost)}</strong></span>
            </div>
          ))}
          {filtered.length === 0 && (
            <p className="muted">{rows.length === 0
              ? `${periodLabel}尚無報廢紀錄，記錄報廢後會出現在這裡。`
              : '找不到符合篩選的報廢紀錄。'}</p>
          )}
        </div>
        {visibleCount < filtered.length && (
          <button className="ghost report-more-btn" onClick={() => setVisibleCount((n) => n + 50)}>
            顯示更多（還有 {filtered.length - visibleCount} 筆）
          </button>
        )}
      </div>
    </div>
  );
});

/** 分店報廢率排行全部：最高在前紅色警示，點門市看該店報廢明細。 */
const ScrapRankingModal = memo(function ScrapRankingModal({ rows, onSelect, onClose }: {
  rows: ScrapRankRow[]; onSelect: (row: ScrapRankRow) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(50);
  useBodyScrollLock(true);
  useEffect(() => { setVisibleCount(50); }, [query]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => !q
      || `${row.name} ${row.city} ${row.address}`.toLowerCase().includes(q));
  }, [rows, query]);
  const withData = rows.filter((row) => row.hasData).length;
  const maxRate = Math.max(1, ...rows.filter((row) => row.hasData).map((row) => row.scrapRate));
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal report-list-modal" role="dialog" aria-modal="true" aria-label="分店報廢率排行全部"
        onClick={(e) => e.stopPropagation()}>
        <button className="close-x" aria-label="關閉" onClick={onClose}>✕</button>
        <h2>🚨 分店報廢率排行</h2>
        <p className="muted">全部 {rows.length} 家・有數據 {withData} 家・報廢率最高排最前要檢討・點門市看報廢明細</p>
        <div className="report-list-tools single">
          <input placeholder="搜尋分店、縣市或地址…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="搜尋分店" />
        </div>
        <div className="report-list">
          {filtered.slice(0, visibleCount).map((row) => {
            const rank = rows.indexOf(row) + 1;
            const isTop = row.hasData && rank === 1 && row.scrap > 0;
            return (
              <button key={row.id} type="button" className={`report-list-row scrap-rank-btn${isTop ? ' danger' : ''}`}
                onClick={() => onSelect(row)} aria-label={`${row.name} 報廢率 ${oneDecimal(row.scrapRate)}%，點看報廢明細`}>
                <span className={`boss-rank-no${isTop ? ' danger' : ''}`}>{row.hasData ? rank : '—'}</span>
                <span className="boss-rank-main">
                  <span className="boss-rank-label">
                    <strong>{row.name}{isTop && <span className="scrap-warn">🚨 最高・要檢討</span>}</strong>
                    <span className={row.scrap > 0 ? 'scrap-rate' : undefined}>{row.hasData ? `報廢率 ${oneDecimal(row.scrapRate)}%・報廢 ${row.scrap} 份` : '尚無惜食數據'}</span>
                  </span>
                  <span className="boss-rank-track scrap"><span style={{ width: `${row.hasData ? Math.min(100, (row.scrapRate / maxRate) * 100) : 0}%` }} /></span>
                  <small className={row.scrap > 0 ? 'boss-advice' : 'muted'}>{row.hasData
                    ? row.scrap > 0
                      ? `上架 ${row.listed}・賣出 ${row.sold}・檢討：下次少進約 ${scrapReducePerWeek(row.scrap)} 份/週，從源頭減少剩食 ›`
                      : `上架 ${row.listed}・賣出 ${row.sold}・本月無報廢，繼續保持`
                    : [row.city, row.address].filter(Boolean).join('・') || '本月尚未上架惜食'}</small>
                </span>
              </button>
            );
          })}
          {filtered.length === 0 && <p className="muted">找不到分店。</p>}
        </div>
        {visibleCount < filtered.length && (
          <button className="ghost report-more-btn" onClick={() => setVisibleCount((n) => n + 50)}>
            顯示更多（還有 {filtered.length - visibleCount} 家）
          </button>
        )}
      </div>
    </div>
  );
});

type ReportScope = 'current' | 'all';
const BossDashboard = memo(function BossDashboard({ agg, storeLabel, rankingTop, rankingAll, storeFilter, scope, setScope, currentStoreName, getLeftover, getCategoryAdvice, scrapRankingTop, scrapRankingAll }: {
  agg: ReportStoreAgg; storeLabel: string;
  rankingTop: StoreRankRow[]; rankingAll: StoreRankRow[];
  storeFilter: 'all' | string;
  scope: ReportScope; setScope: (v: ReportScope) => void; currentStoreName: string;
  getLeftover: (filter: 'all' | string) => LeftoverRow[];
  getCategoryAdvice: (filter: 'all' | string) => CategoryAdviceRow[];
  scrapRankingTop: ScrapRankRow[]; scrapRankingAll: ScrapRankRow[];
}) {
  // 核心不是賣越多越好：剩食越少越好、救回率（賣出÷上架）越高越好；不設目標，只看實際數字。
  const [openList, setOpenList] = useState<'stores' | 'leftover' | 'scrap' | 'scrapRank' | null>(null);
  const [scrapStore, setScrapStore] = useState<ScrapRankRow | null>(null);
  // 報表只有一個範圍切換：預設目前門市（頂部選定），或全部分店一起看；
  // 永續成果、最常剩下、進貨建議、趨勢都跟著它，不再另選一家分店造成衝突。
  const leftoverStore = storeFilter;
  const adviceStore = storeFilter;
  const adviceRows = getCategoryAdvice(adviceStore);
  const adviceStoreLabel = storeLabel;
  // 今日／本月／累計共用同一組核心項目與定義，切期間直接比較，不再各看各的雜項。
  const [period, setPeriod] = useState<ReportPeriod>('month');
  const periodLabel = period === 'today' ? '今日' : period === 'month' ? '本月' : '累計';
  const periodMetrics = period === 'today' ? {
    listed: agg.todayListed, sold: agg.todaySold, scrap: agg.todayScrap,
    wasteKg: agg.todayWasteKg, impact: agg.todayImpact, promo: agg.todayPromo,
    scrapRows: agg.scrapRowsToday, scrapCost: agg.todayScrapCost, scrapByMethod: agg.todayScrapByMethod,
  } : period === 'month' ? {
    listed: agg.monthListed, sold: agg.monthSold, scrap: agg.monthScrap,
    wasteKg: agg.monthWasteKg, impact: agg.monthImpact, promo: agg.monthPromo,
    scrapRows: agg.scrapRows, scrapCost: agg.monthScrapCost, scrapByMethod: agg.monthScrapByMethod,
  } : {
    listed: agg.totalListed, sold: agg.totalSold, scrap: agg.totalScrap,
    wasteKg: agg.totalWasteKg, impact: agg.impact, promo: agg.totalPromo,
    scrapRows: agg.scrapRowsAll, scrapCost: agg.totalScrapCost, scrapByMethod: agg.scrapByMethod,
  };
  const leftoverAll = getLeftover(leftoverStore);
  const leftoverStoreLabel = storeLabel;
  const maxScrapRate = Math.max(1, ...scrapRankingTop.map((row) => row.scrapRate));
  const periodImpact = periodMetrics.impact;
  const rescueRate = periodMetrics.listed ? (periodMetrics.sold / periodMetrics.listed) * 100 : 0;
  const scrapRate = periodMetrics.listed ? (periodMetrics.scrap / periodMetrics.listed) * 100 : 0;
  const leftoverTop = leftoverAll.slice(0, 4);
  const maxLeftover = Math.max(1, ...leftoverTop.map((row) => row.stock));

  return (
    <section className="boss-dashboard" aria-label="老闆永續儀表板">
      <div className="boss-head">
        <div>
          <h3>🌿 {periodLabel}永續成果</h3>
          <p>{storeLabel}・剩食越少越好・救回率越高越好</p>
        </div>
        <span className="trend-toggle period-toggle" role="group" aria-label="報表期間">
          {([['today', '今日'], ['month', '本月'], ['total', '累計']] as [ReportPeriod, string][]).map(([value, label]) => (
            <button key={value} type="button" className={`trend-btn ${period === value ? 'on' : ''}`}
              aria-pressed={period === value} onClick={() => setPeriod(value)}>{label}</button>
          ))}
        </span>
      </div>
      <div className="boss-store-filter page-scope-filter">
        <span>報表範圍</span>
        <span className="trend-toggle report-scope-toggle" role="group" aria-label="選擇數據報表範圍">
          <button type="button" className={`trend-btn ${scope === 'current' ? 'on' : ''}`}
            aria-pressed={scope === 'current'} onClick={() => setScope('current')}>
            目前門市・{currentStoreName}
          </button>
          <button type="button" className={`trend-btn ${scope === 'all' ? 'on' : ''}`}
            aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
            全部分店一起看
          </button>
        </span>
        <small>{scope === 'current'
          ? `目前查看：${currentStoreName}；下方分店排行固定全部分店比較`
          : `目前查看：全部分店；切回目前門市只看${currentStoreName}`}</small>
      </div>
      <p className="boss-summary-note">
        {periodLabel}上架 {periodMetrics.listed} 份・賣出 {periodMetrics.sold} 份・核心項目今日／本月／累計定義一致，隨報表範圍變化
      </p>

      <div className="boss-kpis core-kpis">
        <div className="boss-kpi main"><span>🎯 救回率</span><strong>{oneDecimal(rescueRate)}%</strong><small>賣出÷上架・越高越好</small></div>
        <button type="button" className="boss-kpi clickable" onClick={() => setOpenList('scrapRank')}
          aria-haspopup="dialog" aria-label={`${periodLabel}報廢率 ${oneDecimal(scrapRate)}%，點看本月分店報廢率排行`}>
          <span>📉 報廢率</span><strong>{oneDecimal(scrapRate)}%</strong><small>越低越好・{period === 'month' ? '點看排行' : '本月排行'} ›</small>
        </button>
        <div className="boss-kpi"><span>🗑 真正浪費</span><strong>{oneDecimal(periodMetrics.wasteKg)}</strong><small>kg</small></div>
        <button type="button" className="boss-kpi clickable" onClick={() => setOpenList('scrap')}
          aria-haspopup="dialog" aria-label={`${periodLabel}報廢 ${periodMetrics.scrap} 份，點看報廢明細`}>
          <span>🗑 報廢成本</span><strong>{nt(periodMetrics.scrapCost)}</strong><small>{periodMetrics.scrap} 份・點看明細 ›</small>
        </button>
      </div>

      <div className="boss-kpis disposal-kpis" aria-label={`${periodLabel}惜食換算`}>
        <div className="boss-kpi"><span>♻️ 減少浪費</span><strong>{oneDecimal(periodImpact.foodKg)}</strong><small>kg</small></div>
        <div className="boss-kpi"><span>🌍 減碳</span><strong>{oneDecimal(periodImpact.co2Kg)}</strong><small>kg CO₂e</small></div>
        <div className="boss-kpi"><span>🌳 等值樹木</span><strong>{oneDecimal(periodImpact.co2Kg / CO2_PER_TREE_YEAR)}</strong><small>棵</small></div>
        <div className="boss-kpi money"><span>💰 報廢挽回</span><strong>{nt(periodMetrics.promo)}</strong><small>促銷收入</small></div>
      </div>
      <div className="disposal-summary" aria-label={`${periodLabel}報廢處理統計`}>
        {DISPOSAL_OPTIONS.map((o) => {
          const v = periodMetrics.scrapByMethod[o.value];
          const pct = periodMetrics.scrap ? Math.round((v.qty / periodMetrics.scrap) * 100) : 0;
          return (
            <div key={o.value} className={`disposal-summary-card ${o.value}`}>
              <span>{o.icon} {o.label}</span><strong>{v.qty} 份</strong>
              <small>{pct}%・成本 {nt(v.cost)}</small>
              <span className="disposal-summary-track"><span style={{ width: `${pct}%` }} /></span>
            </div>
          );
        })}
      </div>
      <p className="boss-summary-note">丟掉／員工／社福都計報廢成本；依最常剩下少進貨，從源頭減少剩食。</p>

      <div className="boss-grid">
        <section className="boss-panel">
          <div className="boss-panel-head">
            <div>
              <h4>🏆 本月分店惜食排行</h4>
              <p className="muted boss-rank-note">全部分店比較・依救回率排・剩下越少越前面</p>
            </div>
            {rankingAll.length > 0 && (
              <button type="button" className="report-view-all" onClick={() => setOpenList('stores')}>
                查看全部 {rankingAll.length} 家
              </button>
            )}
          </div>
          <div className="boss-rank-list">
            {rankingTop.length === 0
              ? <p className="muted">本月尚無惜食數據。</p>
              : rankingTop.map((row, i) => (
                <div key={row.id} className="boss-rank-row">
                  <span className="boss-rank-no">{i + 1}</span>
                  <span className="boss-rank-main">
                    <span className="boss-rank-label"><strong>{row.name}</strong><span>救回率 {row.rate}%・剩下 {row.leftover} 份</span></span>
                    <span className="boss-rank-track"><span style={{ width: `${Math.min(100, row.rate)}%` }} /></span>
                  </span>
                </div>
              ))}
          </div>
        </section>

        <section className="boss-panel">
          <div className="boss-panel-head">
            <div>
              <h4>📦 最常剩下・少進貨</h4>
              <p className="muted boss-rank-note">{leftoverStore === 'all'
                ? '全部分店彙總・同品名合併'
                : `${leftoverStoreLabel}剩最多品項`}</p>
            </div>
            {leftoverAll.length > 0 && (
              <button type="button" className="report-view-all" onClick={() => setOpenList('leftover')}>
                查看全部 {leftoverAll.length} 項
              </button>
            )}
          </div>
          <div className="boss-rank-list">
            {leftoverTop.length === 0
              ? <p className="muted">{leftoverStore === 'all'
                ? '目前沒有剩餘商品。'
                : `${leftoverStoreLabel}目前沒有剩餘商品。`}</p>
              : leftoverTop.map((row) => (
                <div key={row.key} className="boss-rank-row">
                  <span className="boss-rank-art"><ProductIllustration category={row.category} name={row.name} /></span>
                  <span className="boss-rank-main">
                    <span className="boss-rank-label"><strong>{row.name}</strong><span>還剩 {row.stock} 份</span></span>
                    <span className="boss-rank-track leftover"><span style={{ width: `${(row.stock / maxLeftover) * 100}%` }} /></span>
                    <small className="boss-advice">{row.storeName}・下次少進約 {row.reduce} 份</small>
                  </span>
                </div>
              ))}
          </div>
        </section>
      </div>

      <section className="boss-panel advice-panel" aria-label="進貨怎麼調整">
        <div className="boss-panel-head">
          <div>
            <h4>🧺 進貨怎麼調整</h4>
            <p className="muted boss-rank-note">{adviceStore === 'all'
              ? '全部分店彙總・依分類剩下給建議'
              : `${adviceStoreLabel}專屬建議・只看這家店`}</p>
          </div>
        </div>
        <div className="report-rows advice-rows">
          {adviceRows.map((row) => (
            <div key={row.name} className="report-row">
              <span>{row.name}・還剩 {row.stock} 份・已賣 {row.sold} 份</span>
              <span className={`advice-pill ${row.tone}`}>{row.advice}</span>
            </div>
          ))}
        </div>
        <p className="muted" style={{ marginTop: 8 }}>剩下多的分類下次少進一點，從源頭減少剩食；每家店剩下不同，建議也不同。</p>
      </section>

      <section className="boss-panel scrap-panel">
        <div className="boss-panel-head">
          <div>
            <h4>🚨 本月分店報廢率排行</h4>
            <p className="muted boss-rank-note">全部分店比較・報廢率最高排最前・最高要檢討・點門市看報廢明細</p>
          </div>
          {scrapRankingAll.length > 0 && (
            <button type="button" className="report-view-all" onClick={() => setOpenList('scrapRank')}>
              查看全部 {scrapRankingAll.length} 家
            </button>
          )}
        </div>
        <div className="boss-rank-list">
          {scrapRankingTop.length === 0
            ? <p className="muted">本月尚無惜食數據。</p>
            : scrapRankingTop.map((row, i) => {
              const isTop = i === 0 && row.scrap > 0;
              return (
                <button key={row.id} type="button" className={`boss-rank-row scrap-rank-btn${isTop ? ' danger' : ''}`}
                  onClick={() => setScrapStore(row)}
                  aria-label={`${row.name} 報廢率 ${oneDecimal(row.scrapRate)}%，點看報廢明細`}>
                  <span className={`boss-rank-no${isTop ? ' danger' : ''}`}>{i + 1}</span>
                  <span className="boss-rank-main">
                    <span className="boss-rank-label">
                      <strong>{row.name}{isTop && <span className="scrap-warn">🚨 最高・要檢討</span>}</strong>
                      <span className={row.scrap > 0 ? 'scrap-rate' : undefined}>報廢率 {oneDecimal(row.scrapRate)}%・報廢 {row.scrap} 份</span>
                    </span>
                    <span className="boss-rank-track scrap"><span style={{ width: `${Math.min(100, (row.scrapRate / maxScrapRate) * 100)}%` }} /></span>
                    <small className={row.scrap > 0 ? 'boss-advice' : 'muted'}>{row.scrap > 0
                      ? `檢討：下次少進約 ${scrapReducePerWeek(row.scrap)} 份/週，從源頭減少剩食 ›`
                      : '本月無報廢，繼續保持'}</small>
                  </span>
                </button>
              );
            })}
        </div>
      </section>

      <div className="sdg-grid" aria-label="SDG 對應">
        <div className="sdg-card sdg2"><span className="sdg-no">SDG 2</span><strong>零飢餓</strong><span>{periodLabel}救回 {periodImpact.portions} 份食物</span></div>
        <div className="sdg-card sdg12"><span className="sdg-no">SDG 12</span><strong>負責任消費與生產</strong><span>救回率 {oneDecimal(rescueRate)}%・報廢率 {oneDecimal(scrapRate)}%</span></div>
        <div className="sdg-card sdg13"><span className="sdg-no">SDG 13</span><strong>氣候行動</strong><span>{periodLabel}減碳 {oneDecimal(periodImpact.co2Kg)} kg CO₂e・約 {oneDecimal(periodImpact.co2Kg / CO2_PER_TREE_YEAR)} 棵樹</span></div>
      </div>
      <p className="boss-coef-note">
        換算係數（估算）：{CATEGORIES.map((c) => `${c} ${COEFFICIENTS[c].foodKg}kg／${COEFFICIENTS[c].co2Kg}kgCO₂e`).join('・')}；1 棵樹一年約吸收 12kg CO₂。
      </p>
      {openList === 'stores' && <StoreRankingModal rows={rankingAll} onClose={() => setOpenList(null)} />}
      {openList === 'leftover' && <LeftoverModal rows={leftoverAll} storeLabel={leftoverStoreLabel} onClose={() => setOpenList(null)} />}
      {openList === 'scrap' && <ScrapModal rows={periodMetrics.scrapRows} storeLabel={storeLabel} periodLabel={periodLabel} onClose={() => setOpenList(null)} />}
      {openList === 'scrapRank' && !scrapStore && (
        <ScrapRankingModal rows={scrapRankingAll} onClose={() => setOpenList(null)}
          onSelect={(row) => setScrapStore(row)} />
      )}
      {scrapStore && (
        <ScrapModal rows={scrapStore.rows} periodLabel="本月"
          storeLabel={`${scrapStore.name}・報廢率 ${oneDecimal(scrapStore.scrapRate)}%`}
          onClose={() => setScrapStore(null)} />
      )}
    </section>
  );
});

const TodayHighlights = memo(function TodayHighlights({ todayAvg, todaySaved, completed, validOrders, hot }: {
  todayAvg: number; todaySaved: number; completed: number; validOrders: number;
  hot: Product | null;
}) {
  return (
    <>
      <h3 className="report-sec">今日營運特色</h3>
      <p className="muted" style={{ marginTop: -6, marginBottom: 10 }}>
        這區只看今日營運，不列入上方今日／本月／累計永續核心比較。
      </p>
      <StatTiles tiles={[
        { label: '今日每單平均', value: nt(todayAvg) },
        { label: '今日大家省下', value: nt(todaySaved), tone: 'leaf' },
        { label: '完成取貨比例', value: `${validOrders ? Math.round((completed / validOrders) * 100) : 0}%`, sub: `${completed} 筆完成` },
        { label: '賣最多商品', value: hot ? hot.name : '—', sub: hot ? `賣出 ${hot.sold_count} 份` : undefined, tone: 'sun' },
      ]} />
    </>
  );
});

const RevenueSection = memo(function RevenueSection({ agg }: { agg: ReportStoreAgg }) {
  const customerSaved = Math.max(0, agg.monthOriginal - agg.monthPromo);
  const revenueMax = Math.max(1, agg.scrapLoss, agg.monthPromo);
  return (
    <section className="card" style={{ marginTop: 16 }}>
      <h3>剩食銷售收入（本月）</h3>
      <StatTiles tiles={[
        { label: '原價總值', value: nt(agg.monthOriginal), sub: '賣出商品原價' },
        { label: '促銷收入', value: nt(agg.monthPromo), sub: '惜食價賣出', tone: 'leaf' },
        { label: '報廢會損失', value: nt(agg.scrapLoss), sub: '目前還剩×原價', tone: 'sun' },
        { label: '促銷挽回', value: nt(agg.monthPromo), sub: `消費者共省 ${nt(customerSaved)}`, tone: 'leaf' },
      ]} />
      <div className="revenue-bars">
        <div className="cat-bar-row">
          <span className="cat-bar-name">報廢損失</span>
          <span className="cat-bar-track">
            <span className="cat-bar-fill" style={{ width: `${(agg.scrapLoss / revenueMax) * 100}%`, background: '#c96f4a' }} />
          </span>
          <span className="cat-bar-num">{nt(agg.scrapLoss)}</span>
        </div>
        <div className="cat-bar-row">
          <span className="cat-bar-name">促銷挽回</span>
          <span className="cat-bar-track">
            <span className="cat-bar-fill" style={{ width: `${(agg.monthPromo / revenueMax) * 100}%`, background: '#5b7a4e' }} />
          </span>
          <span className="cat-bar-num">{nt(agg.monthPromo)}</span>
        </div>
      </div>
      <p className="muted" style={{ marginTop: 10 }}>不促銷、直接報廢收入是 0；惜食促銷把損失變收入，也幫消費者省錢（估算）。</p>
    </section>
  );
});

const ComparisonSection = memo(function ComparisonSection({ categoryRows, storeRows }: {
  categoryRows: ReturnType<ReturnType<typeof buildReportData>['getCategoryRows']>; storeRows: StoreRankRow[];
}) {
  return (
    <div className="board report-board" style={{ marginTop: 16 }}>
      <section className="card">
        <CategoryBars orders={[]} rows={categoryRows} title="各分類賣出份數" />
      </section>
      <section className="card">
        <h3 className="report-sec">門市惜食比較</h3>
        {storeRows.map((row, i) => (
          <div key={row.id} className="cat-bar-row">
            <span className="cat-bar-name">{row.name}</span>
            <span className="cat-bar-track">
              <span className="cat-bar-fill" style={{ width: `${row.hasData ? Math.min(100, row.rate) : 0}%`,
                background: ['#5b7a4e', '#c96f4a', '#b7791f'][i % 3] }} />
            </span>
            <span className="cat-bar-num">{row.hasData ? `救回率 ${row.rate}%・剩下 ${row.leftover} 份` : '尚無惜食數據'}</span>
          </div>
        ))}
        {storeRows.map((row) => (
          <div key={`${row.id}-sub`} className="spread muted" style={{ marginTop: 6 }}>
            <span>{row.name}</span>
            <span>減少浪費 {oneDecimal(row.foodKg)} kg・減少碳排 {oneDecimal(row.co2Kg)} kg</span>
          </div>
        ))}
      </section>
    </div>
  );
});

function ReportsTab({ orders, products, daily, stores, loading, currentStoreId, currentStoreName }: {
  orders: Order[]; products: Product[];
  daily: DailyListing[];
  stores: Store[];
  loading?: boolean;
  currentStoreId: string; currentStoreName: string;
}) {
  // 數據報表預設隨頂部目前門市；另可切換全部分店一起看，不再另選一家分店。
  const [scope, setScope] = useState<ReportScope>('current');
  const storeFilter: 'all' | string = scope === 'all' ? 'all' : (currentStoreId || 'all');
  const [dateKey, setDateKey] = useState(() => taipeiDateStr());
  useEffect(() => {
    const now = Date.now();
    const taipeiNow = new Date(now + 8 * 3600000);
    const nextMidnight = Date.UTC(
      taipeiNow.getUTCFullYear(), taipeiNow.getUTCMonth(), taipeiNow.getUTCDate() + 1) - 8 * 3600000;
    const timer = setTimeout(() => setDateKey(taipeiDateStr()), Math.max(1000, nextMidnight - now + 1000));
    return () => clearTimeout(timer);
  }, [dateKey]);

  const report = useMemo(
    () => buildReportData(orders, products, daily, stores),
    // dateKey 讓跨午夜後今日/本月/近7/30日自動換日
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orders, products, daily, stores, dateKey]);
  const agg = report.getAgg(storeFilter);
  const storeLabel = scope === 'all' ? '全部分店' : currentStoreName;

  if (loading && daily.length === 0 && orders.length === 0) {
    return (
      <>
        <h2 className="admin-title">數據報表・{storeLabel}</h2>
        <LoadingSkeleton rows={3} label="報表載入中" />
      </>
    );
  }
  return (
    <>
      <h2 className="admin-title">數據報表・{storeLabel}</h2>
      <BossDashboard
        agg={agg}
        storeLabel={storeLabel}
        rankingTop={report.monthRankingTop}
        rankingAll={report.monthRankingAll}
        storeFilter={storeFilter}
        scope={scope}
        setScope={setScope}
        currentStoreName={currentStoreName}
        getLeftover={report.getLeftover}
        getCategoryAdvice={report.getCategoryAdvice}
        scrapRankingTop={report.scrapRankingTop}
        scrapRankingAll={report.scrapRankingAll}
      />
      <TodayHighlights
        todayAvg={agg.todayOrderCount ? Math.round(agg.todayOrderTotal / agg.todayOrderCount) : 0}
        todaySaved={agg.todaySaved}
        completed={agg.completedOrders} validOrders={agg.validOrders}
        hot={agg.hotProduct}
      />
      <DeferredReportSection minHeight={360}>
        <RevenueSection agg={agg} />
      </DeferredReportSection>
      <DeferredReportSection minHeight={620}>
        <RangeSurplusReport
          data={report.getRange(storeFilter)}
          storeFilter={storeFilter} loading={loading}
        />
      </DeferredReportSection>
      <DeferredReportSection minHeight={360}>
        <ComparisonSection categoryRows={report.getCategoryRows(storeFilter)} storeRows={report.getComparison(storeFilter)} />
      </DeferredReportSection>
    </>
  );
}

/**
 * 近7日/近30日趨勢＋剩食區：兩組數據已在 buildReportData 預先算好，
 * 切換只換已算好的數據，不重新查詢、不重算整頁報表。
 */
const RangeSurplusReport = memo(function RangeSurplusReport({ data, storeFilter, loading }: {
  data: RangeReportData;
  storeFilter: 'all' | string;
  loading?: boolean;
}) {
  const [range, setRange] = useState<7 | 30>(7);
  const { totalListed, totalSold, sellRate, surplusStores, surplusCategories } = data.byRange[range];

  return (
    <>
      <section className="card" style={{ marginTop: 16 }}>
        <ListedSoldTrend daily={[]} storeId={storeFilter} days={range} onDays={setRange}
          loading={loading} rowsByDays={data.trendRows} />
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <h3>近 {range} 天剩食</h3>
        <p className="muted">跟著上方報表範圍</p>
        {loading && totalListed === 0 && totalSold === 0 ? <LoadingSkeleton rows={2} label="剩食數據載入中" /> : (
          <>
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
            {surplusStores.map((row) => (
              <div key={row.id} className="surplus-row">
                <span className="surplus-name">{row.name}</span>
                <span className="surplus-track">
                  <span className="surplus-fill" style={{ width: `${row.listed ? (row.sold / row.listed) * 100 : 0}%` }} />
                </span>
                <span className="surplus-nums">上架 {row.listed}・賣出 {row.sold}・剩下 {row.left}</span>
                <span className="surplus-suggest">{row.suggest > 0 ? <>下次建議上架 <strong>{row.suggest} 份/天</strong></> : <strong>少進貨・先消化庫存</strong>}</span>
              </div>
            ))}
            <h4 className="surplus-sub">各分類</h4>
            {surplusCategories.map((row) => (
              <div key={row.name} className="surplus-row">
                <span className="surplus-name">{row.name}</span>
                <span className="surplus-track">
                  <span className="surplus-fill" style={{ width: `${row.sold + row.stock ? (row.sold / (row.sold + row.stock)) * 100 : 0}%` }} />
                </span>
                <span className="surplus-nums">賣出 {row.sold}・現在還剩 {row.stock}</span>
                <span className="surplus-suggest">{row.suggest > 0 ? <>下次建議上架 <strong>{row.suggest} 份/天</strong></> : <strong>少進貨・先消化庫存</strong>}</span>
              </div>
            ))}
          </>
        )}
      </section>
    </>
  );
});


type StickyStoreRow = {
  storeId: string; name: string; city: string; address: string;
  customerCount: number; repeatCount: number; completedOrders: number; repeatRate: number;
};
/** 哪家店客人最黏「查看全部」：全部有數據分店依同店回購率排行，可搜尋分店／縣市／地址。 */
const StickyStoresModal = memo(function StickyStoresModal({ rows, onClose }: {
  rows: StickyStoreRow[]; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(50);
  useBodyScrollLock(true);
  useEffect(() => { setVisibleCount(50); }, [query]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => !q
      || `${row.name} ${row.city} ${row.address}`.toLowerCase().includes(q));
  }, [rows, query]);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal report-list-modal" role="dialog" aria-modal="true"
        aria-label="哪家店客人最黏全部排名" onClick={(e) => e.stopPropagation()}>
        <button className="close-x" aria-label="關閉" onClick={onClose}>✕</button>
        <h2>🏪 哪家店客人最黏</h2>
        <p className="muted">全部 {rows.length} 家有數據分店・依同店回購率排・至少 3 位客人才排行</p>
        <div className="report-list-tools">
          <input placeholder="搜尋分店、縣市或地址…" value={query}
            onChange={(e) => setQuery(e.target.value)} aria-label="搜尋分店" />
        </div>
        <div className="report-list">
          {filtered.slice(0, visibleCount).map((row) => {
            const rank = rows.indexOf(row) + 1;
            return (
              <div key={row.storeId} className="report-list-row">
                <span className="boss-rank-no">{rank}</span>
                <span className="boss-rank-main">
                  <span className="boss-rank-label">
                    <strong>{row.name}</strong><span>同店回購率 {row.repeatRate}%</span>
                  </span>
                  <span className="boss-rank-track">
                    <span style={{ width: `${Math.min(100, row.repeatRate)}%` }} />
                  </span>
                  <small className="muted">
                    回購 {row.repeatCount}/{row.customerCount} 人・完成 {row.completedOrders} 筆
                    {[row.city, row.address].filter(Boolean).length
                      ? `・${[row.city, row.address].filter(Boolean).join(' ')}` : ''}
                  </small>
                </span>
              </div>
            );
          })}
          {filtered.length === 0 && <p className="muted">找不到分店。</p>}
        </div>
        {visibleCount < filtered.length && (
          <button className="ghost report-more-btn" onClick={() => setVisibleCount((n) => n + 50)}>
            顯示更多（還有 {filtered.length - visibleCount} 家）
          </button>
        )}
      </div>
    </div>
  );
});

function ConsumersTab({ orders, products, stores, currentStoreId, currentStoreName }: {
  orders: Order[]; products: Product[]; stores: Store[];
  currentStoreId: string; currentStoreName: string;
}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'portions' | 'saved' | 'recent'>('portions');
  // 跟數據報表一致：預設隨頂部目前門市，只用切換鈕改看全部分店一起看；
  // 不再另選一家分店，避免目前門市與查看範圍兩個選擇器衝突。
  const [scope, setScope] = useState<ReportScope>('current');
  const storeFilter: 'all' | string = scope === 'all' ? 'all' : (currentStoreId || 'all');
  const [stickyModalOpen, setStickyModalOpen] = useState(false);
  const scopedOrders = useMemo(
    () => storeFilter === 'all' ? orders : orders.filter((o) => o.store_id === storeFilter),
    [orders, storeFilter]);
  const scopeLabel = scope === 'all' ? '全部分店' : currentStoreName;

  const insight = useMemo(() => {
    const now = Date.now();
    const dayMs = 86400000;
    const recentStart = now - 30 * dayMs;
    const productById = new Map(products.map((x) => [x.id, x]));
    const storeById = new Map(stores.map((x) => [x.id, x]));
    const customerKey = (o: Order) => o.customer_id || `name:${o.customer_name || '消費者'}`;
    const orderTime = (o: Order) => new Date(o.completed_at ?? o.created_at).getTime();

    type CustomerAgg = {
      key: string; name: string; orders: Order[]; completed: Order[];
      firstCompletedAt: number; lastCompletedAt: number; lastOrderAt: number;
      hasActiveOrder: boolean; storeCounts: Map<string, number>;
    };
    const customers = new Map<string, CustomerAgg>();
    for (const o of scopedOrders) {
      const key = customerKey(o);
      const cur = customers.get(key) ?? {
        key, name: o.customer_name || '消費者', orders: [], completed: [],
        firstCompletedAt: Number.POSITIVE_INFINITY, lastCompletedAt: 0, lastOrderAt: 0,
        hasActiveOrder: false, storeCounts: new Map<string, number>(),
      };
      cur.orders.push(o);
      cur.lastOrderAt = Math.max(cur.lastOrderAt, new Date(o.created_at).getTime() || 0);
      if (isActiveOrder(o.status)) cur.hasActiveOrder = true;
      if (o.status === 'completed') {
        const at = orderTime(o);
        cur.completed.push(o);
        if (Number.isFinite(at)) {
          cur.firstCompletedAt = Math.min(cur.firstCompletedAt, at);
          cur.lastCompletedAt = Math.max(cur.lastCompletedAt, at);
        }
        cur.storeCounts.set(o.store_id, (cur.storeCounts.get(o.store_id) ?? 0) + 1);
      }
      customers.set(key, cur);
    }

    const ranking = [...customers.values()].map((c) => {
      const impact = impactFromOrders(c.orders);
      const done = c.completed.length;
      const saved = c.orders.filter((o) => o.status !== 'cancelled')
        .reduce((sum, o) => sum + (o.order_items ?? []).reduce((t, it) => {
          const prod = productById.get(it.product_id ?? '');
          return t + (prod ? Math.max(0, prod.original_price - it.price) * it.qty : 0);
        }, 0), 0);
      const spent = c.orders.filter((o) => o.status !== 'cancelled')
        .reduce((sum, o) => sum + o.total, 0);
      const recent = c.orders.reduce((m, o) => (o.created_at > m ? o.created_at : m), '');
      const favoriteStoreId = [...c.storeCounts.entries()]
        .sort((a, b) => b[1] - a[1])[0]?.[0];
      return {
        ...c, done, saved, spent, recent, favoriteStoreId, ...impact,
        rate: c.orders.length ? Math.round((done / c.orders.length) * 100) : 0,
      };
    });

    const buyers = ranking.filter((r) => r.done > 0);
    const repeatBuyers = buyers.filter((r) => r.done >= 2);
    const active30 = buyers.filter((r) => r.lastCompletedAt >= recentStart);
    const newCustomers = active30.filter((r) => r.firstCompletedAt >= recentStart);
    const returningCustomers = active30.filter((r) => r.firstCompletedAt < recentStart);

    // 分店黏著：同一位客人在同一家店完成取貨 2 次以上，才算這家店的回購客。
    const storeCustomers = new Map<string, Map<string, number>>();
    const storeCompletedOrders = new Map<string, number>();
    for (const o of orders) {
      if (o.status !== 'completed') continue;
      const byCustomer = storeCustomers.get(o.store_id) ?? new Map<string, number>();
      const key = customerKey(o);
      byCustomer.set(key, (byCustomer.get(key) ?? 0) + 1);
      storeCustomers.set(o.store_id, byCustomer);
      storeCompletedOrders.set(o.store_id, (storeCompletedOrders.get(o.store_id) ?? 0) + 1);
    }
    const stickyStoresAll = [...storeCustomers.entries()]
      .map(([storeId, byCustomer]) => {
        const customerCount = byCustomer.size;
        const repeatCount = [...byCustomer.values()].filter((n) => n >= 2).length;
        const store = storeById.get(storeId);
        return {
          storeId,
          name: storeShortName(store?.name) || '門市',
          city: store?.city ?? '',
          address: store?.address ?? '',
          customerCount,
          repeatCount,
          completedOrders: storeCompletedOrders.get(storeId) ?? 0,
          repeatRate: customerCount ? Math.round((repeatCount / customerCount) * 100) : 0,
        };
      })
      // 客人太少時 1/1=100% 會誤導；排行至少要有 3 位客人。
      .filter((r) => r.customerCount >= 3)
      .sort((a, b) => b.repeatRate - a.repeatRate || b.repeatCount - a.repeatCount
        || b.customerCount - a.customerCount || b.completedOrders - a.completedOrders);
    const stickyStores = stickyStoresAll.slice(0, 5);

    // 快流失：以前至少完成 3 次、已 14 天沒完成取貨，且目前沒有進行中訂單。
    const churnRisk = buyers
      .filter((r) => r.done >= 3 && !r.hasActiveOrder
        && r.lastCompletedAt > 0 && now - r.lastCompletedAt >= 14 * dayMs
        && now - r.lastOrderAt >= 14 * dayMs)
      .map((r) => ({
        ...r,
        daysAway: Math.floor((now - r.lastCompletedAt) / dayMs),
        favoriteStoreName: storeShortName(storeById.get(r.favoriteStoreId ?? '')?.name),
      }))
      .sort((a, b) => b.daysAway - a.daysAway || b.done - a.done);

    return {
      ranking,
      buyers,
      repeatRate: buyers.length ? Math.round((repeatBuyers.length / buyers.length) * 100) : 0,
      repeatBuyers: repeatBuyers.length,
      active30: active30.length,
      newCustomers: newCustomers.length,
      returningCustomers: returningCustomers.length,
      returningShare: active30.length
        ? Math.round((returningCustomers.length / active30.length) * 100) : 0,
      stickyStores,
      stickyStoresAll,
      churnRisk,
    };
  }, [orders, scopedOrders, products, stores]);

  const { ranking } = insight;
  const sorted = [...ranking].sort((a, b) =>
    sort === 'saved' ? b.saved - a.saved
    : sort === 'recent' ? b.recent.localeCompare(a.recent)
    : b.portions - a.portions);
  const filtered = sorted.filter((r) => r.name.includes(query));
  const completed = scopedOrders.filter((o) => o.status === 'completed').length;
  const validOrders = scopedOrders.filter((o) => o.status !== 'cancelled').length;
  const totalSaved = ranking.reduce((s, r) => s + r.saved, 0);
  const maxPortions = Math.max(1, ...ranking.map((r) => r.portions));
  const newShare = insight.active30 ? 100 - insight.returningShare : 0;

  return (
    <>
      <h2 className="admin-title">消費者惜食・{scopeLabel}</h2>
      <div className="boss-store-filter page-scope-filter consumer-scope-filter">
        <span>消費者範圍</span>
        <span className="trend-toggle report-scope-toggle" role="group" aria-label="選擇消費者惜食範圍">
          <button type="button" className={`trend-btn ${scope === 'current' ? 'on' : ''}`}
            aria-pressed={scope === 'current'} onClick={() => setScope('current')}>
            目前門市・{currentStoreName}
          </button>
          <button type="button" className={`trend-btn ${scope === 'all' ? 'on' : ''}`}
            aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
            全部分店一起看
          </button>
        </span>
        <small>{scope === 'current'
          ? `目前查看：${currentStoreName}；下方分店黏著排行固定全部分店比較`
          : `目前查看：全部分店；切回目前門市只看${currentStoreName}，分店黏著排行固定全部分店比較`}</small>
      </div>
      <p className="consumer-insight-sub">{scopeLabel}・客人有沒有回來</p>

      <section className="card consumer-retention" aria-label="回購與新客熟客">
        <div className="consumer-section-head">
          <h3>🔁 客人回來了嗎</h3>
          <span className="badge">近 30 日</span>
        </div>
        <div className="consumer-retention-main">
          <div className="consumer-donut" role="img"
            aria-label={`回購率 ${insight.repeatRate}%，${insight.repeatBuyers} 位客人買過 2 次以上`}
            style={{ background: `conic-gradient(var(--leaf) 0 ${insight.repeatRate}%, var(--surface-alt) ${insight.repeatRate}% 100%)` }}>
            <div><strong>{insight.repeatRate}%</strong><span>回購率</span></div>
          </div>
          <div className="consumer-retention-metrics">
            <div><span>新客</span><strong>{insight.newCustomers} 人</strong></div>
            <div><span>熟客</span><strong>{insight.returningCustomers} 人</strong></div>
            <div><span>熟客占比</span><strong>{insight.returningShare}%</strong></div>
            <div><span>近 30 日客人</span><strong>{insight.active30} 人</strong></div>
          </div>
        </div>
        <div className="consumer-mix" aria-label={`新客 ${newShare}%，熟客 ${insight.returningShare}%`}>
          <span className="consumer-mix-new" style={{ width: `${newShare}%` }} />
          <span className="consumer-mix-returning" style={{ width: `${insight.returningShare}%` }} />
        </div>
        <div className="consumer-mix-legend">
          <span><i className="new" />新客 {newShare}%</span>
          <span><i className="returning" />熟客 {insight.returningShare}%</span>
        </div>
        <p className="consumer-definition">
          回購率＝完成取貨 2 次以上客人占比；熟客＝30 天前買過、近 30 日又回來。
        </p>
      </section>

      <div className="consumer-insight-grid">
        <section className="card consumer-insight-card" aria-label="分店客人黏著排行">
          <div className="consumer-section-head">
            <h3>🏪 哪家店客人最黏</h3>
            {insight.stickyStoresAll.length > 0 ? (
              <button type="button" className="ghost consumer-view-all"
                onClick={() => setStickyModalOpen(true)}>
                查看全部 {insight.stickyStoresAll.length} 家
              </button>
            ) : (
              <span className="muted">全部分店比較・同店回購率</span>
            )}
          </div>
          {insight.stickyStores.length === 0 ? (
            <p className="consumer-empty">客人還太少，累積後再排行。</p>
          ) : (
            <ol className="consumer-store-rank">
              {insight.stickyStores.map((r, i) => (
                <li key={r.storeId}>
                  <span className={`consumer-rank-no ${i === 0 ? 'top' : ''}`}>{i + 1}</span>
                  <div className="consumer-store-main">
                    <div className="spread">
                      <strong>{r.name}</strong>
                      <strong className="consumer-rate">{r.repeatRate}%</strong>
                    </div>
                    <div className="cat-bar-track" aria-hidden="true">
                      <span className="cat-bar-fill" style={{ width: `${r.repeatRate}%` }} />
                    </div>
                    <span className="muted">回購 {r.repeatCount}/{r.customerCount} 人・完成 {r.completedOrders} 筆</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
          <p className="consumer-definition">全部分店比較・同店回購率；至少 3 位客人的分店才排行，避免 1 人就 100%。</p>
        </section>

        <section className="card consumer-insight-card" aria-label="快流失提醒">
          <div className="consumer-section-head">
            <h3>⏰ 快流失提醒</h3>
            <span className={`badge ${insight.churnRisk.length ? 'warn' : ''}`}>
              {insight.churnRisk.length} 人
            </span>
          </div>
          {insight.churnRisk.length === 0 ? (
            <p className="consumer-empty">目前沒有快流失的常客。</p>
          ) : (
            <ul className="consumer-churn-list">
              {insight.churnRisk.slice(0, 5).map((r) => (
                <li key={r.key}>
                  <span className="rank-avatar consumer-churn-avatar">{r.name.slice(0, 1)}</span>
                  <div className="consumer-churn-main">
                    <strong>{r.name}</strong>
                    <span className="muted">
                      {r.daysAway} 天沒來・買過 {r.done} 次
                      {r.favoriteStoreName ? `・常去${r.favoriteStoreName}` : ''}
                    </span>
                  </div>
                  <span className={`badge ${r.daysAway >= 30 ? 'warn' : 'amber'}`}>
                    {r.daysAway >= 30 ? '送優惠' : '推提醒'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="consumer-definition">
            完成 3 次以上、14 天沒來才提醒；30 天以上建議送優惠。
            {insight.churnRisk.length > 5 ? `另有 ${insight.churnRisk.length - 5} 人。` : ''}
          </p>
        </section>
      </div>

      <StatTiles cols={3} tiles={[
        { label: '參加人數', value: `${ranking.length} 人` },
        { label: '共省下', value: nt(totalSaved), tone: 'sun' },
        { label: '完成取貨比例', value: `${validOrders ? Math.round((completed / validOrders) * 100) : 0}%`, sub: `${completed} 筆完成` },
      ]} />

      <div className="consumer-ranking-head">
        <h3>惜食排行</h3>
        <span className="muted">{scopeLabel}</span>
      </div>
      <div className="row consumer-ranking-tools">
        <input style={{ flex: 2 }} placeholder="搜尋消費者" value={query}
          onChange={(e) => setQuery(e.target.value)} />
        <select style={{ flex: 1 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="portions">份數優先</option>
          <option value="saved">省下優先</option>
          <option value="recent">最近訂單</option>
        </select>
      </div>

      <div className="rank-list">
        {filtered.map((r, i) => (
          <article key={r.key} className="card rank-card">
            <div className="rank-head">
              <span className={`rank-avatar ${i === 0 && sort === 'portions' ? 'champion' : ''}`}>
                {r.name.slice(0, 1)}
              </span>
              <div className="rank-name">
                <strong>{r.name}</strong>
                {i === 0 && sort === 'portions' && <span className="badge warn">惜食冠軍</span>}
                <div className="muted">完成 {r.done}/{r.orders.length} 筆・{r.rate}%</div>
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
        {filtered.length === 0 && <p className="muted">沒有符合的消費者。</p>}
      </div>
      {stickyModalOpen && (
        <StickyStoresModal rows={insight.stickyStoresAll}
          onClose={() => setStickyModalOpen(false)} />
      )}
    </>
  );
}
