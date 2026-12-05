import { Chess, Move } from './vendor/chess.js';
import { bestMove } from './engine.js?v=15';
import { pieceSVG, PIECE_NAME, PIECE_TOPIC, PIECE_SUBJ, PIECE_VALUE } from './pieces.js?v=15';

/* =========================================================
 * 저장
 * ======================================================= */
const KEY = { settings: 'sjchess.settings', game: 'sjchess.game', history: 'sjchess.history', stats: 'sjchess.stats' };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 저장 공간 부족 등 */ } };

const THEMES = [['wood', '🪵 나무'], ['modern', '모던'], ['color', '🍭 알록달록'], ['toilet', '🚽 화장실'], ['space', '🚀 우주']];
const DEFAULT_SETTINGS = {
  names: { bottom: '아빠', top: '아들' },
  help: {
    bottom: { moves: true, danger: false, reasons: true, special: true },
    top: { moves: true, danger: true, reasons: true, special: true },
  },
  theme: 'wood',
  sound: true,
  volume: 2,              // 1 작게, 2 보통, 3 크게
  coords: true,
  hints: { bottom: 0, top: 5 },   // 한 판에 쓸 수 있는 힌트 횟수
  clock: { enabled: false, bottom: 10, top: 20, inc: 0 },
};
function deepMerge(base, over) {
  const out = structuredClone(base);
  for (const k in over) {
    if (over[k] && typeof over[k] === 'object' && !Array.isArray(over[k]) && typeof out[k] === 'object') out[k] = deepMerge(out[k], over[k]);
    else if (over[k] !== undefined) out[k] = over[k];
  }
  return out;
}
let settings = deepMerge(DEFAULT_SETTINGS, load(KEY.settings, {}));
// v6: 판 두 개 방식으로 바꾸면서 쓰지 않게 된 설정(기물 형태, 화면 방향, 훈수)과 온라인 대국 기록을 지운다
if ((settings.v || 1) < 6) {
  for (const k of ['pieceStyle', 'flipTop', 'layout', 'hintLimit']) delete settings[k];
  localStorage.removeItem('sjchess.online'); localStorage.removeItem('sjchess.onlineGame');
  settings.v = 6;
  save(KEY.settings, settings);
}
// v7: 서진이 자리의 '잡힐 위험 표시'를 끈다(경고 대신 힌트 5번)
if (settings.v < 7) { settings.help.top.danger = false; settings.v = 7; save(KEY.settings, settings); }
if (!THEMES.some(([k]) => k === settings.theme)) settings.theme = 'wood';
const saveSettings = () => save(KEY.settings, settings);

/* =========================================================
 * 상태
 * 화면 왼쪽 절반 = 아래쪽(bottom) 자리 사람의 판, 오른쪽 절반 = 위쪽(top) 자리 사람의 판(180° 돌림).
 * 두 판은 같은 게임을 각자 자기 쪽에서 본 모습이다.
 * ======================================================= */
const SEATS = ['bottom', 'top'];
const other = s => (s === 'bottom' ? 'top' : 'bottom');
const opp = c => (c === 'w' ? 'b' : 'w');

let chess = new Chess();
let game = null;          // 저장되는 게임 상태
const ui = {
  selected: null,
  targets: [],
  msgs: { bottom: [], top: [] },
  confirmResign: { bottom: false, top: false },
  modalOpen: false,
  hint: null,            // { seat, from, to }
};

const seatOf = c => (c === 'w' ? game.whiteSeat : other(game.whiteSeat));
const colorOf = s => (s === game.whiteSeat ? 'w' : 'b');
const nameOf = s => settings.names[s] || (s === 'bottom' ? '아래쪽' : '위쪽');
const helpOf = s => settings.help[s];

function newGameState({ whiteSeat, clock }) {
  return {
    moves: [],
    whiteSeat,
    clock: {
      enabled: !!clock.enabled,
      inc: clock.inc || 0,
      ms: {
        w: (whiteSeat === 'bottom' ? clock.bottom : clock.top) * 60000,
        b: (whiteSeat === 'bottom' ? clock.top : clock.bottom) * 60000,
      },
      started: false,
      running: false,
      last: 0,
    },
    result: null,
    pending: null,        // { type: 'undo'|'draw', by: 'w'|'b' }
    paused: false,
    tipsShown: { w: {}, b: {} },
    hintsUsed: { bottom: 0, top: 0 },
    created: Date.now(),
  };
}
const saveGame = () => save(KEY.game, game);

/* ---------- 킹을 위험하게 만드는 수도 막지 않는다 ----------
 * 체크를 안 막는 수, 핀 된 말을 옮기는 수, 킹을 공격받는 칸으로 옮기는 수도 둘 수 있다(경고만 한다).
 * 그러면 상대가 킹을 잡을 수 있고, 킹을 잡으면 이긴다.
 * chess.js 안쪽 함수(_moves, _makeMove)로 '킹이 공격받게 되는 수'까지 만든다. */
function movesFrom(c, sq) {
  return c._moves({ legal: false, square: sq }).map(m => new Move(c, m));
}
function playMove(c, { from, to, promotion }) {
  try { return c.move({ from, to, promotion }); } catch { /* 킹이 위험해지는 수면 아래에서 */ }
  for (const m of c._moves({ legal: false, square: from })) {
    const pm = new Move(c, m);
    if (pm.to === to && (!m.promotion || m.promotion === promotion)) { c._makeMove(m); c._incPositionCount(); return pm; }
  }
  return null;
}
// 공격받고 있는 킹들의 칸 (킹을 안 지키고 두면 상대 차례에도 남아 있을 수 있다)
function attackedKings(c = chess) {
  const out = [];
  for (const col of ['w', 'b']) { const k = findKingIn(c, col); if (k && c.isAttacked(k, opp(col))) out.push(k); }
  return out;
}

function startNewGame(opts) {
  game = newGameState(opts);
  chess = new Chess();
  resetUi();
  saveGame();
  render();
  sound('start');
}
function resetUi() {
  for (const s of SEATS) view[s].fx.innerHTML = '';
  ui.selected = null; ui.targets = []; ui.hint = null;
  ui.msgs = { bottom: [], top: [] };
  ui.confirmResign = { bottom: false, top: false };
  clearOverlays();
}

function restore() {
  const g = load(KEY.game, null);
  if (!g || !Array.isArray(g.moves)) return false;
  const c = new Chess();
  for (const m of g.moves) if (!playMove(c, m)) return false;
  game = g; chess = c;
  game.tipsShown ??= { w: {}, b: {} };
  game.hintsUsed ??= { bottom: 0, top: 0 };
  if (game.clock.running) { game.clock.running = false; game.paused = true; }
  return true;
}

/* =========================================================
 * 시계
 * ======================================================= */
function clockMs(c) {
  const ck = game.clock;
  let ms = ck.ms[c];
  if (ck.running && chess.turn() === c && !game.result) ms -= Date.now() - ck.last;
  return Math.max(0, ms);
}
function commitClock() {
  const ck = game.clock;
  if (ck.running) { ck.ms[chess.turn()] -= Date.now() - ck.last; ck.last = Date.now(); }
}
function stopClock() { commitClock(); game.clock.running = false; }
function runClock() {
  const ck = game.clock;
  if (ck.enabled && ck.started && !game.result && !game.pending && !game.paused) { ck.running = true; ck.last = Date.now(); }
}
function fmt(ms) {
  if (ms < 10000) return `${Math.floor(ms / 1000)}.${Math.floor((ms % 1000) / 100)}`;
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}
let lastTick = 0;
setInterval(() => {
  if (!game || !game.clock.enabled) return;
  for (const s of SEATS) {
    const el = view[s].panel.querySelector('.clock');
    if (!el) continue;
    const c = colorOf(s); const ms = clockMs(c);
    el.textContent = fmt(ms);
    el.classList.toggle('low', ms < 30000);
    el.classList.toggle('running', game.clock.running && chess.turn() === c);
  }
  // 남은 시간 10초부터 1초마다 째깍
  if (game.clock.running && !game.result) {
    const left = Math.ceil(clockMs(chess.turn()) / 1000);
    if (left <= 10 && left > 0 && left !== lastTick) { lastTick = left; sound('tick'); }
  }
  if (game.clock.running && !game.result && clockMs(chess.turn()) <= 0) {
    const loser = chess.turn();
    game.clock.ms[loser] = 0;
    if (insufficientFor(opp(loser))) endGame(null, 'timeout-draw', loser);
    else endGame(opp(loser), 'timeout', loser);
  }
}, 100);

function insufficientFor(c) {
  // c 편이 체크메이트할 수 있는 말을 가지고 있지 않으면 true
  const pcs = chess.board().flat().filter(p => p && p.color === c && p.type !== 'k');
  if (pcs.length === 0) return true;
  if (pcs.length === 1 && (pcs[0].type === 'n' || pcs[0].type === 'b')) return true;
  return false;
}

/* =========================================================
 * 화면 만들기: 자리마다 판 + 패널
 * ======================================================= */
const FILES = 'abcdefgh';
// 그 자리 사람이 보는 판: 자기 말이 아래쪽
function sqAt(seat, row, col) {
  return colorOf(seat) === 'w' ? FILES[col] + (8 - row) : FILES[7 - col] + (row + 1);
}
function posOf(seat, sq) {
  const f = FILES.indexOf(sq[0]), r = +sq[1];
  return colorOf(seat) === 'w' ? { row: 8 - r, col: f } : { row: r - 1, col: 7 - f };
}

const elRoot = document.getElementById('root');
const elApp = document.getElementById('app');
const view = {};
for (const seat of SEATS) {
  const half = document.createElement('section');
  half.className = 'half ' + seat;
  half.innerHTML = `
    <div class="board-wrap"><div class="board">
      <div class="squares"></div><div class="pieces"></div>
      <svg class="arrows" viewBox="0 0 800 800" preserveAspectRatio="none"></svg>
      <div class="fx"></div>
    </div></div>
    <div class="panel"></div>`;
  elApp.appendChild(half);
  const v = view[seat] = {
    half,
    wrap: half.querySelector('.board-wrap'),
    squares: half.querySelector('.squares'),
    pieces: half.querySelector('.pieces'),
    arrows: half.querySelector('.arrows'),
    fx: half.querySelector('.fx'),
    panel: half.querySelector('.panel'),
  };
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const d = document.createElement('div');
    d.dataset.row = row; d.dataset.col = col;
    d.addEventListener('click', () => onSquare(seat, sqAt(seat, row, col), d));
    v.squares.appendChild(d);
  }
  v.panel.addEventListener('click', e => onPanel(seat, e));
}

/* =========================================================
 * 그리기
 * ======================================================= */
function render(anim) {
  document.body.className = `theme-${settings.theme}`;
  for (const s of SEATS) { renderBoard(s, anim); renderPanel(s); }
}

function lastMove() {
  const h = chess.history({ verbose: true });
  return h[h.length - 1];
}

function dangerSquares(color) {
  const out = new Set();
  for (const rank of chess.board()) for (const p of rank) {
    if (!p || p.color !== color || p.type === 'k') continue;
    const att = chess.attackers(p.square, opp(color));
    if (!att.length) continue;
    const def = chess.attackers(p.square, color);
    const minAtt = Math.min(...att.map(s => PIECE_VALUE[chess.get(s).type]));
    if (!def.length || minAtt < PIECE_VALUE[p.type]) out.add(p.square);
  }
  return out;
}

function renderBoard(seat, anim) {
  const v = view[seat];
  const help = helpOf(seat);
  const mover = !game.result && seatOf(chess.turn()) === seat;
  const last = lastMove();
  const targets = new Map();
  if (mover && ui.selected && help.moves) for (const m of ui.targets) targets.set(m.to, m);
  const checkSqs = game.result ? (chess.inCheck() ? [findKing(chess.turn())] : []) : attackedKings();
  const danger = !game.result && help.danger ? dangerSquares(colorOf(seat)) : new Set();
  const mi = game.result?.reason === 'checkmate' ? mateInfo() : null;
  const hint = ui.hint?.seat === seat ? ui.hint : null;

  for (const el of v.squares.children) {
    const row = +el.dataset.row, col = +el.dataset.col;
    const sq = sqAt(seat, row, col);
    const t = targets.get(sq);
    let cls = 'sq ' + ((row + col) % 2 ? 'd' : 'l');
    if (last && (last.from === sq || last.to === sq)) cls += ' last';
    if (mover && ui.selected === sq) cls += ' sel';
    if (t) cls += t.isCapture() ? ' target cap' : ' target';
    if (checkSqs.includes(sq)) cls += ' check';
    if (danger.has(sq)) cls += ' danger';
    if (mi?.checkers.includes(sq)) cls += ' mater';
    if (hint && (hint.from === sq || hint.to === sq)) cls += ' hint';
    el.className = cls;
    let html = '<div class="hl"></div>';
    if (settings.coords) {
      if (row === 7) html += `<span class="coord file">${sq[0]}</span>`;
      if (col === 0) html += `<span class="coord rank">${sq[1]}</span>`;
    }
    if (danger.has(sq)) html += '<span class="warn">!</span>';
    el.innerHTML = html;
  }

  // 화살표: 체크메이트(빨강, 공격한 기물 → 킹), 힌트(초록)
  const arrow = (from, to, color, id) => {
    const a = posOf(seat, from), k = posOf(seat, to);
    const x1 = a.col * 100 + 50, y1 = a.row * 100 + 50, x2 = k.col * 100 + 50, y2 = k.row * 100 + 50;
    const len = Math.hypot(x2 - x1, y2 - y1), ex = x2 - (x2 - x1) / len * 34, ey = y2 - (y2 - y1) / len * 34;
    return `<defs><marker id="${id}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${color}"/></marker></defs>
      <line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke="${color}" stroke-width="16" stroke-linecap="round" opacity=".85" marker-end="url(#${id})"/>`;
  };
  v.arrows.innerHTML = (mi ? mi.checkers.map((sq, i) => arrow(sq, mi.king, '#ff2d2d', `am-${seat}-${i}`)).join('') : '')
    + (hint ? arrow(hint.from, hint.to, '#1fb84a', `ah-${seat}`) : '');

  // 말: 늘 똑바로
  v.pieces.innerHTML = '';
  const mated = chess.isCheckmate() ? findKing(chess.turn()) : null;
  const byTo = {};
  for (const rank of chess.board()) for (const p of rank) {
    if (!p) continue;
    const { row, col } = posOf(seat, p.square);
    const el = document.createElement('div');
    el.className = 'piece' + (p.square === mated ? ' mated' : '');
    el.style.left = col * 12.5 + '%';
    el.style.top = row * 12.5 + '%';
    el.innerHTML = pieceSVG(p.type, p.color);
    v.pieces.appendChild(el);
    byTo[p.square] = el;
  }
  if (anim) {
    const slides = [[anim.from, anim.to]];
    const r = anim.color === 'w' ? '1' : '8';
    if (anim.isKingsideCastle()) slides.push(['h' + r, 'f' + r]);
    if (anim.isQueensideCastle()) slides.push(['a' + r, 'd' + r]);
    for (const [from, to] of slides) {
      const el = byTo[to]; if (!el) continue;
      const a = posOf(seat, from), b = posOf(seat, to);
      el.style.transition = 'none';
      el.style.transform = `translate(${(a.col - b.col) * 100}%, ${(a.row - b.row) * 100}%)`;
      el.style.zIndex = 2;
      el.getBoundingClientRect();
      el.style.transition = '';
      el.style.transform = '';
    }
  }
}

function findKing(c) {
  for (const rank of chess.board()) for (const p of rank) if (p && p.type === 'k' && p.color === c) return p.square;
  return null;
}

function capturedBy(c) {
  return chess.history({ verbose: true }).filter(m => m.color === c && m.captured).map(m => m.captured)
    .sort((a, b) => PIECE_VALUE[b] - PIECE_VALUE[a]);
}
function material(c) {
  let n = 0;
  for (const rank of chess.board()) for (const p of rank) if (p && p.color === c && p.type !== 'k') n += PIECE_VALUE[p.type];
  return n;
}

function renderPanel(seat) {
  const v = view[seat];
  const c = colorOf(seat);
  const myTurn = !game.result && chess.turn() === c;
  v.half.classList.toggle('my-turn', myTurn);

  const caps = capturedBy(c);
  const adv = material(c) - material(opp(c));
  const capHtml = caps.map(t => pieceSVG(t, opp(c))).join('') + (adv > 0 ? `<span class="adv">+${adv}</span>` : '');
  const kingHit = !game.result && attackedKings().includes(findKing(c));
  const check = !kingHit ? '' : chess.turn() === c ? '<div class="status check">체크! 킹을 지키세요</div>' : helpOf(seat).danger ? '<div class="status check">킹이 위험해요!</div>' : '';
  const msgs = ui.msgs[seat].map(m => `<div class="msg ${m.kind}">${m.title ? `<span class="t">${m.title}</span>` : ''}${m.text}</div>`).join('');
  const clockHtml = game.clock.enabled ? `<div class="clock">${fmt(clockMs(c))}</div>` : '';

  v.panel.innerHTML = `
    <div class="p-head">
      <span class="dot ${c}"></span>
      <span class="name">${esc(nameOf(seat))}</span>
      <span class="turn-badge">${myTurn ? '내 차례예요' : c === 'w' ? '흰 말' : '검은 말'}</span>
      <span class="captured">${capHtml}</span>
    </div>
    <div class="p-tools">${clockHtml}${hintBtn(seat)}<button class="icon-btn" data-act="menu" aria-label="메뉴">☰</button></div>
    <div class="msg-area">${check}${msgs}</div>
    <div class="actions">${actionsHtml(seat)}</div>`;
}

// 힌트 버튼: 💡 남은 횟수
const hintsLeft = seat => Math.max(0, (settings.hints[seat] || 0) - (game.hintsUsed?.[seat] || 0));
function hintBtn(seat) {
  if (!settings.hints[seat] || game.result) return '';
  const ok = hintsLeft(seat) > 0 && chess.turn() === colorOf(seat) && !game.pending && !game.paused;
  return `<button class="btn hint-btn" data-act="hint" ${ok ? '' : 'disabled'}>💡 힌트 ${hintsLeft(seat)}</button>`;
}
function giveHint(seat) {
  if (hintsLeft(seat) <= 0 || chess.turn() !== colorOf(seat) || game.result) return;
  const m = bestMove(chess);
  if (!m) return;
  game.hintsUsed[seat] = (game.hintsUsed[seat] || 0) + 1;
  saveGame();
  ui.hint = { seat, from: m.from, to: m.to };
  ui.selected = null; ui.targets = [];
  render();
  sound('ping');
  const name = PIECE_NAME[m.piece];
  const text = m.captured === 'k' ? '상대 킹을 잡을 수 있어요! 잡으면 이겨요!'
    : m.captured ? `${josa(name, '이가') === name + '이' ? name + '으로' : name + '로'} 상대 ${josa(PIECE_NAME[m.captured], '을를')} 잡아 보세요!`
    : `${josa(name, '을를')} 초록 화살표 쪽으로 옮겨 보세요.`;
  setMsg(seat, text, 'tip', `💡 힌트 (남은 힌트 ${hintsLeft(seat)}개)`, 15000);
}

function actionsHtml(seat) {
  const c = colorOf(seat);
  if (game.result) {
    return `<button class="btn primary" data-act="new">새 게임</button><button class="btn" data-act="replay-last">기보 보기</button>`;
  }
  const p = game.pending;
  if (p) {
    const what = p.type === 'undo' ? '무르기' : '무승부';
    if (p.by === c) return `<div class="note">${what} 요청을 보냈어요…</div><button class="btn wide" data-act="cancel-req">요청 취소</button>`;
    return `<div class="note">${esc(josa(nameOf(other(seat)), '이가'))} ${what}를 원해요</div>
      <button class="btn primary" data-act="accept">${p.type === 'undo' ? '허락' : '수락'}</button>
      <button class="btn" data-act="decline">거절</button>`;
  }
  if (ui.confirmResign[seat]) {
    return `<div class="note">정말 기권할까요?</div>
      <button class="btn danger" data-act="resign-yes">기권</button>
      <button class="btn" data-act="resign-no">취소</button>`;
  }
  const canUndo = game.moves.length >= (c === 'w' ? 1 : 2);
  const started = game.moves.length > 0;
  return `<button class="btn" data-act="undo" ${canUndo ? '' : 'disabled'}>무르기 요청</button>
    <button class="btn" data-act="draw" ${started ? '' : 'disabled'}>무승부 제안</button>
    <button class="btn wide" data-act="resign" ${started ? '' : 'disabled'}>기권</button>`;
}
// 받침에 따라 조사 고르기: josa('아빠','이가') → '아빠가', josa('아들','이가') → '아들이'
function josa(word, pair) {
  const ch = String(word).charCodeAt(String(word).length - 1);
  const jong = ch >= 0xac00 && ch <= 0xd7a3 && (ch - 0xac00) % 28 > 0;
  return word + (jong ? pair[0] : pair[1]);
}
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// 패널 메시지: 가장 최근 것 하나만 보인다
function setMsg(seat, text, kind = 'info', title = '', ms = 7000) {
  const m = { text, kind, title };
  ui.msgs[seat] = [m];
  renderPanel(seat);
  if (ms) setTimeout(() => {
    if (!ui.msgs[seat].includes(m)) return;
    ui.msgs[seat] = [];
    renderPanel(seat);
  }, ms);
}

/* =========================================================
 * 패널 버튼
 * ======================================================= */
function onPanel(seat, e) {
  const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
  unlockAudio();
  const c = colorOf(seat);
  switch (b.dataset.act) {
    case 'menu': openMenu(seat); break;
    case 'hint': giveHint(seat); break;
    case 'undo':
    case 'draw':
      game.pending = { type: b.dataset.act, by: c }; stopClock(); saveGame(); render();
      sound('ping'); break;
    case 'cancel-req': case 'decline': {
      const declined = b.dataset.act === 'decline' ? game.pending : null;
      game.pending = null; runClock(); saveGame(); render();
      if (declined) setMsg(other(seat), `${esc(josa(nameOf(seat), '이가'))} ${declined.type === 'undo' ? '무르기' : '무승부'}를 거절했어요.`, 'info', '', 4000);
      break;
    }
    case 'accept': acceptPending(); break;
    case 'resign': ui.confirmResign[seat] = true; renderPanel(seat); break;
    case 'resign-no': ui.confirmResign[seat] = false; renderPanel(seat); break;
    case 'resign-yes': ui.confirmResign[seat] = false; endGame(opp(c), 'resign', c); break;
    case 'new': openNewGame(seat); break;
    case 'replay-last': { const h = load(KEY.history, []); if (h[0]) openReplay(seat, h[0]); break; }
  }
}

function acceptPending() {
  const p = game.pending; game.pending = null;
  if (p.type === 'draw') { endGame(null, 'agreement'); return; }
  // 무르기: 요청한 사람의 마지막 수까지 되돌린다
  const lastColor = opp(chess.turn());
  const n = lastColor === p.by ? 1 : 2;
  for (let i = 0; i < n && game.moves.length; i++) { chess.undo(); game.moves.pop(); }
  if (game.moves.length === 0) { game.clock.started = false; game.clock.running = false; }
  ui.selected = null; ui.targets = []; ui.hint = null;
  runClock(); saveGame(); render();
  sound('undo');
  setMsg(seatOf(p.by), '무르기를 했어요. 다시 두세요!', 'tip', '', 4000);
}

/* =========================================================
 * 말 옮기기: 각자 자기 판에서, 자기 차례에만
 * ======================================================= */
function onSquare(seat, sq, el) {
  unlockAudio();
  if (!game || game.result || game.pending || game.paused || ui.modalOpen) return;
  const turn = chess.turn();
  if (seatOf(turn) !== seat) { setMsg(seat, `지금은 ${esc(nameOf(other(seat)))} 차례예요.`, 'info', '', 2500); return; }
  const p = chess.get(sq);
  ui.confirmResign = { bottom: false, top: false };

  if (ui.selected) {
    if (sq === ui.selected) { ui.selected = null; ui.targets = []; render(); return; }
    const mv = ui.targets.filter(m => m.to === sq);
    if (mv.length) {
      if (mv.some(m => m.isPromotion())) openPromotion(ui.selected, sq, turn);
      else doMove({ from: ui.selected, to: sq });
      return;
    }
    if (p && p.color === turn) { select(seat, sq); return; }
    // 둘 수 없는 수
    el.classList.remove('bad'); el.getBoundingClientRect(); el.classList.add('bad');
    sound('bad');
    if (helpOf(seat).reasons) setMsg(seat, explainIllegal(ui.selected, sq), 'warn', '여기로는 갈 수 없어요');
    return;
  }
  if (p && p.color === turn) select(seat, sq);
}

function select(seat, sq) {
  const turn = chess.turn();
  ui.selected = sq;
  ui.targets = movesFrom(chess, sq);
  render();
  sound('select');
  const h = helpOf(seat);
  if (!ui.targets.length && h.reasons) {
    const p = chess.get(sq);
    setMsg(seat, `이 ${PIECE_TOPIC[p.type]} 지금 갈 수 있는 칸이 없어요. 다른 말에 막혀 있어요.`, 'warn', '움직일 수 없어요');
  }
  if (h.special) {
    const shown = game.tipsShown[turn];
    const tip = (key, title, text) => { if (!shown[key]) { shown[key] = true; saveGame(); setMsg(seat, text, 'tip', title, 12000); } };
    if (ui.targets.some(m => m.isKingsideCastle() || m.isQueensideCastle()))
      tip('castle', '캐슬링을 할 수 있어요!', '킹을 룩 쪽으로 두 칸 옮기면, 룩이 킹을 뛰어넘어 반대쪽에 붙어요. 킹을 안전하게 숨기고 룩을 꺼내는 수예요.');
    if (ui.targets.some(m => m.isEnPassant()))
      tip('ep', '앙파상을 할 수 있어요!', '상대 폰이 방금 두 칸 앞으로 와서 내 폰 바로 옆에 섰어요. 그 폰이 한 칸만 왔다고 치고, 대각선으로 가서 잡을 수 있어요. 바로 지금만 할 수 있어요!');
    if (ui.targets.some(m => m.isPromotion()))
      tip('promo', '프로모션!', '폰이 끝 줄에 도착하면 퀸, 룩, 비숍, 나이트 중 하나로 바뀌어요. 보통은 가장 강한 퀸을 골라요.');
  }
}

function doMove({ from, to, promotion }) {
  const wasCheck = chess.inCheck();
  const mv = playMove(chess, { from, to, promotion });
  if (!mv) return;
  const ck = game.clock;
  if (ck.enabled) {
    if (ck.started) {
      ck.ms[mv.color] -= Date.now() - ck.last;
      ck.ms[mv.color] += ck.inc * 1000;
      ck.last = Date.now();
    } else {
      // 첫 수를 둔 뒤부터 시계가 간다
      ck.started = true; ck.running = true; ck.last = Date.now();
    }
  }
  game.moves.push({ from: mv.from, to: mv.to, promotion: mv.promotion });
  ui.selected = null; ui.targets = []; ui.hint = null;
  ui.msgs = { bottom: [], top: [] };
  saveGame();
  render(mv);

  // 효과음 (체크메이트 소리는 endGame에서)
  if (chess.isCheckmate()) { /* 없음 */ }
  else if (chess.inCheck()) sound('check');
  else if (mv.isCapture()) sound('capture');
  else if (mv.isPromotion()) sound('promote');
  else if (mv.isKingsideCastle() || mv.isQueensideCastle()) sound('castle');
  else sound('move');

  // 특수 규칙 설명
  const mover = seatOf(mv.color);
  for (const s of SEATS) {
    if (!helpOf(s).special) continue;
    const who = s === mover ? '' : `${esc(nameOf(mover))}: `;
    if (mv.isKingsideCastle() || mv.isQueensideCastle())
      setMsg(s, `${who}킹과 룩이 한 번에 움직였어요. ${mv.isKingsideCastle() ? '킹 쪽(짧은)' : '퀸 쪽(긴)'} 캐슬링이에요.`, 'tip', '캐슬링!');
    else if (mv.isEnPassant())
      setMsg(s, `${who}옆으로 지나간 폰을 대각선으로 잡았어요.`, 'tip', '앙파상!');
    else if (mv.isPromotion())
      setMsg(s, `${who}폰이 끝까지 가서 ${PIECE_SUBJ[mv.promotion]} 되었어요.`, 'tip', '프로모션!');
  }
  const myKing = findKing(mv.color);
  if (mv.captured !== 'k' && myKing && chess.isAttacked(myKing, opp(mv.color))) {
    // 킹을 안 지키고 둔 경우: '잡힐 위험 표시'를 켠 사람에게만 알려 준다
    const why = wasCheck ? '킹을 안 지켰어요!'
      : mv.piece === 'k' ? '킹이 상대 말이 노리는 칸으로 갔어요!'
      : '그 말이 비켜서 뒤에 있던 킹이 공격받게 됐어요!';
    if (helpOf(mover).danger) setMsg(mover, `${why} 상대가 킹을 잡을 수 있어요.`, 'warn', '⚠️ 킹이 위험해요', 9000);
    if (helpOf(other(mover)).danger) setMsg(other(mover), '상대 킹을 잡을 수 있어요! 잡으면 이겨요.', 'tip', '👑 기회!', 9000);
  } else if (!chess.isCheckmate() && chess.inCheck()) {
    const checked = seatOf(chess.turn());
    setMsg(checked, '킹이 공격받고 있어요. 킹을 피하거나, 막거나, 공격하는 말을 잡는 게 좋아요. 안 지키면 상대가 킹을 잡을 수 있어요.', 'warn', '체크!', 9000);
  }

  // 게임 끝?
  if (mv.captured === 'k') endGame(mv.color, 'kingcapture');
  else if (chess.isCheckmate()) endGame(mv.color, 'checkmate');
  else if (chess.isStalemate()) endGame(null, 'stalemate');
  else if (chess.isInsufficientMaterial()) endGame(null, 'insufficient');
  else if (chess.isThreefoldRepetition()) endGame(null, 'threefold');
  else if (chess.isDrawByFiftyMoves()) endGame(null, 'fifty');
}

/* ---------- 왜 안 되는지 설명 ---------- */
function findKingIn(c, color) {
  for (const rank of c.board()) for (const p of rank) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}
function pathClear(from, to) {
  const f1 = FILES.indexOf(from[0]), r1 = +from[1], f2 = FILES.indexOf(to[0]), r2 = +to[1];
  const df = Math.sign(f2 - f1), dr = Math.sign(r2 - r1);
  let f = f1 + df, r = r1 + dr;
  while (f !== f2 || r !== r2) {
    if (chess.get(FILES[f] + r)) return false;
    f += df; r += dr;
  }
  return true;
}
const HOW = {
  k: '킹은 모든 방향으로 한 칸씩만 갈 수 있어요.',
  q: '퀸은 가로, 세로, 대각선으로 원하는 만큼 갈 수 있어요.',
  r: '룩은 가로와 세로로만 갈 수 있어요.',
  b: '비숍은 대각선으로만 갈 수 있어요.',
  n: '나이트는 "ㄱ"자 모양(두 칸 가고 옆으로 한 칸)으로만 가요.',
  p: '폰은 앞으로 한 칸(처음에는 두 칸까지) 가고, 잡을 때만 대각선 앞으로 가요.',
};
function explainIllegal(from, to) {
  const p = chess.get(from), t = chess.get(to);
  const c = p.color;
  const df = FILES.indexOf(to[0]) - FILES.indexOf(from[0]);
  const dr = (+to[1] - +from[1]) * (c === 'w' ? 1 : -1); // 내 쪽에서 본 앞 방향
  const adf = Math.abs(df), adr = Math.abs(dr);
  let geom = false;

  switch (p.type) {
    case 'n': geom = (adf === 1 && adr === 2) || (adf === 2 && adr === 1); break;
    case 'b': geom = adf === adr && adf > 0; break;
    case 'r': geom = (adf === 0) !== (adr === 0); break;
    case 'q': geom = (adf === adr && adf > 0) || ((adf === 0) !== (adr === 0)); break;
    case 'k':
      if (adr === 0 && adf === 2 && from === (c === 'w' ? 'e1' : 'e8')) return explainCastle(c, df > 0 ? 'k' : 'q');
      geom = Math.max(adf, adr) === 1; break;
    case 'p': {
      const startRank = c === 'w' ? '2' : '7';
      let why = '';
      if (df === 0 && dr === 1) { geom = !t; if (t) why = '폰은 바로 앞에 말이 있으면 앞으로 갈 수 없어요. 폰은 앞에 있는 말을 잡지 못해요.'; }
      else if (df === 0 && dr === 2) {
        if (from[1] !== startRank) why = '폰은 처음 움직일 때만 두 칸 갈 수 있어요.';
        else { geom = !t && pathClear(from, to); if (!geom) why = '폰 앞이 막혀 있어서 갈 수 없어요.'; }
      } else if (adf === 1 && dr === 1) {
        geom = !!t && t.color !== c;
        if (!t) why = '폰은 잡을 말이 있을 때만 대각선으로 갈 수 있어요.';
      } else if (dr < 0) why = '폰은 뒤로 갈 수 없어요. 앞으로만 가요!';
      else if (dr === 0) why = '폰은 옆으로 갈 수 없어요. 앞으로만 가요!';
      if (why) return why;
      break;
    }
  }
  if (geom && ['b', 'r', 'q'].includes(p.type) && !pathClear(from, to))
    return `가는 길에 다른 말이 있어요. ${PIECE_TOPIC[p.type]} 다른 말을 뛰어넘을 수 없어요. (뛰어넘을 수 있는 건 나이트뿐이에요)`;
  if (!geom) return HOW[p.type];

  return '지금은 그쪽으로 갈 수 없어요.';
}
function explainCastle(c, side) {
  const rights = chess.getCastlingRights(c);
  const r = c === 'w' ? '1' : '8';
  if (!rights[side]) return '킹이나 그쪽 룩이 이미 한 번 움직였어요. 캐슬링은 킹과 룩이 둘 다 한 번도 안 움직였을 때만 할 수 있어요.';
  const between = side === 'k' ? ['f', 'g'] : ['b', 'c', 'd'];
  if (between.some(f => chess.get(f + r))) return '킹과 룩 사이에 다른 말이 있어요. 사이가 비어 있어야 캐슬링할 수 있어요.';
  if (chess.inCheck()) return '체크를 받고 있을 때는 캐슬링할 수 없어요.';
  const pass = side === 'k' ? ['f', 'g'] : ['d', 'c'];
  if (pass.some(f => chess.isAttacked(f + r, opp(c)))) return '킹이 지나가거나 도착하는 칸을 상대 말이 노리고 있어서 캐슬링할 수 없어요.';
  return '지금은 캐슬링할 수 없어요.';
}

/* =========================================================
 * 게임 끝
 * ======================================================= */
const REASON = {
  checkmate: '체크메이트!',
  resign: '기권',
  timeout: '시간 초과',
  'timeout-draw': '시간 초과 — 하지만 상대가 체크메이트할 말이 없어서 무승부',
  stalemate: '스테일메이트 — 둘 수 있는 수가 없지만 체크도 아니라서 무승부',
  insufficient: '양쪽 다 체크메이트할 말이 부족해서 무승부',
  threefold: '같은 배치가 세 번 나와서 무승부',
  fifty: '50수 동안 잡기도 폰 이동도 없어서 무승부',
  agreement: '서로 합의한 무승부',
  kingcapture: '킹을 잡았어요!',
};

function endGame(winner, reason, loserColor) {
  if (game.result) return;
  stopClock();
  game.pending = null;
  game.result = { winner, reason, loser: loserColor ?? (winner ? opp(winner) : null) };
  saveGame();

  // 기록
  const names = { w: nameOf(seatOf('w')), b: nameOf(seatOf('b')) };
  const hist = load(KEY.history, []);
  chess.setHeader('Event', '아빠와 아들 체스');
  chess.setHeader('Date', new Date().toISOString().slice(0, 10).replace(/-/g, '.'));
  chess.setHeader('White', names.w); chess.setHeader('Black', names.b);
  chess.setHeader('Result', winner === 'w' ? '1-0' : winner === 'b' ? '0-1' : '1/2-1/2');
  hist.unshift({ date: Date.now(), names, moves: game.moves, result: game.result, pgn: chess.pgn() });
  save(KEY.history, hist.slice(0, 200));

  const stats = load(KEY.stats, {});
  const key = [names.w, names.b].sort().join('|');
  const st = stats[key] ??= { wins: {}, draws: 0 };
  if (winner) st.wins[names[winner]] = (st.wins[names[winner]] || 0) + 1; else st.draws++;
  save(KEY.stats, stats);

  render();
  if (reason === 'checkmate' || reason === 'kingcapture') { sound('mate'); showMateText(reason === 'kingcapture' ? '킹을 잡았다!' : '체크메이트!'); setTimeout(confetti, 900); }
  else if (winner) sound('win');
  else sound('draw');
  setTimeout(showEndBanner, reason === 'checkmate' || reason === 'kingcapture' ? 2600 : 200);
}

function mateInfo() {
  const loser = chess.turn();
  const king = findKing(loser);
  return { king, checkers: chess.attackers(king, opp(loser)) };
}
function mateExplain() {
  const { checkers } = mateInfo();
  if (checkers.length > 1) return '두 기물이 동시에 킹을 공격하고 있어요. 킹이 도망갈 칸이 없어요!';
  const t = chess.get(checkers[0]).type;
  return `${PIECE_SUBJ[t]} 킹을 공격하고 있는데, 킹이 도망갈 칸도 없고 막거나 잡을 수도 없어요!`;
}
const MATE_EMOJI = { toilet: ' 🚽', space: ' 🚀' };
function showMateText(text) {
  for (const s of SEATS) {
    const d = document.createElement('div');
    d.className = 'mate-text';
    d.innerHTML = `<div class="mt">${text}${MATE_EMOJI[settings.theme] ?? ''}</div>`;
    view[s].fx.appendChild(d);
    setTimeout(() => d.remove(), 2600);
  }
}

// 판 위에 뜨는 창(게임 끝 / 일시정지). 자리마다 하나씩
let overlays = [];
function clearOverlays() { for (const o of overlays) o.remove(); overlays = []; }
function addOverlay(seat, cls, html, onClick) {
  const o = document.createElement('div');
  o.className = 'overlay ' + cls;
  o.innerHTML = html;
  o.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) onClick(b.dataset.act, o); });
  view[seat].wrap.appendChild(o);
  overlays.push(o);
}

function showEndBanner() {
  clearOverlays();
  if (!game.result) return;
  const { winner, reason } = game.result;
  for (const seat of SEATS) {
    const c = colorOf(seat);
    let big, sub = REASON[reason];
    if (!winner) big = '무승부 🤝';
    else if (winner === c) big = '🎉 이겼어요!';
    else big = '아쉬워요! 다음엔 이길 거예요 💪';
    if (reason === 'resign') sub = winner === c ? `${esc(josa(nameOf(other(seat)), '이가'))} 기권했어요` : '기권했어요';
    if (reason === 'timeout') sub = winner === c ? `${esc(nameOf(other(seat)))}의 시간이 다 됐어요` : '시간이 다 됐어요';
    if (reason === 'checkmate') {
      big = winner === c ? '🏆 체크메이트! 이겼어요!' : '체크메이트! 아쉬워요 💪';
      sub = `${esc(josa(nameOf(seatOf(winner)), '이가'))} 이겼어요.<br>${mateExplain()}`;
    }
    if (reason === 'kingcapture') {
      big = winner === c ? '👑 킹을 잡았어요! 이겼어요!' : '킹을 잡혔어요! 아쉬워요 💪';
      sub = winner === c ? '상대가 킹을 안 지켰어요.' : '킹이 위험한 채로 둬서 잡혔어요. 다음엔 킹을 꼭 지켜요!';
    }
    addOverlay(seat, 'end', `<div class="banner ${reason === 'checkmate' || reason === 'kingcapture' ? 'mate' : ''}">
      <div class="big">${big}</div><div class="sub">${sub}</div>
      <div class="row">
        <button class="btn primary" data-act="new">새 게임</button>
        <button class="btn" data-act="replay">기보 보기</button>
        <button class="btn" data-act="close">판 보기</button>
      </div></div>`, (act, o) => {
      if (act === 'close') { o.remove(); return; }
      clearOverlays();
      if (act === 'new') openNewGame(seat);
      if (act === 'replay') { const h = load(KEY.history, []); if (h[0]) openReplay(seat, h[0]); }
    });
  }
}

function confetti() {
  const colors = ['#ff5fa2', '#ffd23f', '#3bceac', '#5ab0ff', '#ff7a00', '#a06cff'];
  for (const s of SEATS) for (let i = 0; i < 60; i++) {
    const d = document.createElement('div');
    d.className = 'confetti';
    const a = Math.random() * Math.PI * 2, dist = 30 + Math.random() * 60;
    d.style.setProperty('--dx', `calc(-50% + ${Math.cos(a) * dist}%)`);
    d.style.setProperty('--dy', `calc(-50% + ${Math.sin(a) * dist}%)`);
    d.style.setProperty('--rot', `${Math.random() * 900 - 450}deg`);
    d.style.background = colors[i % colors.length];
    d.style.animationDelay = Math.random() * .25 + 's';
    view[s].fx.appendChild(d);
    setTimeout(() => d.remove(), 2400);
  }
}

/* =========================================================
 * 일시정지 (앱을 벗어나면 시계 멈춤)
 * ======================================================= */
function pause() {
  if (!game || game.result || !game.clock.running) return;
  stopClock(); game.paused = true; saveGame(); showPause();
}
function showPause() {
  clearOverlays();
  for (const seat of SEATS) {
    addOverlay(seat, 'pause', '<div class="banner"><div class="big">⏸ 일시정지</div><div class="sub">시계가 멈췄어요</div><div class="row"><button class="btn primary" data-act="resume">계속하기</button></div></div>', () => {
      unlockAudio();
      game.paused = false; clearOverlays(); runClock(); saveGame(); render();
    });
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
  else requestWakeLock();
});

/* =========================================================
 * 모달 (위쪽 자리 사람이 열면 그 사람 쪽으로 돌려서)
 * ======================================================= */
const elModals = document.getElementById('modals');
function openModal(seat, html, { wide = false, onClick, onMount } = {}) {
  closeModal();
  const m = document.createElement('div');
  m.className = 'modal' + (seat === 'top' ? ' rot' : '');
  m.innerHTML = `<div class="sheet ${wide ? 'wide' : ''}">${html}</div>`;
  m.addEventListener('click', e => {
    if (e.target === m) { closeModal(); return; }
    const b = e.target.closest('[data-act]');
    if (b && b.dataset.act === 'close') { closeModal(); return; }
    if (b && onClick) onClick(b, m);
  });
  elModals.appendChild(m);
  ui.modalOpen = true;
  onMount?.(m);
  return m;
}
function closeModal() { elModals.innerHTML = ''; ui.modalOpen = false; }

function openMenu(seat) {
  const canPause = game.clock.running && !game.result;
  openModal(seat, `
    <h2>메뉴</h2>
    <div class="menu-list">
      <button class="btn" data-act="new">♟ 새 게임</button>
      ${canPause ? '<button class="btn" data-act="pause">⏸ 시계 멈추기</button>' : ''}
      <button class="btn" data-act="history">📜 지난 게임 다시보기</button>
      <button class="btn" data-act="stats">🏆 전적</button>
      <button class="btn" data-act="settings">⚙️ 설정</button>
      ${isInstalled() ? '' : '<button class="btn" data-act="install">📲 앱으로 설치 (전체화면)</button>'}
      <button class="btn" data-act="fullscreen">⛶ 전체화면</button>
      <button class="btn" data-act="close">닫기</button>
    </div>`, {
    onClick(b) {
      const a = b.dataset.act;
      if (a === 'new') openNewGame(seat);
      if (a === 'pause') { closeModal(); pause(); }
      if (a === 'history') openHistory(seat);
      if (a === 'stats') openStats(seat);
      if (a === 'settings') openSettings(seat);
      if (a === 'install') installApp(seat);
      if (a === 'fullscreen') {
        closeModal();
        document.documentElement.requestFullscreen?.().then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
      }
    },
  });
}

/* ---------- 새 게임 ---------- */
const MIN_STEPS = [1, 3, 5, 10, 15, 20, 30, 45, 60];
const INC_STEPS = [0, 2, 3, 5, 10];
function openNewGame(seat) {
  const inProgress = game && !game.result && game.moves.length > 0;
  let whiteSeat = 'top';   // 흰 말(먼저 두기)은 기본으로 서진이(오른쪽 판)
  const ck = structuredClone(settings.clock);
  const step = (arr, v, d) => arr[Math.max(0, Math.min(arr.length - 1, arr.indexOf(v) + d))] ?? arr[3];
  const draw = m => {
    m.querySelector('.sheet').innerHTML = `
      <h2>새 게임</h2>
      <h3>누가 흰 말을 할까요? (흰 말이 먼저 둬요)</h3>
      <div class="seg">
        ${SEATS.map(s => `<button class="btn ${whiteSeat === s ? 'on' : ''}" data-act="white" data-seat="${s}">${esc(nameOf(s))}</button>`).join('')}
      </div>
      <h3>체스 시계</h3>
      <div class="toggle-row">시계 사용 <button class="switch ${ck.enabled ? 'on' : ''}" data-act="clock"></button></div>
      ${ck.enabled ? `
        ${SEATS.map(s => `
          <div class="toggle-row">${esc(nameOf(s))}의 시간
            <div class="stepper"><button class="btn" data-act="min" data-seat="${s}" data-d="-1">−</button><span class="val">${ck[s]}분</span><button class="btn" data-act="min" data-seat="${s}" data-d="1">+</button></div>
          </div>`).join('')}
        <div class="toggle-row"><span>한 수 둘 때마다 추가 시간<small>0초면 추가 시간 없음</small></span>
          <div class="stepper"><button class="btn" data-act="inc" data-d="-1">−</button><span class="val">${ck.inc}초</span><button class="btn" data-act="inc" data-d="1">+</button></div>
        </div>` : ''}
      ${inProgress ? '<div class="warn-text">지금 두고 있는 게임은 기록되지 않고 끝나요.</div>' : ''}
      <div class="row" style="margin-top:22px">
        <button class="btn grow" data-act="close">취소</button>
        <button class="btn primary grow" data-act="start">시작!</button>
      </div>`;
  };
  openModal(seat, '', {
    onMount: draw,
    onClick(b, m) {
      const a = b.dataset.act;
      if (a === 'white') whiteSeat = b.dataset.seat;
      if (a === 'clock') ck.enabled = !ck.enabled;
      if (a === 'min') ck[b.dataset.seat] = step(MIN_STEPS, ck[b.dataset.seat], +b.dataset.d);
      if (a === 'inc') ck.inc = step(INC_STEPS, ck.inc, +b.dataset.d);
      if (a === 'start') {
        settings.clock = ck; saveSettings();
        closeModal();
        startNewGame({ whiteSeat, clock: ck });
        return;
      }
      draw(m);
    },
  });
}

/* ---------- 설정 ---------- */
const HELP_ITEMS = [
  ['moves', '둘 수 있는 칸 표시', '말을 누르면 갈 수 있는 칸에 점이 생겨요'],
  ['danger', '잡힐 위험 표시', '상대에게 잡힐 수 있는 내 말에 ! 표시'],
  ['reasons', '안 되는 수 설명', '왜 거기로 못 가는지 알려줘요'],
  ['special', '특수 규칙 설명', '캐슬링, 앙파상, 프로모션 설명'],
];
function openSettings(seat) {
  const draw = m => {
    m.querySelector('.sheet').innerHTML = `
      <h2>설정</h2>
      <div class="cols">
        ${SEATS.map(s => `<div>
          <h3>${s === 'bottom' ? '왼쪽 판' : '오른쪽 판'} 사람 이름</h3>
          <input class="name-input" data-seat="${s}" maxlength="10" value="${esc(settings.names[s])}">
          <h3>${esc(nameOf(s))}에게 보여줄 도움</h3>
          ${HELP_ITEMS.map(([k, t, d]) => `<div class="toggle-row"><span>${t}<small>${d}</small></span><button class="switch ${settings.help[s][k] ? 'on' : ''}" data-act="help" data-seat="${s}" data-k="${k}"></button></div>`).join('')}
          <div class="toggle-row"><span>💡 힌트<small>한 판에 쓸 수 있는 횟수</small></span>
            <div class="seg">${[0, 3, 5, 10].map(n => `<button class="btn ${settings.hints[s] === n ? 'on' : ''}" data-act="hints" data-seat="${s}" data-n="${n}">${n || '끔'}</button>`).join('')}</div></div>
        </div>`).join('')}
      </div>
      <h3>테마</h3>
      <div class="seg">${THEMES.map(([k, t]) => `<button class="btn ${settings.theme === k ? 'on' : ''}" data-act="theme" data-k="${k}">${t}</button>`).join('')}</div>
      <h3>기타</h3>
      <div class="toggle-row">효과음 <button class="switch ${settings.sound ? 'on' : ''}" data-act="sound"></button></div>
      <div class="toggle-row">음량
        <div class="seg">${[[1, '작게'], [2, '보통'], [3, '크게']].map(([v, t]) => `<button class="btn ${settings.volume === v ? 'on' : ''}" data-act="volume" data-v="${v}">${t}</button>`).join('')}
          <button class="btn" data-act="soundtest">🔊 들어보기</button></div>
      </div>
      <div class="toggle-row"><span>칸 좌표 표시<small>a~h, 1~8</small></span><button class="switch ${settings.coords ? 'on' : ''}" data-act="coords"></button></div>
      <div class="row" style="margin-top:22px"><button class="btn primary grow" data-act="close">완료</button></div>`;
    m.querySelectorAll('.name-input').forEach(inp => inp.addEventListener('input', () => {
      settings.names[inp.dataset.seat] = inp.value.trim() || (inp.dataset.seat === 'bottom' ? '아빠' : '아들');
      saveSettings(); render();
    }));
  };
  openModal(seat, '', {
    wide: true,
    onMount: draw,
    onClick(b, m) {
      const a = b.dataset.act;
      if (a === 'help') settings.help[b.dataset.seat][b.dataset.k] = !settings.help[b.dataset.seat][b.dataset.k];
      if (a === 'theme') { settings.theme = b.dataset.k; unlockAudio(); sound('capture'); }
      if (a === 'volume') { settings.volume = +b.dataset.v; unlockAudio(); sound('move'); }
      if (a === 'soundtest') { unlockAudio(); ['move', 'capture', 'check', 'win'].forEach((k, n) => setTimeout(() => sound(k), n * 900)); return; }
      if (a === 'sound') settings.sound = !settings.sound;
      if (a === 'coords') settings.coords = !settings.coords;
      if (a === 'hints') settings.hints[b.dataset.seat] = +b.dataset.n;
      saveSettings(); render(); draw(m);
    },
  });
}

/* ---------- 전적 ---------- */
function openStats(seat) {
  const draw = m => {
    const stats = load(KEY.stats, {});
    const a = nameOf('bottom'), b = nameOf('top');
    const st = stats[[a, b].sort().join('|')] ?? { wins: {}, draws: 0 };
    const total = (st.wins[a] || 0) + (st.wins[b] || 0) + st.draws;
    m.querySelector('.sheet').innerHTML = `
      <h2>🏆 전적</h2>
      <div class="stat-big">${esc(a)} ${st.wins[a] || 0}승 · ${esc(b)} ${st.wins[b] || 0}승 · 무승부 ${st.draws}</div>
      <div class="empty">지금까지 ${total}판을 뒀어요.</div>
      <div class="row" style="margin-top:12px">
        <button class="btn danger" data-act="reset">전적 지우기</button>
        <span class="grow"></span>
        <button class="btn primary" data-act="close">닫기</button>
      </div>`;
  };
  let armed = false;
  openModal(seat, '', {
    onMount: draw,
    onClick(b, m) {
      if (b.dataset.act !== 'reset') return;
      if (!armed) { armed = true; b.textContent = '한 번 더 누르면 지워져요'; return; }
      const stats = load(KEY.stats, {});
      delete stats[[nameOf('bottom'), nameOf('top')].sort().join('|')];
      save(KEY.stats, stats); armed = false; draw(m);
    },
  });
}

/* ---------- 지난 게임 / 기보 다시보기 ---------- */
const RESULT_TEXT = r => !r ? '' : r.winner ? (r.winner === 'w' ? '흰 말 승' : '검은 말 승') : '무승부';
function openHistory(seat) {
  const hist = load(KEY.history, []);
  openModal(seat, `
    <h2>📜 지난 게임</h2>
    <div class="hist-list">
      ${hist.length ? hist.map((g, i) => {
        const d = new Date(g.date);
        const winnerName = g.result.winner ? g.names[g.result.winner] + ' 승리' : '무승부';
        return `<button class="hist-item" data-act="open" data-i="${i}">
          <span><b>${esc(g.names.w)}(흰) vs ${esc(g.names.b)}(검)</b><br>${d.getMonth() + 1}월 ${d.getDate()}일 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')} · ${Math.ceil(g.moves.length / 2)}수</span>
          <span><b>${esc(winnerName)}</b><br>${REASON[g.result.reason]?.split(' —')[0] ?? ''}</span>
        </button>`;
      }).join('') : '<div class="empty">아직 끝난 게임이 없어요.</div>'}
    </div>
    <div class="row" style="margin-top:18px"><button class="btn primary grow" data-act="close">닫기</button></div>`, {
    onClick(b) { if (b.dataset.act === 'open') openReplay(seat, hist[+b.dataset.i]); },
  });
}

function openReplay(seat, g) {
  const c = new Chess();
  const steps = [{ fen: c.fen(), last: null }];   // 각 수 이후의 판
  const sans = [];
  for (const m of g.moves) { const mv = playMove(c, m); if (!mv) break; sans.push(mv.san); steps.push({ fen: c.fen(), last: mv }); }
  let i = steps.length - 1;
  let whiteBottom = true;
  const draw = m => {
    const b = new Chess(steps[i].fen, { skipValidation: true });
    const last = steps[i].last;
    let sq = '';
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      const name = whiteBottom ? FILES[col] + (8 - row) : FILES[7 - col] + (row + 1);
      const p = b.get(name);
      const hl = last && (last.from === name || last.to === name) ? 'last' : '';
      const chk = b.inCheck() && p && p.type === 'k' && p.color === b.turn() ? 'check' : '';
      sq += `<div class="sq ${(row + col) % 2 ? 'd' : 'l'} ${hl} ${chk}"><div class="hl"></div>${p ? pieceSVG(p.type, p.color) : ''}</div>`;
    }
    let list = '';
    for (let k = 0; k < sans.length; k++) {
      if (k % 2 === 0) list += `<span class="no">${k / 2 + 1}.</span>`;
      list += `<span class="mv ${k + 1 === i ? 'cur' : ''}" data-act="go" data-i="${k + 1}">${sans[k]}</span> `;
    }
    m.querySelector('.sheet').innerHTML = `
      <h2>${esc(g.names.w)}(흰) vs ${esc(g.names.b)}(검) — ${RESULT_TEXT(g.result)}</h2>
      <div class="replay">
        <div class="mini-board">${sq}</div>
        <div>
          <div class="stat-big" style="font-size:24px;padding:4px 0 12px">${i === 0 ? '처음 배치' : `${Math.ceil(i / 2)}번째 수 / 전체 ${Math.ceil(sans.length / 2)}수`}</div>
          <div class="row" style="margin-bottom:14px">
            <button class="btn grow" data-act="first">⏮</button>
            <button class="btn grow" data-act="prev">◀</button>
            <button class="btn grow" data-act="next">▶</button>
            <button class="btn grow" data-act="end">⏭</button>
          </div>
          <div class="movelist">${list || '<span class="empty">수가 없어요</span>'}</div>
          <div class="sub" style="margin:12px 0;color:#6a5a70">${REASON[g.result.reason] ?? ''}</div>
          <div class="row">
            <button class="btn grow" data-act="flipb">판 돌리기</button>
            <button class="btn grow" data-act="copy">기보 복사</button>
            <button class="btn primary grow" data-act="close">닫기</button>
          </div>
        </div>
      </div>`;
    m.querySelector('.mv.cur')?.scrollIntoView({ block: 'nearest' });
  };
  openModal(seat, '', {
    wide: true,
    onMount: draw,
    onClick(b, m) {
      const a = b.dataset.act;
      if (a === 'first') i = 0;
      if (a === 'prev') i = Math.max(0, i - 1);
      if (a === 'next') i = Math.min(steps.length - 1, i + 1);
      if (a === 'end') i = steps.length - 1;
      if (a === 'go') i = +b.dataset.i;
      if (a === 'flipb') whiteBottom = !whiteBottom;
      if (a === 'copy') { navigator.clipboard?.writeText(g.pgn || '').then(() => { b.textContent = '복사했어요!'; }).catch(() => {}); return; }
      draw(m);
    },
  });
}

/* ---------- 프로모션 ---------- */
function openPromotion(from, to, color) {
  openModal(seatOf(color), `
    <h2>폰이 무엇으로 바뀔까요?</h2>
    <div class="promo-grid">
      ${['q', 'r', 'b', 'n'].map(t => `<div><button data-act="promo" data-t="${t}">${pieceSVG(t, color)}</button><small>${PIECE_NAME[t]}</small></div>`).join('')}
    </div>
    <div class="row" style="margin-top:20px"><button class="btn grow" data-act="close">취소</button></div>`, {
    onClick(b) {
      if (b.dataset.act !== 'promo') return;
      closeModal();
      doMove({ from, to, promotion: b.dataset.t });
    },
  });
}

/* =========================================================
 * 소리 (파일 없이 Web Audio로 만든다). 화장실·우주 테마는 소리도 다르다
 * ======================================================= */
let ac = null;
function unlockAudio() {
  try {
    if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
  } catch { /* 소리 없이 진행 */ }
  requestWakeLock();
}
let master = null;
function out() {
  // 음량 → 컴프레서 → 스피커. 태블릿 스피커에서도 또렷하게 들리도록 압축해서 키운다
  if (!master) {
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 4; comp.attack.value = .002; comp.release.value = .15;
    master = ac.createGain();
    master.connect(comp).connect(ac.destination);
  }
  master.gain.value = { 1: .6, 2: 1.2, 3: 2.2 }[settings.volume] ?? 1.2;
  return master;
}
// 잡음. shape: 소리 크기 모양(0~1 → 0~1). 기본은 '탁' 하고 빨리 사라짐
function noise(t, dur, { vol = .5, type = 'bandpass', freq = 1800, q = 1, toFreq, shape = x => Math.pow(1 - x, 6) } = {}) {
  const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * shape(i / d.length);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (toFreq) f.frequency.exponentialRampToValueAtTime(toFreq, t + dur);
  const g = ac.createGain(); g.gain.value = vol;
  src.connect(f).connect(g).connect(out());
  src.start(t);
}
function tone(t, freq, dur, vol = .2, type = 'sine', toFreq) {
  const o = ac.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (toFreq) o.frequency.exponentialRampToValueAtTime(toFreq, t + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + .005);
  g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g).connect(out());
  o.start(t); o.stop(t + dur + .02);
}
// 나무 말을 판에 내려놓는 "딱" 소리
function clack(t, heavy = 1) {
  noise(t, .035, { vol: .9 * heavy, freq: 2400, q: 1.5 });
  tone(t, 1300, .03, .25 * heavy, 'triangle', 900);
  tone(t, 220 * (heavy > 1 ? .8 : 1), .09, .55 * heavy, 'sine', 90);
}
function bell(t, f, dur = .5, vol = .22) {
  tone(t, f, dur, vol, 'sine');
  tone(t, f * 2.01, dur * .6, vol * .35, 'sine');
  tone(t, f * 3.02, dur * .3, vol * .15, 'sine');
}
// 화장실: 물방울 "뽁"과 변기 물 내리는 "쏴아아"
function plop(t, v = 1) { tone(t, 900, .13, .45 * v, 'sine', 160); tone(t + .015, 1800, .05, .12 * v, 'sine', 700); }
function flush(t) {
  noise(t, 1.5, { vol: .9, type: 'lowpass', freq: 2600, toFreq: 350, q: 2, shape: x => Math.sin(Math.PI * Math.min(1, x * 1.6)) * (1 - x) });
  for (let k = 0; k < 9; k++) plop(t + .5 + Math.random() * .9, .35 + Math.random() * .3);
}
// 우주: 레이저 "퓨웅"과 폭발 "쾅"
function pew(t, v = 1) { tone(t, 1800, .22, .22 * v, 'square', 160); tone(t, 900, .22, .12 * v, 'sawtooth', 120); }
function boom(t) { noise(t, .7, { vol: 1.2, type: 'lowpass', freq: 700, toFreq: 80, shape: x => Math.pow(1 - x, 2) }); tone(t, 110, .6, .55, 'sine', 35); }

function sound(kind) {
  if (!settings.sound || !ac) return;
  const t = ac.currentTime + .01;
  const th = settings.theme;
  if (th === 'toilet') {
    if (kind === 'move') { plop(t); return; }
    if (kind === 'capture') { plop(t); flush(t + .08); return; }
    if (kind === 'castle') { plop(t); plop(t + .14, .8); return; }
    if (kind === 'mate') { flush(t); [392, 523, 659, 784, 1047].forEach((f, k) => bell(t + .9 + k * .12, f, k === 4 ? 1.1 : .35, .24)); return; }
  }
  if (th === 'space') {
    if (kind === 'move') { pew(t); return; }
    if (kind === 'capture') { pew(t, .8); boom(t + .12); return; }
    if (kind === 'castle') { pew(t); pew(t + .15, .8); return; }
    if (kind === 'mate') { boom(t); boom(t + .35); [392, 523, 659, 784, 1047].forEach((f, k) => bell(t + .7 + k * .12, f, k === 4 ? 1.1 : .35, .24)); return; }
  }
  switch (kind) {
    case 'select': tone(t, 900, .04, .12, 'triangle', 700); break;
    case 'move': clack(t); break;
    case 'capture': clack(t, 1.3); clack(t + .07, .8); noise(t + .02, .12, { vol: .4, type: 'lowpass', freq: 600 }); break;
    case 'castle': clack(t); clack(t + .14, .9); break;
    case 'promote': clack(t); [784, 988, 1175, 1568].forEach((f, k) => bell(t + .08 + k * .07, f, .35, .14)); break;
    case 'check': clack(t); bell(t + .06, 988, .35, .25); bell(t + .2, 1319, .5, .25); break;
    case 'bad': tone(t, 180, .18, .3, 'triangle', 120); break;
    case 'ping': bell(t, 784, .35, .2); bell(t + .15, 1175, .45, .2); break;
    case 'undo': tone(t, 880, .12, .2, 'triangle', 600); tone(t + .1, 600, .16, .2, 'triangle', 400); break;
    case 'start': bell(t, 523, .3, .18); bell(t + .12, 784, .5, .2); break;
    case 'tick': tone(t, 1500, .05, .18, 'square'); break;
    case 'mate': clack(t, 1.4); tone(t, 110, .6, .5, 'sine', 55); [392, 523, 659, 784, 1047].forEach((f, k) => bell(t + .35 + k * .12, f, k === 4 ? 1.1 : .35, .24)); break;
    case 'win': [523, 659, 784, 1047, 784, 1047].forEach((f, k) => bell(t + k * .12, f, k === 5 ? .9 : .35, .22)); break;
    case 'draw': bell(t, 659, .4, .2); bell(t + .25, 659, .6, .2); break;
  }
}

/* =========================================================
 * 화면 꺼짐 방지
 * ======================================================= */
let wakeLock = null;
async function requestWakeLock() {
  try { if (!wakeLock && 'wakeLock' in navigator && !document.hidden) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { /* 지원 안 함 */ }
}

/* =========================================================
 * 앱 설치 (PWA)
 * ======================================================= */
let installPrompt = null;
const isInstalled = () => matchMedia('(display-mode: fullscreen)').matches || matchMedia('(display-mode: standalone)').matches;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installPrompt = e;
  if (!isInstalled() && game && !game.moves.length)
    setMsg('bottom', '메뉴(☰) → "앱으로 설치"를 누르면 주소창 없이 전체화면으로 쓸 수 있어요.', 'tip', '📲 앱으로 설치할 수 있어요', 12000);
});
window.addEventListener('appinstalled', () => { installPrompt = null; });
async function installApp(seat) {
  if (installPrompt) {
    closeModal();
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null;
    return;
  }
  openModal(seat, `
    <h2>📲 앱으로 설치하기</h2>
    <p style="font-size:19px;line-height:1.7">
      1. 브라우저 오른쪽 위(또는 아래)의 <b>메뉴 ⋮ / ≡</b>를 눌러요.<br>
      2. <b>"앱 설치"</b> 또는 <b>"홈 화면에 추가"</b>를 눌러요.<br>
      3. 홈 화면에 생긴 <b>체스</b> 아이콘으로 열면 전체화면으로 실행돼요.
    </p>
    <p style="color:#8a7a90">이미 설치했다면 홈 화면의 아이콘으로 열어 주세요.</p>
    <div class="row" style="margin-top:18px"><button class="btn primary grow" data-act="close">알겠어요</button></div>`);
}

/* =========================================================
 * 화면 크기: 늘 가로로 쓴다. 기기가 세로로 인식되면 화면을 90° 돌려서 맞춘다
 * ======================================================= */
function fitScreen() {
  const vw = window.innerWidth, vh = window.innerHeight;
  const rotate = vh > vw;
  document.documentElement.style.setProperty('--W', (rotate ? vh : vw) + 'px');
  document.documentElement.style.setProperty('--H', (rotate ? vw : vh) + 'px');
  elRoot.classList.toggle('rotated', rotate);
}
window.addEventListener('resize', fitScreen);

/* =========================================================
 * 시작
 * ======================================================= */
document.addEventListener('contextmenu', e => e.preventDefault());
fitScreen();
if (!restore()) startNewGame({ whiteSeat: 'top', clock: settings.clock });
else { render(); if (game.paused) showPause(); else if (game.result) showEndBanner(); }
if (sessionStorage.getItem('sjchess.updated')) {
  sessionStorage.removeItem('sjchess.updated');
  setMsg('bottom', '새 버전으로 업데이트했어요.', 'tip', '✨ 업데이트', 5000);
}

/* ---------- 자동 업데이트 ----------
 * 서버에 새 버전(sw.js의 VERSION이 바뀐 것)이 올라오면 앱이 스스로 받아서 새로고침한다.
 * 앱을 켤 때, 다시 화면에 돌아올 때, 켜 둔 동안 10분마다 확인한다.
 * 게임은 저장되어 있으므로 새로고침해도 그대로 이어진다. */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').then(reg => {
    const check = () => { if (navigator.onLine !== false) reg.update().catch(() => {}); };
    check();
    setInterval(check, 10 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  }).catch(() => {});
  let reloading = false;
  const hadController = !!navigator.serviceWorker.controller;   // 처음 방문이면 새로고침하지 않음
  const applyUpdate = () => {
    if (reloading) return;
    // 창이 열려 있거나(프로모션 고르는 중 등) 말을 고르는 중이면 잠시 뒤에
    if (!document.hidden && (ui.modalOpen || ui.selected)) { setTimeout(applyUpdate, 3000); return; }
    reloading = true;
    sessionStorage.setItem('sjchess.updated', '1');
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) applyUpdate(); });
}

// 테스트용
window.__chess = { get chess() { return chess; }, get game() { return game; }, doMove, startNewGame };
