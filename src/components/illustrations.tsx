import { memo } from 'react';

/**
 * 商品圖片：每一分類一張統一的寫實食物攝影風格圖片（public/images/），同分類商品共用同一張圖，
 * 店家上架選分類即可預覽消費者看到的圖。全站無 emoji 當食物圖。
 */
const CATEGORY_IMAGE: Record<string, string> = {
  '麵包糕點': '/images/category-bakery.webp',
  '輕食三明治': '/images/category-sandwich.webp',
  '甜點蛋糕': '/images/category-dessert.webp',
  '盲包': '/images/category-blindbag.webp',
};

export function categoryImageSrc(category: string): string {
  return CATEGORY_IMAGE[category] ?? CATEGORY_IMAGE['麵包糕點'];
}

/** 商品圖片：同分類統一圖片，依分類對應（不看商品名） */
export const ProductIllustration = memo(function ProductIllustration({ category, name }: { category: string; name?: string }) {
  return (
    <img
      className="category-img"
      src={categoryImageSrc(category)}
      alt={name ? `${name}（${category}）` : category}
      loading="lazy"
      decoding="async"
      width={1200}
      height={800}
    />
  );
});

/** 頁首可愛手繪插圖：微笑可頌＋葉子＋星星，歪歪的手繪線條增加人味 */
export function HeroIllustration() {
  return (
    <svg viewBox="0 0 160 110" role="img" aria-label="微笑可頌手繪插圖" className="hero-doodle">
      <path d="M28 72 Q18 52 38 42 Q44 28 62 34 Q76 22 90 34 Q110 28 116 44 Q134 52 126 72 Q118 88 96 84 L58 84 Q36 88 28 72Z" fill="#e8a15c" stroke="#3d2716" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M52 40 Q48 58 54 78 M78 34 Q74 56 78 82 M102 40 Q106 58 100 78" fill="none" stroke="#b96a32" strokeWidth="3" strokeLinecap="round" />
      <circle cx="68" cy="60" r="3.2" fill="#3d2716" />
      <circle cx="90" cy="60" r="3.2" fill="#3d2716" />
      <path d="M72 68 Q79 74 86 68" fill="none" stroke="#3d2716" strokeWidth="3" strokeLinecap="round" />
      <circle cx="58" cy="68" r="5" fill="#f2b8a0" opacity=".8" />
      <circle cx="100" cy="68" r="5" fill="#f2b8a0" opacity=".8" />
      <path d="M126 26 Q138 14 148 18 Q146 32 132 34 Q124 32 126 26Z" fill="#8fae7d" stroke="#3d2716" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M128 32 Q138 24 146 20" fill="none" stroke="#3d2716" strokeWidth="2" strokeLinecap="round" />
      <path d="M18 26 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5Z" fill="#f4c95d" stroke="#3d2716" strokeWidth="2" strokeLinejoin="round" />
      <path d="M138 62 q4 -6 8 0 q-4 6 -8 0Z" fill="#f4c95d" stroke="#3d2716" strokeWidth="2" strokeLinejoin="round" />
      <path d="M24 92 q10 -5 20 0 q10 5 20 0 q10 -5 20 0 q10 5 20 0 q10 -5 20 0" fill="none" stroke="#fff8ec" strokeWidth="3" strokeLinecap="round" opacity=".85" />
    </svg>
  );
}

/* 線性小圖示（2px 圓角描邊，與原型相同風格） */
const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export function LeafIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-4px' }}>
      <path d="M5 19 Q4 8 14 4 Q20 2 21 3 Q21 14 14 18 Q9 21 5 19Z" {...line} />
      <path d="M5 19 Q10 12 17 7" {...line} />
    </svg>
  );
}

export function GlobeIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-4px' }}>
      <circle cx="12" cy="12" r="9" {...line} />
      <path d="M3.5 9h17M3.5 15h17M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" {...line} />
    </svg>
  );
}

export function TreeIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-4px' }}>
      <path d="M12 3 L17 10 L14.5 10 L18.5 16 L5.5 16 L9.5 10 L7 10Z" {...line} />
      <path d="M12 16v5" {...line} />
    </svg>
  );
}

export function BoltIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-3px', marginRight: 6 }}>
      <path d="M13 2 L4.5 13.5 L11 13.5 L9.5 22 L19 10 L12.5 10Z" {...line} />
    </svg>
  );
}

export function CartIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 4h2.5l2.2 11.2a1.8 1.8 0 0 0 1.8 1.5h8.9a1.8 1.8 0 0 0 1.8-1.4L21.5 8H6" {...line} />
      <circle cx="10" cy="20.4" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="17.5" cy="20.4" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SearchIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" {...line} />
      <path d="M16 16 L20.5 20.5" {...line} />
    </svg>
  );
}

export function StoreIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 10 L5.5 4.5h13L20 10M4 10a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M5.5 13v7h13v-7M9.5 20v-4.5h5V20" {...line} />
    </svg>
  );
}

export function ClockIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" {...line} />
      <path d="M12 7.5V12l3 2" {...line} />
    </svg>
  );
}

export function BagIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 8h14l-1.2 11a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8L5 8Z" {...line} />
      <path d="M8.5 10.5V6.5a3.5 3.5 0 0 1 7 0v4" {...line} />
    </svg>
  );
}

export function ReceiptIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 3.5h12V21l-2-1.4L14 21l-2-1.4L10 21l-2-1.4L6 21Z" {...line} />
      <path d="M9 8h6M9 12h6" {...line} />
    </svg>
  );
}

export function ChartIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 20V10M10 20V4M16 20v-8M21 20H3" {...line} />
    </svg>
  );
}

export function PeopleIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="9" cy="8.5" r="3.2" {...line} />
      <path d="M3.5 19.5a5.5 5.5 0 0 1 11 0M16 5.8a3.2 3.2 0 0 1 0 5.9M17.5 14.4a5.5 5.5 0 0 1 3 5.1" {...line} />
    </svg>
  );
}

export function HomeIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 11 L12 4l8 7M6.5 9.5V20h11V9.5" {...line} />
    </svg>
  );
}

export function ScaleIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 4v13M6 20h12M12 6H5m7 0h7M5 6l-2.5 6a3.6 3.6 0 0 0 5 0L5 6ZM19 6l-2.5 6a3.6 3.6 0 0 0 5 0L19 6Z" {...line} />
    </svg>
  );
}

export function CloudIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 18.5a4.5 4.5 0 0 1-.6-8.95A6 6 0 0 1 18 8.6 4.2 4.2 0 0 1 17.5 18.5Z" {...line} />
    </svg>
  );
}

export function DocIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-3px', marginRight: 5 }}>
      <path d="M7 3.5h7L19 8v12.5H7Z" {...line} />
      <path d="M14 3.5V8h5M10 13h5M10 16.5h5" {...line} />
    </svg>
  );
}

export function MapPinIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11Z" {...line} />
      <circle cx="12" cy="10" r="2.8" {...line} />
    </svg>
  );
}

export function UserIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="8" r="3.6" {...line} />
      <path d="M5 20a7 7 0 0 1 14 0" {...line} />
    </svg>
  );
}

export function BellIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15Z" {...line} />
      <path d="M10 21a2.2 2.2 0 0 0 4 0" {...line} />
    </svg>
  );
}

export function TicketIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2.5 2.5 0 0 0 0 5v1a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-1a2.5 2.5 0 0 0 0-5Z" {...line} />
      <path d="M14 6v2M14 11v2M14 16v2" {...line} />
    </svg>
  );
}
