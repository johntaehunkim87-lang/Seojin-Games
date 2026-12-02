// 직접 그린 체스 말 SVG (viewBox 0 0 100 100)
// .body = 말 몸통, .line = 장식선. 색은 style.css의 테마 변수로 정해진다.

const BASE = '<rect class="body" x="22" y="81" width="56" height="10" rx="3"/>';

const SHAPES = {
  p: `
    <circle class="body" cx="50" cy="30" r="13"/>
    <path class="body" d="M37 46 h26 l-4 7 h-18 z"/>
    <path class="body" d="M41 53 Q39 70 29 81 h42 Q61 70 59 53 z"/>
    ${BASE}`,
  r: `
    <path class="body" d="M26 16 h11 v8 h7 v-8 h12 v8 h7 v-8 h11 v19 l-7 6 v28 l7 5 v7 H26 v-7 l7 -5 v-28 l-7 -6 z"/>
    <path class="line" d="M33 41 H67 M33 69 H67"/>
    ${BASE}`,
  n: `
    <path class="body" d="M30 81 C29 67 35 59 47 50 C41 53 35 55 30 59 C23 62 18 57 21 50 C25 41 33 33 39 26 L37 14 L46 21 C51 17 57 15 62 17 C74 23 80 41 77 59 C76 68 73 75 71 81 Z"/>
    <circle class="eye" cx="43" cy="31" r="3"/>
    <path class="line" d="M62 24 C70 34 72 48 69 62" fill="none"/>
    ${BASE}`,
  b: `
    <circle class="body" cx="50" cy="13" r="6"/>
    <path class="body" d="M50 19 C33 31 31 47 37 58 h26 C69 47 67 31 50 19 z"/>
    <path class="line" d="M50 30 L57 43 M44 44 H56" fill="none"/>
    <rect class="body" x="34" y="58" width="32" height="8" rx="3"/>
    <path class="body" d="M38 66 Q36 75 30 81 h40 Q64 75 62 66 z"/>
    ${BASE}`,
  q: `
    <circle class="body" cx="22" cy="30" r="6"/>
    <circle class="body" cx="39" cy="21" r="6"/>
    <circle class="body" cx="61" cy="21" r="6"/>
    <circle class="body" cx="78" cy="30" r="6"/>
    <path class="body" d="M23 35 L34 62 h32 L77 35 L63 50 L60 27 L50 46 L40 27 L37 50 Z"/>
    <rect class="body" x="33" y="61" width="34" height="7" rx="3"/>
    <path class="body" d="M35 68 Q34 75 28 81 h44 Q66 75 65 68 z"/>
    ${BASE}`,
  k: `
    <path class="body" d="M46 5 h8 v7 h7 v8 h-7 v9 h-8 v-9 h-7 v-8 h7 z"/>
    <path class="body" d="M50 29 C30 29 22 45 32 61 h36 C78 45 70 29 50 29 z"/>
    <path class="line" d="M38 45 Q50 38 62 45" fill="none"/>
    <rect class="body" x="31" y="61" width="38" height="7" rx="3"/>
    <path class="body" d="M35 68 Q34 75 28 81 h44 Q66 75 65 68 z"/>
    ${BASE}`,
};

export function pieceSVG(type, color) {
  return `<svg class="pc pc-${color}" viewBox="0 0 100 100" aria-hidden="true">${SHAPES[type]}</svg>`;
}

// 위에서 내려다본 말: 180° 돌려도 같은 모양이라 마주 앉은 두 사람 모두 똑바로 보인다
const base = (r) => `<circle class="body" cx="50" cy="50" r="${r}"/><circle class="line" cx="50" cy="50" r="${r - 6}"/>`;
const TOP = {
  p: `${base(27)}<circle class="body" cx="50" cy="50" r="12"/>`,
  r: `${base(41)}
    <path class="body" d="M29 29 H44 V35 H56 V29 H71 V44 H65 V56 H71 V71 H56 V65 H44 V71 H29 V56 H35 V44 H29 Z"/>
    <rect class="line" x="41" y="41" width="18" height="18" rx="2"/>`,
  n: `${base(38)}
    <path class="body" d="M66.85 35.86 A22 22 0 1 0 66.85 64.14 L59.19 57.71 A12 12 0 1 1 59.19 42.29 Z"/>
    ${[110, 155, 205, 250].map(a => `<circle class="eye" cx="${(50 + 17 * Math.cos(a * Math.PI / 180)).toFixed(1)}" cy="${(50 + 17 * Math.sin(a * Math.PI / 180)).toFixed(1)}" r="2.2"/>`).join('')}`,
  b: `${base(37)}
    <circle class="body" cx="50" cy="50" r="21"/>
    <path class="line" d="M36 64 L45 55 M55 45 L64 36"/>
    <circle class="body" cx="50" cy="50" r="7"/>`,
  q: `${base(43)}
    ${[0, 45, 90, 135, 180, 225, 270, 315].map(a => `<circle class="body" cx="${(50 + 28 * Math.cos(a * Math.PI / 180)).toFixed(1)}" cy="${(50 + 28 * Math.sin(a * Math.PI / 180)).toFixed(1)}" r="6"/>`).join('')}
    <circle class="body" cx="50" cy="50" r="19"/>
    <circle class="body" cx="50" cy="50" r="7"/>`,
  k: `${base(43)}
    <circle class="body" cx="50" cy="50" r="27"/>
    <path class="body" d="M44 30 H56 V44 H70 V56 H56 V70 H44 V56 H30 V44 H44 Z"/>`,
};
export function pieceTopSVG(type, color) {
  return `<svg class="pc pc-top pc-${color}" viewBox="0 0 100 100" aria-hidden="true">${TOP[type]}</svg>`;
}

export const PIECE_NAME = { k: '킹', q: '퀸', r: '룩', b: '비숍', n: '나이트', p: '폰' };
// 받침 여부에 맞춘 조사: 킹은 / 나이트는
export const PIECE_TOPIC = { k: '킹은', q: '퀸은', r: '룩은', b: '비숍은', n: '나이트는', p: '폰은' };
export const PIECE_SUBJ = { k: '킹이', q: '퀸이', r: '룩이', b: '비숍이', n: '나이트가', p: '폰이' };
export const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
