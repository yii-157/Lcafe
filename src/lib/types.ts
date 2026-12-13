export type Role = 'customer' | 'merchant';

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
  created_at: string;
}

export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'completed' | 'cancelled';

export interface OrderItem {
  id: string;
  order_id: string;
  product_id: string | null;
  name_snapshot: string;
  category_snapshot: string;
  price: number;
  qty: number;
}

export interface Order {
  id: string;
  order_no: string;
  customer_id: string | null;
  customer_name: string;
  store_id: string;
  status: OrderStatus;
  total: number;
  pickup_code: string;
  created_at: string;
  completed_at: string | null;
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

export const CATEGORIES = ['麵包糕點', '輕食三明治', '甜點蛋糕', '咖啡飲品', '盲包'] as const;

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
  preparing: '準備中',
  ready: '可取貨',
  completed: '已完成',
  cancelled: '已取消',
};
