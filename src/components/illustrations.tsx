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
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: 'block', width: size, height: size, flex: '0 0 auto' }}>
      <path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15Z" fill="#f7c873" stroke="#8a5a3b" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M10 21a2.2 2.2 0 0 0 4 0" fill="none" stroke="#8a5a3b" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="9.8" cy="11" r=".9" fill="#3d2716" />
      <circle cx="14.2" cy="11" r=".9" fill="#3d2716" />
      <path d="M10.5 13.5 Q12 15 13.5 13.5" fill="none" stroke="#3d2716" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="7.9" cy="13.2" r="1.4" fill="#f2a0a0" opacity=".8" />
      <circle cx="16.1" cy="13.2" r="1.4" fill="#f2a0a0" opacity=".8" />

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

/** 可愛手繪小圖示：每種一個不一樣的歪歪線條圖，取代 emoji */
const DOODLES: Record<string, { color: string; body: JSX.Element }> = {
  croissant: { color: '#c96f4a', body: <><path fill="#f2b879" d="M5 15 Q3 10 8 8 Q10 4 14 7 Q19 5 20 10 Q23 13 19 16 Q15 19 10 17 Q6 18 5 15Z" /><path d="M10 8 Q9 12 10 16 M15 7 Q14 12 15 17" /></> },
  sprout: { color: '#4a6b3e', body: <><path d="M12 21 Q12 14 12 10" stroke="#7a4a2b" /><path d="M12 12 Q6 12 5 6 Q11 5 12 10Z" fill="#8fce6e" /><path d="M12 10 Q13 4 19 5 Q18 12 12 12Z" fill="#5fae4e" /><circle cx="8.5" cy="8.5" r="1.2" fill="#fff3cf" stroke="none" /></> },
  bread: { color: '#b7791f', body: <><path fill="#f7d9a0" d="M5 10 Q4 5 9 5 L15 5 Q20 5 19 10 Q21 12 19 14 L19 19 L5 19 L5 14 Q3 12 5 10Z" /><path d="M9 9 l2 2 M13 9 l2 2" /></> },
  basket: { color: '#c96f4a', body: <><path fill="#f2c48d" d="M4 11 L20 11 L18 20 L6 20Z" /><path d="M8 11 Q9 4 12 4 Q15 4 16 11 M8 14 L9 18 M12 14 L12 18 M16 14 L15 18" /></> },
  medal: { color: '#b7791f', body: <><circle fill="#f7d774" cx="12" cy="14" r="5.5" /><path d="M9 10 L6 3 M15 10 L18 3 M10 14 l1.5 1.5 L15 12" /></> },
  crown: { color: '#b7791f', body: <><path fill="#f7d774" d="M4 18 L3 8 L8.5 12 L12 5 L15.5 12 L21 8 L20 18Z" /><path d="M5 21 L19 21" /></> },
  flame: { color: '#c96f4a', body: <path fill="#f49a5c" d="M12 3 Q14 8 17 10 Q20 14 17.5 18 Q15 21 12 21 Q8.5 21 6.5 17.5 Q5 13 8.5 9.5 Q9 12 11 12.5 Q10 7 12 3Z" /> },
  rainbow: { color: '#7a9e7e', body: <><path fill="#bfe3c0" d="M4 19 Q4 7 12 7 Q20 7 20 19" /><path d="M7.5 19 Q7.5 10.5 12 10.5 Q16.5 10.5 16.5 19" /><path d="M3 21 L21 21" /></> },
  receipt: { color: '#8a7460', body: <><path fill="#fff6df" d="M7 3 L17 3 L17 21 L14.5 19 L12 21 L9.5 19 L7 21Z" /><path d="M10 8 L14 8 M10 12 L14 12" /></> },
  pin: { color: '#c96f4a', body: <><path fill="#f2a0a0" d="M12 21 Q5 15 5 10 Q5 4 12 4 Q19 4 19 10 Q19 15 12 21Z" /><circle cx="12" cy="10" r="2.6" /></> },
  trash: { color: '#8a7460', body: <><path fill="#d8cfc4" d="M5 7 L19 7 M9 7 L10 4 L14 4 L15 7 M7 7 L8 20 L16 20 L17 7 M10.5 11 L11 16 M13.5 11 L13 16" /></> },
  chef: { color: '#5b7a4e', body: <><path fill="#fff6df" d="M7 11 Q4 11 4.5 8 Q5 5 8 5.5 Q9 2.5 12 2.5 Q15 2.5 16 5.5 Q19 5 19.5 8 Q20 11 17 11 L17 14 L7 14Z" /><path d="M7 17.5 Q12 20 17 17.5" /></> },
  hands: { color: '#c96f4a', body: <><path fill="#f2c48d" d="M4 12 Q7 8 10 11 L12 13 L14 11 Q17 8 20 12 Q18 18 12 19 Q6 18 4 12Z" /><path d="M12 13 L12 16" /></> },
  seed: { color: '#a8542f', body: <><ellipse fill="#f2c48d" cx="12" cy="14" rx="6" ry="7" /><path fill="#8fce6e" d="M12 8 Q12 4 16 3 Q16.5 7 12 8Z" /><circle cx="10" cy="12" r="1" fill="#3d2716" stroke="none" /><circle cx="14" cy="12" r="1" fill="#3d2716" stroke="none" /><path d="M10.5 14.5 Q12 16 13.5 14.5" stroke="#3d2716" /><circle cx="7.8" cy="14" r="1.5" fill="#f2a0a0" stroke="none" /><circle cx="16.2" cy="14" r="1.5" fill="#f2a0a0" stroke="none" /></> },
  sapling: { color: '#5b7a4e', body: <><path fill="#c98a5a" d="M8 21 L9 15 L15 15 L16 21Z" /><path fill="#a8d98a" d="M12 15 Q5 15 4.5 8 Q10 7 12 12 Q13 5 19 5.5 Q19.5 13 12 15Z" /><circle cx="10" cy="12" r="1" fill="#3d2716" stroke="none" /><circle cx="14" cy="12" r="1" fill="#3d2716" stroke="none" /><path d="M10.5 14.5 Q12 16 13.5 14.5" stroke="#3d2716" /><circle cx="7.8" cy="14" r="1.5" fill="#f2a0a0" stroke="none" /><circle cx="16.2" cy="14" r="1.5" fill="#f2a0a0" stroke="none" /></> },
  tree: { color: '#5b7a4e', body: <><path fill="#c98a5a" d="M11 21 L11 15 L13 15 L13 21Z" /><circle fill="#8fce6e" cx="12" cy="10" r="7" /><circle fill="#f2a0a0" cx="7" cy="7" r="1.6" stroke="none" /><circle fill="#f7d774" cx="17" cy="8" r="1.6" stroke="none" /><circle cx="10" cy="12" r="1" fill="#3d2716" stroke="none" /><circle cx="14" cy="12" r="1" fill="#3d2716" stroke="none" /><path d="M10.5 14.5 Q12 16 13.5 14.5" stroke="#3d2716" /><circle cx="7.8" cy="14" r="1.5" fill="#f2a0a0" stroke="none" /><circle cx="16.2" cy="14" r="1.5" fill="#f2a0a0" stroke="none" /></> },
  bigtree: { color: '#4a6b3e', body: <><path fill="#a8542f" d="M10.5 21 L11 14 L13 14 L13.5 21Z" /><circle fill="#6fbf5e" cx="8" cy="10" r="5" /><circle fill="#8fce6e" cx="16" cy="10" r="5" /><circle fill="#a8d98a" cx="12" cy="7" r="5.5" /><circle fill="#f2a0a0" cx="6" cy="6" r="1.5" stroke="none" /><circle fill="#f7d774" cx="18" cy="6" r="1.5" stroke="none" /><circle cx="10" cy="12" r="1" fill="#3d2716" stroke="none" /><circle cx="14" cy="12" r="1" fill="#3d2716" stroke="none" /><path d="M10.5 14.5 Q12 16 13.5 14.5" stroke="#3d2716" /><circle cx="7.8" cy="14" r="1.5" fill="#f2a0a0" stroke="none" /><circle cx="16.2" cy="14" r="1.5" fill="#f2a0a0" stroke="none" /></> },
  bell: { color: '#5a3a14', body: <><path fill="#f2a93b" d="M6 16 L6 11 Q6 5 12 5 Q18 5 18 11 L18 16 L20 19 L4 19Z" /><path d="M10 21 Q12 22.5 14 21" /></> },
  bag: { color: '#a8542f', body: <><path d="M5 8 L19 8 L18 20 Q12 21.5 6 20Z" fill="#f2b879" /><path d="M9 11 Q9 5 12 5 Q15 5 15 11" fill="none" /><circle cx="10" cy="14" r="1" fill="#3d2716" stroke="none" /><circle cx="14" cy="14" r="1" fill="#3d2716" stroke="none" /><path d="M10.5 16.5 Q12 18 13.5 16.5" stroke="#3d2716" /><circle cx="8" cy="16" r="1.4" fill="#f2a0a0" stroke="none" /><circle cx="16" cy="16" r="1.4" fill="#f2a0a0" stroke="none" /></> },
  clock: { color: '#8a7460', body: <><circle fill="#fff1cf" cx="12" cy="12" r="8.5" /><path d="M12 7.5 L12 12 L15.5 14" /></> },
  star: { color: '#b7791f', body: <path fill="#f7d774" d="M12 3.5 L14.2 9 L20 9.5 L15.6 13.2 L17 19 L12 15.8 L7 19 L8.4 13.2 L4 9.5 L9.8 9Z" /> },
  ticket: { color: '#c96f4a', body: <><path fill="#fde9e4" d="M4 8 Q4 6 6 6 L18 6 Q20 6 20 8 L20 10.5 Q17.5 12 20 13.5 L20 16 Q20 18 18 18 L6 18 Q4 18 4 16 L4 13.5 Q6.5 12 4 10.5Z" /><path d="M14.5 8.5 L14.5 10 M14.5 12 L14.5 13.5 M14.5 15.5 L14.5 17" /></> },
  alert: { color: '#c96f4a', body: <><path fill="#f7d774" d="M12 4 L21 20 L3 20Z" /><path d="M12 10 L12 15 M12 17.8 L12 18" /></> },
  refund: { color: '#5b7a4e', body: <><path fill="#cdeac0" d="M5 9 Q8 4.5 13 5.5 Q19 6.5 19 12 Q19 17.5 13 18.5 L8 18.5" /><path d="M8 14.5 L7.5 18.5 L11.5 18" /></> },
  heart: { color: '#c96f4a', body: <path fill="#f2a0a0" d="M12 20 Q4 14.5 4.5 9 Q5 5 8.5 5.5 Q11 6 12 8 Q13 6 15.5 5.5 Q19 5 19.5 9 Q20 14.5 12 20Z" /> },
  belllight: { color: '#8a5a1f', body: <><path d="M6 16 L6 11 Q6 5 12 5 Q18 5 18 11 L18 16 L20 19 L4 19Z" fill="#f7d774" /><path d="M10 21 Q12 22.5 14 21" /></> },
  pointcoin: { color: '#b7791f', body: <><circle cx="12" cy="12.5" r="8.5" fill="#f7d774" /><circle cx="12" cy="12.5" r="6" strokeDasharray="2.5 2.5" /><circle cx="9.8" cy="11.5" r="1" fill="#3d2716" stroke="none" /><circle cx="14.2" cy="11.5" r="1" fill="#3d2716" stroke="none" /><path d="M10 14.5 Q12 16.5 14 14.5" stroke="#3d2716" /><circle cx="7.8" cy="14" r="1.6" fill="#f2b8a0" stroke="none" /><circle cx="16.2" cy="14" r="1.6" fill="#f2b8a0" stroke="none" /><path d="M15.5 5 Q18 1.8 21 3 Q20.5 6.8 17 7.2 Q15 7 15.5 5Z" fill="#8fae7d" stroke="#3d2716" strokeWidth="1.6" /></> },
  flower: { color: '#c98aa6', body: <><circle fill="#f7c8d8" cx="12" cy="12" r="2.4" /><path d="M12 9.5 Q9 5 12 3 Q15 5 12 9.5 M14.5 12 Q19 9 21 12 Q19 15 14.5 12 M12 14.5 Q15 19 12 21 Q9 19 12 14.5 M9.5 12 Q5 15 3 12 Q5 9 9.5 12" /></> },
};

export function DoodleIcon({ name, size = 22 }: { name: string; size?: number }) {
  const d = DOODLES[name] ?? DOODLES.flower;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-5px', flex: '0 0 auto' }}>
      <g fill="none" stroke={d.color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{d.body}</g>
    </svg>
  );
}

/** 左上角品牌標誌：可愛手繪可頌臉，前台後台共用 */
export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 40 40" width="30" height="30">
        <path d="M7 24 Q4 16 11 13 Q13 7 20 9.5 Q27 7 29 13 Q36 16 33 24 Q30 30 20 29 Q10 30 7 24Z" fill="#e8a15c" stroke="#3d2716" strokeWidth="2.2" strokeLinejoin="round" />
        <path d="M14 12 Q13 19 14.5 26 M26 12 Q27 19 25.5 26" fill="none" stroke="#b96a32" strokeWidth="2" strokeLinecap="round" />
        <circle cx="17" cy="19" r="1.6" fill="#3d2716" />
        <circle cx="23" cy="19" r="1.6" fill="#3d2716" />
        <path d="M18 22.5 Q20 24.5 22 22.5" fill="none" stroke="#3d2716" strokeWidth="2" strokeLinecap="round" />
        <circle cx="13.5" cy="22" r="2.4" fill="#f2b8a0" />
        <circle cx="26.5" cy="22" r="2.4" fill="#f2b8a0" />
        <path d="M29 8 Q33 3.5 37 5 Q36 10 31.5 10.5 Q28.5 10 29 8Z" fill="#8fae7d" stroke="#3d2716" strokeWidth="1.8" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
