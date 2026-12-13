/**
 * 手繪風 SVG 插圖（暖色扁平風格），取代 emoji 商品圖。
 * 依商品名稱關鍵字對應插圖，找不到時以分類作為備援，
 * 店家新上架的商品也能自動配到合適的圖。
 */

const OUTLINE = '#8a5a3b';

function Backdrop({ tone }: { tone: string }) {
  return (
    <>
      <rect width="200" height="140" fill={tone} />
      <circle cx="100" cy="72" r="52" fill="#fff7ea" opacity="0.55" />
      <circle cx="34" cy="30" r="5" fill="#e8c39a" opacity="0.7" />
      <circle cx="168" cy="38" r="7" fill="#e8c39a" opacity="0.55" />
      <circle cx="158" cy="112" r="4" fill="#d9a86c" opacity="0.6" />
      <ellipse cx="100" cy="116" rx="58" ry="9" fill="#d9b98f" opacity="0.45" />
    </>
  );
}

function Croissant() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <path d="M38 96 Q30 62 66 50 Q58 78 66 96 Q50 104 38 96Z" fill="#d98e4a" />
      <path d="M162 96 Q170 62 134 50 Q142 78 134 96 Q150 104 162 96Z" fill="#d98e4a" />
      <path d="M58 100 Q52 46 100 40 Q148 46 142 100 Q100 114 58 100Z" fill="#eda95c" />
      <path d="M78 48 Q72 78 80 102" fill="none" stroke="#c97a35" />
      <path d="M122 48 Q128 78 120 102" fill="none" stroke="#c97a35" />
      <path d="M100 42 Q98 76 100 106" fill="none" stroke="#c97a35" />
      <ellipse cx="92" cy="60" rx="16" ry="7" fill="#f7cd8f" stroke="none" transform="rotate(-14 92 60)" />
    </g>
  );
}

function HamCheeseSandwich() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <path d="M42 104 L100 44 L158 104 Z" fill="#f3d9ae" />
      <path d="M42 104 L100 44 L158 104 L146 104 L100 58 L54 104Z" fill="#e0aa6e" />
      <path d="M56 96 L144 96 L136 84 L64 84Z" fill="#f2b8c6" />
      <path d="M64 84 L136 84 L128 74 L72 74Z" fill="#f6c453" />
      <path d="M72 74 Q84 64 94 73 Q106 63 116 73 Q124 66 128 74Z" fill="#7fb069" />
      <circle cx="96" cy="66" r="3.4" fill="#d98e4a" stroke="none" />
      <circle cx="112" cy="80" r="3" fill="#d98e4a" stroke="none" />
    </g>
  );
}

function MilleCrepe() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <path d="M52 108 L148 108 L118 48 Q100 42 84 52Z" fill="#f7e3bc" />
      {[100, 92, 84, 76, 68].map((y, i) => (
        <path key={y} d={`M${56 + i * 4} ${y} L${144 - i * 3} ${y}`} stroke="#e3b877" fill="none" />
      ))}
      <path d="M84 52 Q100 42 118 48 L124 60 Q100 52 78 62Z" fill="#fff3da" />
      <circle cx="104" cy="44" r="9" fill="#c94f4f" />
      <path d="M104 36 Q108 28 116 28" fill="none" stroke="#4e7a3a" strokeWidth="3" />
      <ellipse cx="100" cy="112" rx="56" ry="7" fill="#e9d3ae" stroke="none" />
    </g>
  );
}

function IcedAmericano() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <path d="M118 22 L104 58" stroke="#c94f4f" strokeWidth="7" strokeLinecap="round" />
      <path d="M70 46 L130 46 L124 112 Q100 118 76 112Z" fill="#f4ead8" opacity="0.9" />
      <path d="M73 58 L127 58 L123 108 Q100 114 77 108Z" fill="#4a2c1a" stroke="none" />
      <rect x="82" y="64" width="16" height="14" rx="3" fill="#cfe4ea" transform="rotate(-10 90 71)" />
      <rect x="102" y="80" width="15" height="13" rx="3" fill="#cfe4ea" transform="rotate(12 110 86)" />
      <rect x="84" y="90" width="13" height="12" rx="3" fill="#bcd6de" transform="rotate(6 90 96)" />
      <path d="M73 58 Q100 50 127 58" fill="#6b4226" stroke="none" />
    </g>
  );
}

function Bagel() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <path d="M46 92 Q100 74 154 92 L150 106 Q100 120 50 106Z" fill="#e0aa6e" />
      <path d="M50 88 Q66 76 80 86 Q94 74 108 85 Q124 74 138 86 Q148 80 152 90 Q100 102 50 88Z" fill="#7fb069" />
      <path d="M56 82 Q100 68 144 82 L140 90 Q100 78 60 90Z" fill="#e8b4b8" />
      <path d="M44 84 Q48 46 100 42 Q152 46 156 84 Q100 96 44 84Z" fill="#eda95c" />
      <ellipse cx="100" cy="66" rx="17" ry="9" fill="#c97a35" />
      <ellipse cx="100" cy="64" rx="12" ry="6" fill="#a85f27" stroke="none" />
      {[[66, 56], [84, 50], [120, 50], [136, 58], [58, 70], [144, 72]].map(([x, y]) => (
        <ellipse key={`${x}-${y}`} cx={x} cy={y} rx="3.4" ry="1.8" fill="#fff3da" stroke="none" transform={`rotate(-20 ${x} ${y})`} />
      ))}
    </g>
  );
}

function PineappleBun() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <path d="M48 104 Q44 58 100 54 Q156 58 152 104 Q100 116 48 104Z" fill="#e8b06a" />
      <path d="M48 88 Q50 50 100 46 Q150 50 152 88 Q126 76 100 84 Q74 76 48 88Z" fill="#f2c078" />
      <path d="M66 56 L78 82 M100 50 L100 82 M134 56 L122 82 M54 70 L146 70" fill="none" stroke="#c97a35" />
      <ellipse cx="84" cy="60" rx="14" ry="5" fill="#f9dca8" stroke="none" transform="rotate(-12 84 60)" />
    </g>
  );
}

function Tiramisu() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <path d="M56 108 L144 108 L144 62 L56 62Z" fill="#f7ead2" />
      <path d="M56 62 L72 46 L160 46 L144 62Z" fill="#8a5a3b" />
      <path d="M144 62 L160 46 L160 92 L144 108Z" fill="#e8d3ae" />
      <path d="M56 78 L144 78 M56 94 L144 94" stroke="#c9a06a" fill="none" />
      <path d="M144 78 L160 64 M144 94 L160 80" stroke="#c9a06a" fill="none" />
      {[[84, 54], [104, 50], [124, 54], [94, 58], [116, 58]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="2.6" fill="#5d3a22" stroke="none" />
      ))}
      <path d="M126 40 Q136 30 146 36 Q140 46 128 46Z" fill="#5e8c4a" />
    </g>
  );
}

function Latte() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <path d="M84 30 Q78 20 84 12 M106 30 Q100 20 106 12" fill="none" stroke="#c9a06a" strokeWidth="3" strokeLinecap="round" />
      <path d="M58 52 L142 52 L136 102 Q100 112 64 102Z" fill="#fff7ea" />
      <path d="M142 62 Q162 64 158 80 Q154 94 138 92" fill="none" strokeWidth="5" />
      <ellipse cx="100" cy="52" rx="42" ry="8" fill="#b07a45" />
      <path d="M100 62 Q90 50 82 56 Q76 62 84 68 Q92 74 100 80 Q108 74 116 68 Q124 62 118 56 Q110 50 100 62Z"
        fill="#f7e3bc" stroke="none" transform="translate(0 -8) scale(0.92) translate(9 4)" />
      <ellipse cx="100" cy="112" rx="54" ry="7" fill="#e9d3ae" />
    </g>
  );
}

function ChickenSandwich() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <path d="M46 104 Q100 92 154 104 L148 112 Q100 120 52 112Z" fill="#e0aa6e" />
      <path d="M50 96 Q64 84 78 94 Q92 82 106 93 Q122 82 136 94 Q148 86 152 98 Q100 108 50 96Z" fill="#7fb069" />
      <path d="M56 88 Q100 74 144 88 L140 98 Q100 86 60 98Z" fill="#d96c4f" />
      <path d="M60 80 Q100 66 140 80 L136 90 Q100 78 64 90Z" fill="#c98a4b" />
      <path d="M46 82 Q52 44 100 42 Q148 44 154 82 Q100 92 46 82Z" fill="#eda95c" />
      {[[76, 56], [100, 50], [124, 56]].map(([x, y]) => (
        <ellipse key={`${x}-${y}`} cx={x} cy={y} rx="4" ry="2" fill="#fff3da" stroke="none" transform={`rotate(-18 ${x} ${y})`} />
      ))}
    </g>
  );
}

function VeggieSandwich() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <path d="M42 104 L100 44 L158 104Z" fill="#f3d9ae" />
      <path d="M42 104 L100 44 L158 104 L146 104 L100 58 L54 104Z" fill="#d9a86c" />
      <path d="M54 98 Q68 86 82 96 Q96 84 110 95 Q126 84 146 98 L140 104 L60 104Z" fill="#5e8c4a" />
      <path d="M64 86 L136 86 L128 76 L72 76Z" fill="#e8836b" />
      <path d="M72 76 L128 76 L120 67 L80 67Z" fill="#f6c453" />
      <circle cx="92" cy="92" r="5" fill="#a8c686" />
      <circle cx="112" cy="92" r="5" fill="#a8c686" />
    </g>
  );
}

function CinnamonRoll() {
  return (
    <g stroke={OUTLINE} strokeWidth="2.4" strokeLinejoin="round">
      <ellipse cx="100" cy="76" rx="56" ry="38" fill="#e8b06a" />
      <path d="M100 76 m-44 0 a44 29 0 1 1 44 29 a34 22 0 1 0 -34 -22 a24 15 0 1 1 24 15 a14 9 0 1 0 -14 -9"
        fill="none" stroke="#a85f27" strokeWidth="5" strokeLinecap="round" />
      <path d="M62 58 Q78 44 96 54 Q112 42 130 54 Q142 62 136 72 Q124 62 110 70 Q96 60 82 70 Q66 72 62 58Z"
        fill="#fff7ea" opacity="0.92" />
      <circle cx="84" cy="56" r="2.4" fill="#c97a35" stroke="none" />
      <circle cx="116" cy="54" r="2.4" fill="#c97a35" stroke="none" />
    </g>
  );
}

const BY_KEYWORD: [string, () => JSX.Element, string][] = [
  ['貝果', Bagel, '#f3e2c2'],
  ['千層', MilleCrepe, '#f6dfc9'],
  ['提拉米蘇', Tiramisu, '#ecd9bd'],
  ['肉桂', CinnamonRoll, '#f3dfc0'],
  ['菠蘿', PineappleBun, '#f6e3bd'],
  ['可頌', Croissant, '#f6e3bd'],
  ['美式', IcedAmericano, '#e3d5bd'],
  ['拿鐵', Latte, '#efe0c6'],
  ['雞腿', ChickenSandwich, '#f3e2c2'],
  ['蔬食', VeggieSandwich, '#e6e3c2'],
  ['田園', VeggieSandwich, '#e6e3c2'],
  ['火腿', HamCheeseSandwich, '#f6dfc9'],
  ['三明治', HamCheeseSandwich, '#f6dfc9'],
  ['蛋糕', MilleCrepe, '#f6dfc9'],
  ['咖啡', Latte, '#efe0c6'],
  ['麵包', PineappleBun, '#f6e3bd'],
];

const BY_CATEGORY: Record<string, [() => JSX.Element, string]> = {
  '麵包糕點': [Croissant, '#f6e3bd'],
  '輕食三明治': [HamCheeseSandwich, '#f6dfc9'],
  '甜點蛋糕': [MilleCrepe, '#f6dfc9'],
  '咖啡飲品': [Latte, '#efe0c6'],
};

/** 商品插圖：依名稱關鍵字對應，分類備援 */
export function ProductIllustration({ name, category }: { name: string; category: string }) {
  const hit = BY_KEYWORD.find(([kw]) => name.includes(kw));
  const [Art, tone] = hit ? [hit[1], hit[2]] : (BY_CATEGORY[category] ?? [Croissant, '#f6e3bd']);
  return (
    <svg viewBox="0 0 200 140" role="img" aria-label={name} style={{ width: '100%', height: '100%', display: 'block' }}>
      <Backdrop tone={tone} />
      <Art />
    </svg>
  );
}

/** 永續成果小圖示（SVG，取代 emoji） */
export function LeafIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-4px' }}>
      <path d="M5 19 Q4 8 14 4 Q20 2 21 3 Q21 14 14 18 Q9 21 5 19Z" fill="#5e8c4a" />
      <path d="M5 19 Q10 12 17 7" fill="none" stroke="#eaf3df" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function GlobeIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-4px' }}>
      <circle cx="12" cy="12" r="9" fill="#a8c686" />
      <path d="M6 9 Q9 6 12 8 Q11 12 7 12 Q5 11 6 9Z M13 14 Q17 12 19 15 Q17 19 13 18 Q11 16 13 14Z" fill="#5e8c4a" />
      <circle cx="12" cy="12" r="9" fill="none" stroke="#4e7a3a" strokeWidth="1.6" />
    </svg>
  );
}

export function TreeIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-4px' }}>
      <path d="M12 3 L17 10 L14.5 10 L18.5 16 L5.5 16 L9.5 10 L7 10Z" fill="#4e7a3a" />
      <rect x="11" y="16" width="2.4" height="5" rx="1" fill="#8a5a3b" />
    </svg>
  );
}

export function BoltIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ verticalAlign: '-3px', marginRight: 6 }}>
      <path d="M13 2 L4.5 13.5 L11 13.5 L9.5 22 L19 10 L12.5 10Z" fill="#d98e2b" stroke="#a85f27" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}
