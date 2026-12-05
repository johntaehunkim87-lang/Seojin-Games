// 힌트용 간단한 수 읽기.
// 몇 수 앞까지 읽어 보고(알파-베타 탐색), 말 값과 말이 서 있는 자리 점수로 가장 좋은 수를 고른다.
// 속도를 위해 chess.js 안쪽 함수(_moves, _makeMove, _undoMove, _board)를 쓴다.
import { Chess } from './vendor/chess.js';

const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
const MATE = 100000;
// 자리 점수: 흰 말 기준, 첫 줄이 8번째 줄(a8~h8)
const PST = {
  p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  q: new Array(64).fill(0),
  k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
};

// 지금 둘 차례인 쪽에서 본 점수
function evaluate(c) {
  let s = 0;
  const board = c._board;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const p = board[sq]; if (!p) continue;
    const row = sq >> 4, col = sq & 7;
    const v = VAL[p.type] + PST[p.type][(p.color === 'w' ? row : 7 - row) * 8 + col];
    s += p.color === 'w' ? v : -v;
  }
  return c.turn() === 'w' ? s : -s;
}

// 잡는 수 먼저(싼 말로 비싼 말 잡기 우선) 보면 탐색이 빨라진다
const order = ms => ms.sort((a, b) => (b.captured ? VAL[b.captured] * 10 - VAL[b.piece] : -1) - (a.captured ? VAL[a.captured] * 10 - VAL[a.piece] : -1));

// 잡기만 조금 더 따라가 본다 (말을 공짜로 주는 수를 좋다고 착각하지 않게)
function quiesce(c, alpha, beta, depth) {
  const stand = evaluate(c);
  if (depth === 0 || stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  for (const m of order(c._moves({ legal: true }).filter(m => m.captured))) {
    if (m.captured === 'k') return MATE;
    c._makeMove(m);
    const sc = -quiesce(c, -beta, -alpha, depth - 1);
    c._undoMove();
    if (sc >= beta) return sc;
    if (sc > alpha) alpha = sc;
  }
  return alpha;
}

function search(c, depth, alpha, beta) {
  const moves = c._moves({ legal: true });
  if (!moves.length) return c.isCheck() ? -MATE - depth : 0;
  if (depth === 0) return quiesce(c, alpha, beta, 4);
  let best = -Infinity;
  for (const m of order(moves)) {
    if (m.captured === 'k') return MATE + depth;
    c._makeMove(m);
    const sc = -search(c, depth - 1, -beta, -alpha);
    c._undoMove();
    if (sc > best) best = sc;
    if (sc > alpha) alpha = sc;
    if (alpha >= beta) break;
  }
  return best;
}

const alg = sq => 'abcdefgh'[sq & 7] + (8 - (sq >> 4));

// 가장 좋은 수 { from, to, promotion, piece, captured }. 둘 수 있는 수가 없으면 null
export function bestMove(chess, depth = 3) {
  const c = new Chess(chess.fen(), { skipValidation: true });
  // 상대 킹을 잡을 수 있으면 바로 그 수
  const kingHit = c._moves({ legal: false }).find(m => m.captured === 'k');
  const pick = m => ({ from: alg(m.from), to: alg(m.to), promotion: m.promotion, piece: m.piece, captured: m.captured });
  if (kingHit) return pick(kingHit);
  const moves = order(c._moves({ legal: true }));
  if (!moves.length) return null;
  let best = null, bestSc = -Infinity, alpha = -Infinity;
  for (const m of moves) {
    c._makeMove(m);
    const sc = -search(c, depth - 1, -Infinity, -alpha);
    c._undoMove();
    if (sc > bestSc) { bestSc = sc; best = m; }
    if (sc > alpha) alpha = sc;
  }
  return pick(best);
}
