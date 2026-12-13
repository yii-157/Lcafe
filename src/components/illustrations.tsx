/**
 * 分類食物插圖（對齊空間原型）：奶油底、扁平柔和色塊、盤/托盤構圖、滿版裁切。
 * 依分類對應四張場景圖（烘焙／三明治／甜點／飲品），店家新商品自動配圖。
 */

function Scene({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <svg viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" role="img" aria-label={label}
      style={{ width: '100%', height: '100%', display: 'block' }}>
      <rect width="400" height="240" fill="#f7ecda" />
      <circle cx="200" cy="132" r="104" fill="#fbf2e2" />
      <circle cx="52" cy="46" r="7" fill="#ecd3ac" opacity=".8" />
      <circle cx="348" cy="58" r="9" fill="#ecd3ac" opacity=".65" />
      <circle cx="330" cy="196" r="5" fill="#e2c491" opacity=".7" />
      <circle cx="66" cy="200" r="5" fill="#e2c491" opacity=".6" />
      {children}
    </svg>
  );
}

const SOFT = 'rgba(138,90,59,.35)';

function BakeryScene() {
  return (
    <g stroke={SOFT} strokeWidth="2.5" strokeLinejoin="round">
      <ellipse cx="200" cy="196" rx="150" ry="20" fill="#d9b98f" opacity=".55" stroke="none" />
      <path d="M62 182 Q200 162 338 182 L326 202 Q200 218 74 202Z" fill="#c99a68" />
      <path d="M74 188 Q200 172 326 188" fill="none" stroke="#a87c4f" strokeWidth="3" />
      {/* 可頌 */}
      <path d="M84 168 Q66 112 128 92 Q112 136 124 168 Q102 180 84 168Z" fill="#d98e4a" />
      <path d="M236 168 Q254 112 192 92 Q208 136 196 168 Q218 180 236 168Z" fill="#d98e4a" />
      <path d="M116 174 Q104 82 160 70 Q216 82 204 174 Q160 192 116 174Z" fill="#eda95c" />
      <path d="M138 78 Q130 126 140 172 M182 78 Q190 126 180 172 M160 72 Q158 124 160 178"
        fill="none" stroke="#c97a35" strokeWidth="3.5" />
      <ellipse cx="148" cy="96" rx="22" ry="9" fill="#f7cd8f" stroke="none" transform="rotate(-14 148 96)" />
      {/* 圓麵包 */}
      <circle cx="262" cy="140" r="42" fill="#8a5a3b" />
      <path d="M232 122 Q262 106 292 122 M228 142 Q262 128 296 142" fill="none" stroke="#f3d9ae" strokeWidth="4" strokeLinecap="round" />
      {/* 葉枝 */}
      <path d="M300 96 Q322 78 338 84 Q334 106 312 110 Q300 108 300 96Z" fill="#7fa36b" />
      <path d="M306 104 Q322 92 334 88" fill="none" stroke="#5b7a4e" strokeWidth="3" />
      {/* 小三明治 */}
      <path d="M286 186 L330 150 L366 186Z" fill="#f3d9ae" />
      <path d="M296 178 Q312 166 326 176 Q340 166 356 178 L350 186 L302 186Z" fill="#7fa36b" />
    </g>
  );
}

function SandwichScene() {
  return (
    <g stroke={SOFT} strokeWidth="2.5" strokeLinejoin="round">
      <ellipse cx="200" cy="198" rx="152" ry="20" fill="#d9b98f" opacity=".5" stroke="none" />
      <ellipse cx="196" cy="186" rx="142" ry="30" fill="#fff7ea" />
      <ellipse cx="196" cy="182" rx="118" ry="23" fill="#f3e2c2" stroke="none" />
      {/* 三角三明治 x2 */}
      <g>
        <path d="M78 182 L168 92 L238 182Z" fill="#f7e3bc" />
        <path d="M78 182 L168 92 L238 182 L222 182 L168 110 L94 182Z" fill="#e0aa6e" />
        <path d="M96 172 Q114 156 132 168 Q150 154 168 166 Q188 154 204 168 Q218 158 228 172 L220 182 L104 182Z" fill="#7fa36b" />
        <path d="M108 160 L208 160 L196 146 L120 146Z" fill="#e8836b" />
        <path d="M122 146 L194 146 L184 134 L132 134Z" fill="#f6c453" />
      </g>
      <g transform="translate(88 18) scale(.82)">
        <path d="M78 182 L168 92 L238 182Z" fill="#f3d9ae" />
        <path d="M78 182 L168 92 L238 182 L222 182 L168 110 L94 182Z" fill="#d9a86c" />
        <path d="M96 172 Q114 156 132 168 Q150 154 168 166 Q188 154 204 168 Q218 158 228 172 L220 182 L104 182Z" fill="#5e8c4a" />
        <path d="M110 158 L206 158 L194 145 L122 145Z" fill="#f2b8c6" />
      </g>
      {/* 切半貝果 */}
      <path d="M282 188 Q278 138 326 134 Q372 138 368 188 Q326 200 282 188Z" fill="#eda95c" />
      <ellipse cx="325" cy="158" rx="20" ry="11" fill="#c97a35" />
      <ellipse cx="325" cy="156" rx="13" ry="7" fill="#a85f27" stroke="none" />
      {[[300, 146], [350, 146], [292, 166], [360, 168]].map(([x, y]) => (
        <ellipse key={`${x}-${y}`} cx={x} cy={y} rx="4.5" ry="2.4" fill="#fff3da" stroke="none" transform={`rotate(-20 ${x} ${y})`} />
      ))}
    </g>
  );
}

function DessertScene() {
  return (
    <g stroke={SOFT} strokeWidth="2.5" strokeLinejoin="round">
      <ellipse cx="200" cy="200" rx="150" ry="19" fill="#d9b98f" opacity=".5" stroke="none" />
      <ellipse cx="188" cy="188" rx="138" ry="28" fill="#fff7ea" />
      {/* 千層蛋糕 */}
      <path d="M84 186 L252 186 L198 84 Q168 72 140 88Z" fill="#f7e3bc" />
      {[172, 158, 144, 130, 116].map((y, i) => (
        <path key={y} d={`M${92 + i * 7} ${y} L${244 - i * 6} ${y}`} stroke="#e3b877" strokeWidth="3.5" fill="none" />
      ))}
      <path d="M140 88 Q168 72 198 84 L208 102 Q168 88 130 104Z" fill="#fff7ea" />
      <path d="M96 186 L240 186 L234 196 L102 196Z" fill="#f2c9d4" stroke="none" opacity=".8" />
      {/* 草莓塔 */}
      <path d="M252 188 L348 188 L338 152 L262 152Z" fill="#e0aa6e" />
      <path d="M262 152 Q300 138 338 152 L334 164 Q300 152 266 164Z" fill="#fff3da" />
      {[[282, 140], [306, 132], [328, 142]].map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <path d={`M${x} ${y + 16} Q${x - 13} ${y + 2} ${x - 6} ${y - 8} Q${x} ${y - 13} ${x + 6} ${y - 8} Q${x + 13} ${y + 2} ${x} ${y + 16}Z`} fill="#d96a6a" />
          <path d={`M${x - 7} ${y - 8} Q${x} ${y - 16} ${x + 7} ${y - 8} Q${x} ${y - 4} ${x - 7} ${y - 8}Z`} fill="#5e8c4a" stroke="none" />
        </g>
      ))}
      {[[120, 200], [168, 204], [222, 200], [300, 202]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="2.6" fill="#e8c39a" stroke="none" />
      ))}
    </g>
  );
}

function DrinkScene() {
  return (
    <g stroke={SOFT} strokeWidth="2.5" strokeLinejoin="round">
      <ellipse cx="200" cy="202" rx="146" ry="18" fill="#d9b98f" opacity=".5" stroke="none" />
      {/* 拿鐵杯 */}
      <path d="M118 74 Q110 58 118 44 M152 74 Q144 58 152 44" fill="none" stroke="#c9a06a" strokeWidth="4" strokeLinecap="round" />
      <path d="M76 96 L196 96 L186 182 Q136 196 86 182Z" fill="#c96f4a" />
      <path d="M196 112 Q228 116 222 142 Q216 166 188 162" fill="none" stroke="#c96f4a" strokeWidth="9" />
      <ellipse cx="136" cy="96" rx="60" ry="12" fill="#b07a45" />
      <path d="M136 116 Q122 98 108 106 Q98 112 106 122 Q116 132 136 142 Q156 132 166 122 Q174 112 164 106 Q150 98 136 116Z"
        fill="#f7e3bc" stroke="none" transform="translate(0 -14) scale(.94) translate(9 8)" />
      <ellipse cx="136" cy="194" rx="72" ry="10" fill="#e9d3ae" />
      {/* 冰紅茶 */}
      <path d="M286 34 L262 92" stroke="#a8c686" strokeWidth="10" strokeLinecap="round" />
      <path d="M286 34 L262 92" stroke="#e6edda" strokeWidth="4" strokeLinecap="round" strokeDasharray="7 9" />
      <path d="M232 84 L322 84 L312 192 Q277 200 242 192Z" fill="#fbf2e2" opacity=".92" />
      <path d="M237 104 L317 104 L310 186 Q277 194 244 186Z" fill="#b85c38" stroke="none" />
      <rect x="254" y="116" width="24" height="21" rx="5" fill="#f3e2c2" transform="rotate(-10 266 126)" />
      <rect x="284" y="142" width="22" height="20" rx="5" fill="#ecd3ac" transform="rotate(12 295 152)" />
      <rect x="256" y="156" width="20" height="18" rx="5" fill="#f7e3bc" transform="rotate(6 266 165)" />
      <path d="M318 74 Q340 58 354 66 Q348 88 328 90 Q316 88 318 74Z" fill="#7fa36b" />
      <path d="M306 84 Q322 66 338 68 Q334 88 316 92Z" fill="#5e8c4a" />
    </g>
  );
}

const BY_CATEGORY: Record<string, () => JSX.Element> = {
  '麵包糕點': BakeryScene,
  '輕食三明治': SandwichScene,
  '甜點蛋糕': DessertScene,
  '咖啡飲品': DrinkScene,
};

/** 商品插圖：依分類對應場景圖（與原型相同做法） */
export function ProductIllustration({ name, category }: { name: string; category: string }) {
  const Art = BY_CATEGORY[category] ?? BakeryScene;
  return (
    <Scene label={name}>
      <Art />
    </Scene>
  );
}

/** 頁首小插圖（烘焙場景縮圖） */
export function HeroIllustration() {
  return (
    <Scene label="烘焙惜食插圖">
      <BakeryScene />
    </Scene>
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
