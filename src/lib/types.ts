export type Role = 'customer' | 'merchant';

/** 報廢處理方式：丟掉、給員工、捐社福；三種都列入報廢成本。 */
export type DisposalMethod = 'discard' | 'staff' | 'welfare';
export const DISPOSAL_OPTIONS: { value: DisposalMethod; label: string; icon: string; hint: string }[] = [
  { value: 'discard', label: '丟掉', icon: 'trash', hint: '直接丟棄' },
  { value: 'staff', label: '員工', icon: 'chef', hint: '給門市員工' },
  { value: 'welfare', label: '社福', icon: 'hands', hint: '捐社福機構' },
];
export function normalizeDisposalMethod(v?: string | null): DisposalMethod | null {
  if (v === 'discard' || v === 'scrap') return 'discard';
  if (v === 'staff' || v === 'welfare') return v;
  return null;
}
export function disposalLabel(v?: string | null): string {
  const m = normalizeDisposalMethod(v);
  return DISPOSAL_OPTIONS.find((o) => o.value === m)?.label ?? '丟掉';
}

export interface Profile {
  id: string;
  role: Role;
  name: string;
  phone: string;
  store_id: string | null;
}

export interface Store {
  id: string;
  name: string;
  address: string;
  city?: string | null; // 縣市（門市搜尋篩選用；舊資料可由地址推導）
  latitude?: number | null; // 門市精確座標（有資料時附近排序優先使用）
  longitude?: number | null;
  closing_time: string; // "22:00:00"
}

export interface Product {
  id: string;
  store_id: string;
  name: string;
  category: string;
  description: string;
  original_price: number;
  rescue_price: number;
  stock: number;
  sold_count: number;
  is_on_shelf: boolean;
  expires_at: string | null; // 保存時限；null = 今日打烊前（舊資料預設）
  ingredients?: string | null; // 成分（舊資料可能沒有，前端依分類給預設提示）
  allergens?: string | null; // 過敏原
  calories?: number | null; // 熱量 kcal（估算）
  disposal_status?: DisposalMethod | 'scrap' | null; // 報廢處理：丟掉／員工／社福（scrap 為舊資料）
  disposal_qty?: number | null; // 報廢記錄份數
  disposed_at?: string | null; // 報廢記錄時間
  disposal_reason?: string | null; // 報廢原因
  disposal_cost?: number | null; // 報廢成本快照（原價×份數；三種處理都計入）
  created_at: string;
}

// 'preparing' 為舊版狀態（剩食不用現做，已取消此狀態）；舊訂單仍可能有此值，顯示與邏輯一律當 'ready'（可取貨）
export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'completed' | 'cancelled';

/** 舊版 preparing 訂單相容：有效狀態一律視為 ready */
export function effectiveStatus(status: OrderStatus): Exclude<OrderStatus, 'preparing'> {
  return status === 'preparing' ? 'ready' : status;
}
/** 處理中（尚未取貨/取消）訂單，含舊版 preparing */
export function isActiveOrder(status: OrderStatus): boolean {
  return status === 'pending' || status === 'preparing' || status === 'ready';
}

/** 付款方式（行動支付為課堂示範，未串接真實金流扣款） */
export type PaymentMethod = 'line_pay' | 'pxpay_plus' | 'jkopay' | 'pay_at_store';
/** 含舊訂單的歷史值（apple_pay/jko_pay/onsite）容錯顯示，不會壞掉 */
export const PAYMENT_LABEL: Record<string, string> = {
  line_pay: 'LINE Pay',
  pxpay_plus: '全支付',
  jkopay: '街口支付',
  pay_at_store: '現場支付',
  apple_pay: 'Apple Pay',
  jko_pay: '街口支付',
  onsite: '現場支付',
};
export function paymentLabel(method?: string | null): string {
  return (method && PAYMENT_LABEL[method]) || '現場支付';
}
export function isOnlinePayment(method?: string | null): boolean {
  return method === 'line_pay' || method === 'pxpay_plus' || method === 'jkopay';
}
/** 付款狀態文字：行動支付線上完成（示範）；現場支付取餐時付款 */
export function paymentStatusLabel(method?: string | null, status?: string | null): string {
  if (status === 'demo_paid') return '已線上付款（示範）';
  if (status === 'pay_at_store') return '取餐時付款';
  if (!method || method === 'pay_at_store' || method === 'onsite') return '取餐時付款';
  return '已線上付款（示範）';
}

export interface OrderItem {
  id: string;
  order_id: string;
  product_id: string | null;
  name_snapshot: string;
  category_snapshot: string;
  price: number;
  qty: number;
  expires_at_snapshot?: string | null; // 下單當下保存期限（舊訂單可能沒有）
  pickup_start_at?: string | null; // 舊版分段取餐窗快照（相容保留）
  pickup_end_at?: string | null;
}

export interface Order {
  id: string;
  order_no: string;
  customer_id: string | null;
  customer_name: string;
  store_id: string;
  status: OrderStatus;
  total: number; // 折價後實付金額
  discount_amount?: number | null; // 折價券折抵金額
  coupon_id?: string | null;
  points_earned?: number | null; // 完成取貨後獲得的點數
  payment_method?: string | null; // 付款方式（舊訂單可能沒有）
  payment_status?: string | null; // demo_paid=示範付款 / pay_at_store=取餐時付款
  pickup_code: string; // 只編進 QR 驗證內容，消費者畫面不顯示數字
  pickup_at?: string | null; // 客人選定的取餐時間（打烊前 5 小時–打烊前 1 小時，且不晚於保存期限）
  pickup_start_at?: string | null; // 相容欄位：新版與 pickup_at 相同；舊訂單為分段取餐窗
  pickup_end_at?: string | null;
  note?: string | null; // 客人備註（給門市的話）
  created_at: string;
  completed_at: string | null;
  cancelled_by?: 'customer' | 'merchant' | null; // 誰取消（舊訂單可能沒有，不推測）
  cancelled_at?: string | null;
  cancellation_reason?: string | null; // 店家取消原因（必填並通知消費者）
  refund_status?: string | null; // refund_to_original=退款退回原付款管道
  order_items?: OrderItem[];
}

export interface DailyListing {
  id: string;
  store_id: string;
  listing_date: string;
  listed_count: number;
  sold_count: number;
}

export interface PlatformStats {
  month_portions: number;
  month_food_kg: number;
  month_co2_kg: number;
  total_portions: number;
}

// 飲品現做、不列入剩食；咖啡飲品係數/成分僅保留給歷史訂單顯示。
export const CATEGORIES = ['麵包糕點', '輕食三明治', '甜點蛋糕', '盲包'] as const;

// 每個分類一份惜食的估算值（報告中請標註為估算值並附來源）
export const COEFFICIENTS: Record<string, { foodKg: number; co2Kg: number }> = {
  '麵包糕點': { foodKg: 0.18, co2Kg: 0.45 },
  '輕食三明治': { foodKg: 0.25, co2Kg: 0.65 },
  '甜點蛋糕': { foodKg: 0.15, co2Kg: 0.4 },
  '咖啡飲品': { foodKg: 0.35, co2Kg: 0.3 },
  '盲包': { foodKg: 0.3, co2Kg: 0.6 },
};
export const DEFAULT_COEF = { foodKg: 0.2, co2Kg: 0.5 };
// 一棵樹一年約吸收 12 kg CO2（估算）
export const CO2_PER_TREE_YEAR = 12;

export const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: '待確認',
  preparing: '可取貨', // 舊狀態相容顯示
  ready: '可取貨',
  completed: '已完成',
  cancelled: '已取消',
};

export interface Coupon {
  id: string;
  customer_id: string;
  title: string;
  amount: number;
  status: 'available' | 'used' | 'expired';
  created_at: string;
  expires_at: string | null;
  used_at: string | null;
  used_order_id: string | null;
}

/** 集點規則：完成取貨每 1 份得 10 點（後端 RPC 需一致） */
export const POINTS_PER_PORTION = 10;
export const POINTS_PER_COUPON = 50;
export const COUPON_AMOUNT = 20;
/** 兌換階梯：點數換越多、每點價值略高（後端 redeem_coupon 需一致） */
export const REDEEM_OPTIONS = [
  { points: 50, amount: 20 },
  { points: 100, amount: 45 },
  { points: 200, amount: 100 },
] as const;
/** 等級：依「累計獲得點數」判定（換券扣的是可用點數，不影響等級） */
export const POINTS_LEVELS = [
  { at: 0, name: '種子', icon: 'seed' },
  { at: 200, name: '幼苗', icon: 'sapling' },
  { at: 600, name: '小樹', icon: 'tree' },
  { at: 1500, name: '大樹', icon: 'bigtree' },
] as const;

export interface PointsTransaction {
  id: string;
  customer_id: string;
  delta: number; // 入帳為正、扣點為負
  balance_after: number; // 這筆交易完成當下的可用點數餘額
  source_type: 'order' | 'coupon' | 'task' | 'opening' | 'adjustment';
  source_id: string | null; // order/coupon UUID，或 task_key:week_key
  created_at: string;
}

export interface TaskClaim {
  customer_id: string;
  task_key: string;
  week_key: string; // 台北週一日期 YYYY-MM-DD
  points: number;
  claimed_at: string;
}

/** 商品沒填成分/過敏原時的分類預設提示（避免詳情空白；正式標示以店家填寫為準） */
export const CATEGORY_FOOD_INFO: Record<string, { ingredients: string; allergens: string; calories: number }> = {
  '麵包糕點': { ingredients: '麵粉、奶油、雞蛋、牛奶、糖、酵母', allergens: '麩質、蛋、奶', calories: 320 },
  '輕食三明治': { ingredients: '吐司或貝果、火腿或雞肉、起司、生菜、番茄、美乃滋', allergens: '麩質、蛋、奶、大豆', calories: 420 },
  '甜點蛋糕': { ingredients: '麵粉、雞蛋、奶油、牛奶、糖、可可或焦糖', allergens: '麩質、蛋、奶', calories: 350 },
  '咖啡飲品': { ingredients: '咖啡豆、水（拿鐵另含牛奶）', allergens: '奶（拿鐵）；美式無常見過敏原', calories: 120 },
  '盲包': { ingredients: '隨機組合當日剩餘麵包、甜點或輕食，內容以取餐時為準', allergens: '可能含麩質、蛋、奶、堅果，過敏者請先詢問店員', calories: 550 },
};
export const DEFAULT_FOOD_INFO = { ingredients: '成分請洽店員確認', allergens: '過敏原請洽店員確認', calories: 300 };
