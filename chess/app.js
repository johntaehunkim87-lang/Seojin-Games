import { Chess } from './vendor/chess.js';
import { pieceSVG, pieceCardSVG, PIECE_NAME, PIECE_TOPIC, PIECE_SUBJ, PIECE_VALUE } from './pieces.js?v=11';
import { Link, loadPeerLib, newRoomCode } from './online.js?v=11';

const APP_VERSION = 11;   // sw.js VERSION과 같이 올린다

/* =========================================================
 * 저장
 * ======================================================= */
const KEY = {
  settings: 'sjchess.settings', game: 'sjchess.game', history: 'sjchess.history', stats: 'sjchess.stats',
  online: 'sjchess.online', onlineGame: 'sjchess.onlineGame',
};
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 저장 공간 부족 등 */ } };

const DEFAULT_SETTINGS = {
  names: { bottom: '아빠', top: '아들' },
  help: {
    bottom: { moves: true, danger: false, reasons: true, special: true },
    top: { moves: true, danger: true, reasons: true, special: true },
  },
  theme: 'wood',
  layout: 'auto',
  sound: true,
  flipTop: false,
  pieceStyle: 'turn',     // 'turn' 차례인 사람 쪽으로 회전 | 'card' 위아래 대칭 | 'side' 옆모습 고정
  volume: 2,              // 1 작게, 2 보통, 3 크게
  coords: true,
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
// v2: 위쪽 말 뒤집기 기본값을 끔으로 바꿨으므로 예전 설정도 한 번 끈다
if ((settings.v || 1) < 2) { settings.flipTop = false; settings.v = 2; localStorage.setItem(KEY.settings, JSON.stringify(settings)); }
// v4: 마주 앉은 두 사람 모두 똑바로 보이도록 카드식 대칭 기물을 기본으로
if (settings.v < 4) { settings.pieceStyle = 'card'; settings.v = 4; localStorage.setItem(KEY.settings, JSON.stringify(settings)); }
// v5: 기본 기물 형태를 '차례인 사람 쪽으로 회전'으로
if (settings.v < 5) { settings.pieceStyle = 'turn'; settings.v = 5; localStorage.setItem(KEY.settings, JSON.stringify(settings)); }
// 온라인 대국 중이면 각자 자기 화면을 보므로 기물을 늘 똑바로 세운다
const boardPiece = (t, c) => (!online && settings.pieceStyle === 'card' ? pieceCardSVG(t, c) : pieceSVG(t, c));
const saveSettings = () => save(KEY.settings, settings);

/* =========================================================
 * 상태
 * ======================================================= */
const SEATS = ['bottom', 'top'];
const other = s => (s === 'bottom' ? 'top' : 'bottom');
const opp = c => (c === 'w' ? 'b' : 'w');

let chess = new Chess();
let game = null;          // 저장되는 게임 상태

// 온라인 대국: 각자 자기 기기에서 둔다. 이 기기 사람은 항상 아래쪽(bottom), 상대는 위쪽(top)
// { role: 'host'|'guest', code, me: 'bottom'|'top'(설정의 아빠/아들 중 누구), peerName, fresh }
let online = load(KEY.online, null);
let link = null;
let netStatus = 'off';
const saveOnline = () => save(KEY.online, online);
const ui = {
  selected: null,
  targets: [],
  msgs: { bottom: [], top: [] },
  confirmResign: { bottom: false, top: false },
  endBannerHidden: false,
  modalOpen: false,
};

const seatOf = c => (c === 'w' ? game.whiteSeat : other(game.whiteSeat));
const colorOf = s => (s === game.whiteSeat ? 'w' : 'b');
const nameOf = s => online
  ? (s === 'bottom' ? settings.names[online.me] : online.peerName || '상대')
  : settings.names[s] || (s === 'bottom' ? '아래쪽' : '위쪽');
const NO_HELP = { moves: false, danger: false, reasons: false, special: false };
// 온라인이면 상대의 도움 표시는 상대 기기에서만 보인다
const helpOf = s => (online ? (s === 'bottom' ? settings.help[online.me] : NO_HELP) : settings.help[s]);

function newGameState({ whiteSeat, clock, created }) {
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
    created: created ?? Date.now(),
  };
}
const saveGame = () => save(online ? KEY.onlineGame : KEY.game, game);

function startNewGame(opts) {
  closeModal();
  game = newGameState(opts);
  chess = new Chess();
  resetUi();
  saveGame();
  render();
  sound('start');
}
function resetUi() {
  elFx.innerHTML = '';
  ui.selected = null; ui.targets = [];
  ui.msgs = { bottom: [], top: [] };
  ui.confirmResign = { bottom: false, top: false };
  ui.endBannerHidden = false;
  closeSplit();
}

function restore() {
  const g = load(online ? KEY.onlineGame : KEY.game, null);
  if (!g || !Array.isArray(g.moves)) return false;
  const c = new Chess();
  try { for (const m of g.moves) c.move(m); } catch { return false; }
  game = g; chess = c;
  game.tipsShown ??= { w: {}, b: {} };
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
    const el = document.querySelector(`#panel-${s} .clock`);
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
 * 판 좌표
 * ======================================================= */
const FILES = 'abcdefgh';
const bottomColor = () => colorOf('bottom');
function sqAt(row, col) { // 화면 위치 → 칸 이름
  return bottomColor() === 'w' ? FILES[col] + (8 - row) : FILES[7 - col] + (row + 1);
}
function posOf(sq) {      // 칸 이름 → 화면 위치
  const f = FILES.indexOf(sq[0]), r = +sq[1];
  return bottomColor() === 'w' ? { row: 8 - r, col: f } : { row: r - 1, col: 7 - f };
}

/* =========================================================
 * 그리기
 * ======================================================= */
const elSquares = document.getElementById('squares');
const elPieces = document.getElementById('pieces');
const elFx = document.getElementById('board-fx');

function buildSquares() {
  elSquares.innerHTML = '';
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const d = document.createElement('div');
    d.className = 'sq ' + ((row + col) % 2 ? 'd' : 'l');
    d.dataset.row = row; d.dataset.col = col;
    d.innerHTML = '<div class="hl"></div>';
    d.addEventListener('click', () => onSquare(sqAt(row, col), d));
    elSquares.appendChild(d);
  }
}

function render(anim) {
  document.body.className = `theme-${settings.theme} ${layout}${online ? ' online' : ''}`;
  renderBoard(anim);
  for (const s of SEATS) renderPanel(s);
}

function lastMove() {
  const h = chess.history({ verbose: true });
  return h[h.length - 1];
}

function dangerSquares(color, c = chess) {
  const out = new Set();
  const board = c.board();
  for (const rank of board) for (const p of rank) {
    if (!p || p.color !== color || p.type === 'k') continue;
    const att = c.attackers(p.square, opp(color));
    if (!att.length) continue;
    const def = c.attackers(p.square, color);
    const minAtt = Math.min(...att.map(s => PIECE_VALUE[c.get(s).type]));
    if (!def.length || minAtt < PIECE_VALUE[p.type]) out.add(p.square);
  }
  return out;
}

function renderBoard(anim) {
  const last = lastMove();
  const targets = new Map();
  const turnSeat = game ? seatOf(chess.turn()) : 'bottom';
  if (ui.selected && helpOf(turnSeat).moves) for (const m of ui.targets) targets.set(m.to, m);
  const checkSq = chess.inCheck() ? findKing(chess.turn()) : null;
  const danger = new Map();
  if (!game.result) for (const s of SEATS) if (helpOf(s).danger) for (const sq of dangerSquares(colorOf(s))) danger.set(sq, s);

  for (const el of elSquares.children) {
    const row = +el.dataset.row, col = +el.dataset.col;
    const sq = sqAt(row, col);
    const t = targets.get(sq);
    el.classList.toggle('last', !!last && (last.from === sq || last.to === sq));
    el.classList.toggle('sel', ui.selected === sq);
    el.classList.toggle('target', !!t);
    el.classList.toggle('cap', !!t && (t.isCapture()));
    el.classList.toggle('check', sq === checkSq);
    el.classList.toggle('danger', danger.has(sq));
    el.classList.toggle('flip', danger.get(sq) === 'top');
    // 좌표: 아래쪽 사람용(왼쪽 열·아래 행), 위쪽 사람용(오른쪽 열·위 행, 거꾸로)
    let html = '<div class="hl"></div>';
    if (settings.coords) {
      if (row === 7) html += `<span class="coord file-b">${sq[0]}</span>`;
      if (col === 0) html += `<span class="coord rank-b">${sq[1]}</span>`;
      if (row === 0) html += `<span class="coord file-t">${sq[0]}</span>`;
      if (col === 7) html += `<span class="coord rank-t">${sq[1]}</span>`;
    }
    if (danger.has(sq)) html += '<span class="warn">!</span>';
    el.innerHTML = html;
  }

  // 체크메이트: 공격한 기물 표시 + 킹까지 화살표
  const mi = game.result?.reason === 'checkmate' ? mateInfo() : null;
  for (const el of elSquares.children) el.classList.toggle('mater', !!mi && mi.checkers.includes(sqAt(+el.dataset.row, +el.dataset.col)));
  const elArrows = document.getElementById('arrows');
  elArrows.innerHTML = mi ? `<defs><marker id="ah" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#ff2d2d"/></marker></defs>` +
    mi.checkers.map(sq => {
      const a = posOf(sq), k = posOf(mi.king);
      const x1 = a.col * 100 + 50, y1 = a.row * 100 + 50, x2 = k.col * 100 + 50, y2 = k.row * 100 + 50;
      const len = Math.hypot(x2 - x1, y2 - y1), ex = x2 - (x2 - x1) / len * 34, ey = y2 - (y2 - y1) / len * 34;
      return `<line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke="#ff2d2d" stroke-width="16" stroke-linecap="round" opacity=".85" marker-end="url(#ah)"/>`;
    }).join('') : '';

  // 말
  // 'turn' 방식: 둘 차례인 사람 쪽으로 모든 기물이 선다. 바뀌면 이동 애니메이션 뒤에 돌아간다
  const faceTop = !online && settings.pieceStyle === 'turn' && seatOf(chess.turn()) === 'top';
  const prevFaceTop = ui.faceTop ?? faceTop;
  ui.faceTop = faceTop;
  elPieces.classList.toggle('turning', !online && settings.pieceStyle === 'turn');
  elPieces.innerHTML = '';
  const topColor = colorOf('top');
  const mated = chess.isCheckmate() ? findKing(chess.turn()) : null;
  const byTo = {};
  for (const rank of chess.board()) for (const p of rank) {
    if (!p) continue;
    const { row, col } = posOf(p.square);
    const el = document.createElement('div');
    const flip = online ? false : settings.pieceStyle === 'turn' ? prevFaceTop : (settings.pieceStyle === 'side' && settings.flipTop && p.color === topColor);
    el.className = 'piece' + (flip ? ' flip' : '') + (p.square === mated ? ' mated' : '');
    el.style.left = col * 12.5 + '%';
    el.style.top = row * 12.5 + '%';
    el.innerHTML = boardPiece(p.type, p.color);
    elPieces.appendChild(el);
    byTo[p.square] = el;
  }
  if (anim) {
    const slides = [[anim.from, anim.to]];
    if (anim.isKingsideCastle()) slides.push([(anim.color === 'w' ? 'h1' : 'h8'), (anim.color === 'w' ? 'f1' : 'f8')]);
    if (anim.isQueensideCastle()) slides.push([(anim.color === 'w' ? 'a1' : 'a8'), (anim.color === 'w' ? 'd1' : 'd8')]);
    for (const [from, to] of slides) {
      const el = byTo[to]; if (!el) continue;
      const a = posOf(from), b = posOf(to);
      el.style.transition = 'none';
      el.style.transform = `translate(${(a.col - b.col) * 100}%, ${(a.row - b.row) * 100}%)`;
      el.style.zIndex = 2;
      el.getBoundingClientRect();
      el.style.transition = '';
      el.style.transform = '';
    }
  }
  if (!online && settings.pieceStyle === 'turn' && prevFaceTop !== faceTop) {
    setTimeout(() => { for (const el of elPieces.children) el.classList.toggle('flip', faceTop); }, anim ? 260 : 30);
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
  const el = document.getElementById('panel-' + seat);
  const c = colorOf(seat);
  const myTurn = !game.result && chess.turn() === c;
  el.classList.toggle('my-turn', myTurn);

  const caps = capturedBy(c);
  const adv = material(c) - material(opp(c));
  const capHtml = caps.map(t => boardPiece(t, opp(c))).join('') + (adv > 0 ? `<span class="adv">+${adv}</span>` : '');

  let status = '', statusCls = '';
  if (!game.result && chess.inCheck() && chess.turn() === c) { status = '체크! 킹을 지키세요'; statusCls = 'check'; }

  const msgs = ui.msgs[seat].map(m => `<div class="msg ${m.kind}">${m.title ? `<span class="t">${m.title}</span>` : ''}${m.text}</div>`).join('');

  const clockHtml = game.clock.enabled ? `<div class="clock">${fmt(clockMs(c))}</div>` : '';

  el.innerHTML = `
    <div class="p-main">
    <div class="p-head">
      <span class="dot ${c}"></span>
      <span class="name">${esc(nameOf(seat))}</span>
      <button class="icon-btn" data-act="menu" aria-label="메뉴">☰</button>
    </div>
    <div class="badges">
    <span class="turn-badge">${game.result ? (c === 'w' ? '흰 말' : '검은 말') : myTurn ? (online && seat === 'top' ? (netStatus === 'connected' ? '두는 중…' : '상대 차례') : '내 차례예요') : (c === 'w' ? '흰 말' : '검은 말')}</span>
    ${online && seat === 'top' ? netBadge() : ''}
    </div>
    <div class="captured">${capHtml}</div>
    <div class="status ${statusCls}">${status}</div>
    <div class="msg-area">${msgs}</div>
    </div>
    <div class="p-side">
    ${clockHtml}
    <div class="actions">${actionsHtml(seat)}</div>
    </div>`;
}

function actionsHtml(seat) {
  const c = colorOf(seat);
  if (online && seat === 'top') {
    // 상대 자리: 버튼 없이 상태만. 상대는 자기 기기에서 누른다
    const p = game.pending;
    if (!game.result && p && p.by === c) return `<div class="note">${p.type === 'undo' ? '무르기' : '무승부'} 요청을 보냈어요</div>`;
    return '';
  }
  if (game.result) {
    return `<button class="btn primary" data-act="new">새 게임</button><button class="btn" data-act="replay-last">기보 보기</button>`;
  }
  const p = game.pending;
  if (p) {
    const what = p.type === 'undo' ? '무르기' : '무승부';
    if (p.by === c) return `<div class="note">${what} 요청을 보냈어요…</div><button class="btn wide" data-act="cancel-req">요청 취소</button>`;
    return `<div class="note">${esc(nameOf(other(seat)))}: ${what} 할까요?</div>
      <button class="btn primary" data-act="accept">${p.type === 'undo' ? '허락' : '수락'}</button>
      <button class="btn" data-act="decline">거절</button>`;
  }
  if (ui.confirmResign[seat]) {
    return `<div class="note">정말 기권할까요?</div>
      <button class="btn danger" data-act="resign-yes">기권</button>
      <button class="btn" data-act="resign-no">취소</button>`;
  }
  const canUndo = movesBy(c) > 0;
  const started = game.moves.length > 0;
  return `<button class="btn" data-act="undo" ${canUndo ? '' : 'disabled'}>무르기 요청</button>
    <button class="btn" data-act="draw" ${started ? '' : 'disabled'}>무승부 제안</button>
    <button class="btn wide" data-act="resign" ${started ? '' : 'disabled'}>기권</button>`;
}
const movesBy = c => game.moves.length >= (c === 'w' ? 1 : 2) ? 1 : 0;
// 받침에 따라 조사 고르기: josa('아빠','이가') → '아빠가', josa('아들','이가') → '아들이'
function josa(word, pair) {
  const ch = String(word).charCodeAt(String(word).length - 1);
  const jong = ch >= 0xac00 && ch <= 0xd7a3 && (ch - 0xac00) % 28 > 0;
  return word + (jong ? pair[0] : pair[1]);
}
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function setMsg(seat, text, kind = 'info', title = '', ms = 7000) {
  if (online && seat === 'top') return;     // 상대에게 보낼 말은 상대 기기에서 따로 뜬다
  const m = { text, kind, title, id: Math.random() };
  ui.msgs[seat] = [...ui.msgs[seat].slice(-1), m];
  renderPanel(seat);
  if (ms) setTimeout(() => {
    ui.msgs[seat] = ui.msgs[seat].filter(x => x.id !== m.id);
    renderPanel(seat);
  }, ms);
}
function clearMsgs(seat) { ui.msgs[seat] = []; }

/* =========================================================
 * 패널 버튼
 * ======================================================= */
for (const seat of SEATS) {
  document.getElementById('panel-' + seat).addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    unlockAudio();
    const act = b.dataset.act;
    if (act === 'menu') { openMenu(seat); return; }
    if (online && seat === 'top') return;
    if (online && SYNC_ACTS.includes(act) && netStatus !== 'connected') { warnOffline(); return; }
    panelAct(seat, act);
    if (online && SYNC_ACTS.includes(act)) netSend({ t: 'act', a: act });
  });
}
// 온라인일 때 상대 기기에도 똑같이 일어나야 하는 버튼
const SYNC_ACTS = ['undo', 'draw', 'cancel-req', 'decline', 'accept', 'resign-yes'];
function panelAct(seat, act) {
    const c = colorOf(seat);
    switch (act) {
      case 'undo':
        game.pending = { type: 'undo', by: c }; stopClock(); saveGame(); render();
        sound('ping'); break;
      case 'draw':
        game.pending = { type: 'draw', by: c }; stopClock(); saveGame(); render();
        sound('ping'); break;
      case 'cancel-req': case 'decline': {
        const declined = act === 'decline' ? game.pending : null;
        if (!game.pending) break;
        game.pending = null; runClock(); saveGame(); render();
        if (declined) setMsg(other(seat), `${esc(josa(nameOf(seat), '이가'))} ${declined.type === 'undo' ? '무르기' : '무승부'}를 거절했어요.`, 'info', '', 4000);
        break;
      }
      case 'accept': if (game.pending) acceptPending(); break;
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
  const lastColor = chess.turn() === 'w' ? 'b' : 'w';
  const n = lastColor === p.by ? 1 : 2;
  for (let i = 0; i < n && game.moves.length; i++) { chess.undo(); game.moves.pop(); }
  if (game.moves.length === 0) { game.clock.started = false; game.clock.running = false; }
  ui.selected = null; ui.targets = [];
  runClock(); saveGame(); render();
  sound('undo');
  setMsg(seatOf(p.by), '무르기를 했어요. 다시 두세요!', 'tip', '', 4000);
}

/* =========================================================
 * 말 옮기기
 * ======================================================= */
function onSquare(sq, el) {
  unlockAudio();
  if (!game || game.result || game.pending || game.paused || ui.modalOpen) return;
  if (online) {
    if (chess.turn() !== colorOf('bottom')) { setMsg('bottom', `지금은 ${esc(nameOf('top'))} 차례예요. 기다려 주세요.`, 'info', '', 2500); return; }
    if (netStatus !== 'connected') { warnOffline(); return; }
  }
  const turn = chess.turn(), seat = seatOf(turn);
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
    if (p && p.color === turn) { select(sq); return; }
    // 둘 수 없는 수
    el.classList.remove('bad'); el.getBoundingClientRect(); el.classList.add('bad');
    sound('bad');
    if (helpOf(seat).reasons) setMsg(seat, explainIllegal(ui.selected, sq), 'warn', '여기로는 갈 수 없어요');
    return;
  }
  if (!p) return;
  if (p.color !== turn) {
    setMsg(seatOf(p.color), `지금은 ${esc(nameOf(seat))} 차례예요.`, 'info', '', 2500);
    return;
  }
  select(sq);
}

function select(sq) {
  const turn = chess.turn(), seat = seatOf(turn);
  ui.selected = sq;
  ui.targets = chess.moves({ square: sq, verbose: true });
  render();
  sound('select');
  const h = helpOf(seat);
  if (!ui.targets.length && h.reasons) {
    const p = chess.get(sq);
    let why = `이 ${PIECE_TOPIC[p.type]} 지금 갈 수 있는 칸이 없어요.`;
    if (chess.inCheck() && p.type !== 'k') why = '킹이 체크를 받고 있어요! 이 말로는 체크를 막을 수 없어요. 킹을 피하거나 다른 말로 막아 보세요.';
    else if (isPinned(sq)) why = `이 ${PIECE_SUBJ[p.type]} 움직이면 뒤에 있는 킹이 공격받게 돼요. 그래서 움직일 수 없어요.`;
    setMsg(seat, why, 'warn', '움직일 수 없어요');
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

// remote: 상대 기기에서 온 수 (ms: 상대 기기에서 계산한 남은 시간)
function doMove({ from, to, promotion }, remote = false, ms = null) {
  let mv;
  try { mv = chess.move({ from, to, promotion }); } catch { if (remote) netSend({ t: 'resync' }); return; }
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
  if (ms && ck.enabled) { ck.ms = { ...ms }; ck.last = Date.now(); }
  game.moves.push({ from: mv.from, to: mv.to, promotion: mv.promotion });
  if (online && !remote) netSend({ t: 'move', m: { from: mv.from, to: mv.to, promotion: mv.promotion }, n: game.moves.length, ms: ck.ms });
  if (remote) closeModal();
  ui.selected = null; ui.targets = [];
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
  if (!chess.isCheckmate() && chess.inCheck()) {
    const checked = seatOf(chess.turn());
    if (helpOf(checked).reasons) setMsg(checked, '킹이 공격받고 있어요. 킹을 피하거나, 막거나, 공격하는 말을 잡아야 해요.', 'warn', '체크!', 9000);
  }

  // 게임 끝?
  if (chess.isCheckmate()) endGame(mv.color, 'checkmate');
  else if (chess.isStalemate()) endGame(null, 'stalemate');
  else if (chess.isInsufficientMaterial()) endGame(null, 'insufficient');
  else if (chess.isThreefoldRepetition()) endGame(null, 'threefold');
  else if (chess.isDrawByFiftyMoves()) endGame(null, 'fifty');
}

/* ---------- 왜 안 되는지 설명 ---------- */
function isPinned(sq) {
  const p = chess.get(sq); if (!p || p.type === 'k') return false;
  // 그 말을 없앤 판에서 킹이 공격받으면 핀
  const c = new Chess();
  try { c.load(chess.fen(), { skipValidation: true }); } catch { return false; }
  c.remove(sq);
  const k = findKingIn(c, p.color);
  return !!k && c.isAttacked(k, opp(p.color)) && !chess.isAttacked(k, opp(p.color));
}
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
  let geom = false, blocked = false, pawnWhy = '';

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
      if (df === 0 && dr === 1) { geom = !t; if (t) pawnWhy = '폰은 바로 앞에 말이 있으면 앞으로 갈 수 없어요. 폰은 앞에 있는 말을 잡지 못해요.'; }
      else if (df === 0 && dr === 2) {
        if (from[1] !== startRank) pawnWhy = '폰은 처음 움직일 때만 두 칸 갈 수 있어요.';
        else { geom = !t && pathClear(from, to); if (!geom) pawnWhy = '폰 앞이 막혀 있어서 갈 수 없어요.'; }
      } else if (adf === 1 && dr === 1) {
        geom = !!t && t.color !== c;
        if (!t) pawnWhy = '폰은 잡을 말이 있을 때만 대각선으로 갈 수 있어요.';
      } else if (dr < 0) pawnWhy = '폰은 뒤로 갈 수 없어요. 앞으로만 가요!';
      else if (dr === 0) pawnWhy = '폰은 옆으로 갈 수 없어요. 앞으로만 가요!';
      if (pawnWhy) return pawnWhy;
      break;
    }
  }
  if (geom && ['b', 'r', 'q'].includes(p.type) && !pathClear(from, to)) { geom = false; blocked = true; }
  if (blocked) return `가는 길에 다른 말이 있어요. ${PIECE_TOPIC[p.type]} 다른 말을 뛰어넘을 수 없어요. (뛰어넘을 수 있는 건 나이트뿐이에요)`;
  if (!geom) return HOW[p.type];

  // 모양은 맞는데 안 되는 수 → 킹이 위험해짐
  if (p.type === 'k') return '그 칸은 상대 말이 노리고 있어요. 킹은 공격받는 칸으로 갈 수 없어요.';
  if (chess.inCheck()) return '킹이 체크를 받고 있어요! 지금은 체크를 막는 수만 둘 수 있어요.';
  return `${PIECE_SUBJ[p.type]} 그쪽으로 가면 뒤에 있는 킹이 공격받게 돼요. 킹을 위험하게 만드는 수는 둘 수 없어요.`;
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
  if (reason === 'checkmate') { sound('mate'); showMateText(); setTimeout(confetti, 900); }
  else if (winner) sound('win');
  else sound('draw');
  setTimeout(() => showEndBanner(), reason === 'checkmate' ? 2600 : 200);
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
function showMateText() {
  const d = document.createElement('div');
  d.className = 'mate-text';
  d.innerHTML = '<div class="mt top">체크메이트!</div><div class="mt">체크메이트!</div>';
  elFx.appendChild(d);
  setTimeout(() => d.remove(), 2600);
}

let splitEl = null;
function closeSplit() { splitEl?.remove(); splitEl = null; }
function showEndBanner() {
  closeSplit();
  if (!game.result) return;
  const { winner, reason } = game.result;
  splitEl = document.createElement('div');
  splitEl.className = 'overlay-split';
  const half = seat => {
    const c = colorOf(seat);
    let big, sub = REASON[reason];
    if (!winner) big = '무승부 🤝';
    else if (winner === c) big = '🎉 이겼어요!';
    else big = '아쉬워요! 다음엔 이길 거예요 💪';
    if (reason === 'resign' && winner && winner !== c) sub = '기권했어요';
    if (reason === 'resign' && winner === c) sub = `${esc(josa(nameOf(other(seat)), '이가'))} 기권했어요`;
    if (reason === 'timeout') sub = winner === c ? `${esc(nameOf(other(seat)))}의 시간이 다 됐어요` : '시간이 다 됐어요';
    if (reason === 'checkmate') {
      big = winner === c ? '🏆 체크메이트! 이겼어요!' : '체크메이트! 아쉬워요 💪';
      sub = `${esc(josa(nameOf(seatOf(winner)), '이가'))} 이겼어요.<br>${mateExplain()}`;
    }
    return `<div class="half ${seat}"><div class="banner ${reason === 'checkmate' ? 'mate' : ''}">
      <div class="big">${big}</div><div class="sub">${sub}</div>
      <div class="row">
        <button class="btn primary" data-act="new" data-seat="${seat}">새 게임</button>
        <button class="btn" data-act="replay" data-seat="${seat}">기보 보기</button>
        <button class="btn" data-act="close">판 보기</button>
      </div></div></div>`;
  };
  splitEl.innerHTML = half('top') + half('bottom');
  splitEl.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const seat = b.dataset.seat;
    closeSplit();
    if (b.dataset.act === 'new') openNewGame(seat);
    if (b.dataset.act === 'replay') { const h = load(KEY.history, []); if (h[0]) openReplay(seat, h[0]); }
  });
  elRoot.appendChild(splitEl);
}

function confetti() {
  const colors = ['#ff5fa2', '#ffd23f', '#3bceac', '#5ab0ff', '#ff7a00', '#a06cff'];
  for (let i = 0; i < 90; i++) {
    const d = document.createElement('div');
    d.className = 'confetti';
    const a = Math.random() * Math.PI * 2, dist = 30 + Math.random() * 60;
    d.style.setProperty('--dx', `calc(-50% + ${Math.cos(a) * dist}vmin)`);
    d.style.setProperty('--dy', `calc(-50% + ${Math.sin(a) * dist}vmin)`);
    d.style.setProperty('--rot', `${Math.random() * 900 - 450}deg`);
    d.style.background = colors[i % colors.length];
    d.style.animationDelay = Math.random() * .25 + 's';
    elFx.appendChild(d);
    setTimeout(() => d.remove(), 2400);
  }
}

/* =========================================================
 * 일시정지 (앱을 벗어나면 시계 멈춤)
 * ======================================================= */
function pause(remote = false, ms = null) {
  if (!game || game.result || game.paused) return;
  if (!game.clock.running && !remote) return;
  stopClock();
  if (ms) game.clock.ms = { ...ms };
  game.paused = true; saveGame(); showPause();
  if (online && !remote) netSend({ t: 'pause', ms: game.clock.ms });
}
function resume(remote = false) {
  if (!game.paused) return;
  game.paused = false; closeSplit(); runClock(); saveGame(); render();
  if (online && !remote) netSend({ t: 'resume' });
}
function showPause() {
  closeSplit();
  splitEl = document.createElement('div');
  splitEl.className = 'overlay-split pause';
  const half = seat => `<div class="half ${seat}"><div class="banner"><div class="big">⏸ 일시정지</div><div class="sub">시계가 멈췄어요</div><div class="row"><button class="btn primary" data-act="resume">계속하기</button></div></div></div>`;
  splitEl.innerHTML = half('top') + half('bottom');
  splitEl.addEventListener('click', e => {
    if (!e.target.closest('[data-act="resume"]')) return;
    unlockAudio();
    if (online && netStatus !== 'connected') { warnOffline(); return; }
    resume();
  });
  elRoot.appendChild(splitEl);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
  else requestWakeLock();
});

/* =========================================================
 * 모달
 * ======================================================= */
const elModals = document.getElementById('modals');
function openModal(seat, html, { wide = false, onClick, onMount } = {}) {
  closeModal();
  const m = document.createElement('div');
  m.className = 'modal' + (seat === 'top' && !online ? ' rot' : '');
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
      ${online ? '<button class="btn" data-act="online">📡 온라인 대국 정보 / 끝내기</button>' : '<button class="btn" data-act="online">📡 다른 기기와 두기</button>'}
      ${canPause ? '<button class="btn" data-act="pause">⏸ 시계 멈추기</button>' : ''}
      <button class="btn" data-act="legend">♟ 기물 모양 안내</button>
      <button class="btn" data-act="history">📜 지난 게임 다시보기</button>
      <button class="btn" data-act="stats">🏆 전적</button>
      <button class="btn" data-act="settings">⚙️ 설정</button>
      <button class="btn" data-act="layout">🔄 ${layout === 'portrait' ? '가로로 바꾸기' : '세로로 바꾸기'}</button>
      ${isInstalled() ? '' : '<button class="btn" data-act="install">📲 앱으로 설치 (전체화면)</button>'}
      <button class="btn" data-act="fullscreen">⛶ 전체화면</button>
      <button class="btn" data-act="close">닫기</button>
    </div>`, {
    onClick(b) {
      const a = b.dataset.act;
      if (a === 'new') openNewGame(seat);
      if (a === 'online') openOnline(seat);
      if (a === 'pause') { closeModal(); pause(); }
      if (a === 'history') openHistory(seat);
      if (a === 'legend') openLegend(seat);
      if (a === 'stats') openStats(seat);
      if (a === 'settings') openSettings(seat);
      if (a === 'layout') { closeModal(); settings.layout = layout === 'portrait' ? 'landscape' : 'portrait'; saveSettings(); applyLayout(); }
      if (a === 'install') installApp(seat);
      if (a === 'fullscreen') { closeModal(); document.documentElement.requestFullscreen?.().catch(() => {}); }
    },
  });
}

/* ---------- 새 게임 ---------- */
const MIN_STEPS = [1, 3, 5, 10, 15, 20, 30, 45, 60];
const INC_STEPS = [0, 2, 3, 5, 10];
function openNewGame(seat) {
  const inProgress = game && !game.result && game.moves.length > 0;
  let whiteSeat = game && game.moves.length > 0 ? other(game.whiteSeat) : (game?.whiteSeat ?? 'top');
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
        if (online && netStatus !== 'connected') { warnOffline(); return; }
        settings.clock = ck; saveSettings();
        closeModal();
        startNewGame({ whiteSeat, clock: ck });
        if (online) netSend({ t: 'new', whiteSeat: other(whiteSeat), created: game.created, clock: { enabled: ck.enabled, inc: ck.inc, bottom: ck.top, top: ck.bottom } });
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
const THEMES = [['wood', '나무'], ['modern', '모던'], ['color', '알록달록']];
const LAYOUTS = [['auto', '자동 (기기 방향대로)'], ['landscape', '가로'], ['portrait', '세로']];
function openSettings(seat) {
  const draw = m => {
    m.querySelector('.sheet').innerHTML = `
      <h2>설정</h2>
      <div class="cols">
        ${SEATS.map(s => `<div>
          <h3>${s === 'bottom' ? '아래쪽' : '위쪽'} 자리 이름</h3>
          <input class="name-input" data-seat="${s}" maxlength="10" value="${esc(settings.names[s])}">
          <h3>${esc(nameOf(s))}에게 보여줄 도움</h3>
          ${HELP_ITEMS.map(([k, t, d]) => `<div class="toggle-row"><span>${t}<small>${d}</small></span><button class="switch ${settings.help[s][k] ? 'on' : ''}" data-act="help" data-seat="${s}" data-k="${k}"></button></div>`).join('')}
        </div>`).join('')}
      </div>
      <h3>체스판 모양</h3>
      <div class="seg">${THEMES.map(([k, t]) => `<button class="btn ${settings.theme === k ? 'on' : ''}" data-act="theme" data-k="${k}">${t}</button>`).join('')}</div>
      <h3>화면 방향</h3>
      <div class="seg">${LAYOUTS.map(([k, t]) => `<button class="btn ${settings.layout === k ? 'on' : ''}" data-act="layout" data-k="${k}">${t}</button>`).join('')}</div>
      <h3>기타</h3>
      <div class="toggle-row">효과음 <button class="switch ${settings.sound ? 'on' : ''}" data-act="sound"></button></div>
      <div class="toggle-row">음량
        <div class="seg">${[[1, '작게'], [2, '보통'], [3, '크게']].map(([v, t]) => `<button class="btn ${settings.volume === v ? 'on' : ''}" data-act="volume" data-v="${v}">${t}</button>`).join('')}
          <button class="btn" data-act="soundtest">🔊 들어보기</button></div>
      </div>
      <div class="toggle-row"><span>기물 형태<small>회전: 둘 차례인 사람에게 모든 기물이 똑바로 서요 · 대칭: 항상 양쪽 똑바로(작음)</small></span>
        <div class="seg">${[['turn', '차례인 사람 쪽으로 회전'], ['card', '위아래 대칭'], ['side', '옆모습 고정']].map(([k, t]) => `<button class="btn ${settings.pieceStyle === k ? 'on' : ''}" data-act="pstyle" data-k="${k}">${t}</button>`).join('')}</div></div>
      ${settings.pieceStyle === 'side' ? `<div class="toggle-row"><span>위쪽 사람 말 뒤집어 보이기<small>위쪽 사람에게는 자기 말이 똑바로, 아래쪽 사람에게는 거꾸로 보여요</small></span><button class="switch ${settings.flipTop ? 'on' : ''}" data-act="flip"></button></div>` : ''}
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
      if (a === 'theme') settings.theme = b.dataset.k;
      if (a === 'volume') { settings.volume = +b.dataset.v; unlockAudio(); sound('move'); }
      if (a === 'soundtest') { unlockAudio(); const seq = ['move', 'capture', 'check', 'win']; seq.forEach((k, n) => setTimeout(() => sound(k), n * 700)); return; }
      if (a === 'layout') { settings.layout = b.dataset.k; saveSettings(); applyLayout(); }
      if (a === 'sound') settings.sound = !settings.sound;
      if (a === 'flip') settings.flipTop = !settings.flipTop;
      if (a === 'pstyle') settings.pieceStyle = b.dataset.k;
      if (a === 'coords') settings.coords = !settings.coords;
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
  const steps = [];   // 각 수 이후의 판
  const sans = [];
  steps.push({ fen: c.fen(), last: null });
  for (const m of g.moves) { const mv = c.move(m); sans.push(mv.san); steps.push({ fen: c.fen(), last: mv }); }
  let i = steps.length - 1;
  let whiteBottom = true;
  const draw = m => {
    const b = new Chess(steps[i].fen);
    const last = steps[i].last;
    let sq = '';
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      const name = whiteBottom ? FILES[col] + (8 - row) : FILES[7 - col] + (row + 1);
      const p = b.get(name);
      const hl = last && (last.from === name || last.to === name) ? 'last' : '';
      const chk = b.inCheck() && p && p.type === 'k' && p.color === b.turn() ? 'check' : '';
      sq += `<div class="sq ${(row + col) % 2 ? 'd' : 'l'} ${hl} ${chk}"><div class="hl"></div>${p ? boardPiece(p.type, p.color) : ''}</div>`;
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

/* ---------- 말 모양 안내 ---------- */
function openLegend(seat) {
  const hint = { k: '머리에 십자가', q: '왕관', r: '성벽 꼭대기', b: '뾰족한 모자', n: '말 머리', p: '작고 동그란 머리' };
  openModal(seat, `
    <h2>♟ 기물 모양 안내</h2>
    <div class="legend">
      ${['k', 'q', 'r', 'b', 'n', 'p'].map(t => `<div class="lg-row">
        <div class="lg-pc l">${pieceCardSVG(t, 'w')}</div><div class="lg-pc d">${pieceCardSVG(t, 'b')}</div>
        <div class="lg-pc l">${pieceSVG(t, 'w')}</div>
        <div><b>${PIECE_NAME[t]}</b><br><small>${hint[t]}</small></div></div>`).join('')}
    </div>
    <p style="color:#8a7a90;margin:14px 0 0">왼쪽 두 개가 판 위에서 보이는 모양이에요. 기물 하나를 위아래로 붙여 그려서 어느 쪽에서 봐도 똑바로 보여요.</p>
    <div class="row" style="margin-top:18px"><button class="btn primary grow" data-act="close">닫기</button></div>`, { wide: true });
}

/* ---------- 프로모션 ---------- */
function openPromotion(from, to, color) {
  const seat = seatOf(color);
  openModal(seat, `
    <h2>폰이 무엇으로 바뀔까요?</h2>
    <div class="promo-grid">
      ${['q', 'r', 'b', 'n'].map(t => `<div><button data-act="promo" data-t="${t}">${boardPiece(t, color)}</button><small style="display:block;text-align:center;font-size:18px;font-weight:700;margin-top:6px">${PIECE_NAME[t]}</small></div>`).join('')}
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
 * 소리 (파일 없이 Web Audio로 만든다)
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
function noise(t, dur, { vol = .5, type = 'bandpass', freq = 1800, q = 1 } = {}) {
  const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 6);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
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
function sound(kind) {
  if (!settings.sound || !ac) return;
  const t = ac.currentTime + .01;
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
    case 'lose': [523, 466, 392].forEach((f, k) => bell(t + k * .2, f, .5, .18)); break;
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
 * 가로/세로 배치
 * ======================================================= */
const elRoot = document.getElementById('root');
let layout = 'landscape';
function applyLayout() {
  const vw = window.innerWidth, vh = window.innerHeight;
  const deviceLayout = vh > vw ? 'portrait' : 'landscape';
  const want = settings.layout === 'auto' ? deviceLayout : settings.layout;
  // 설치된 앱(전체화면)이면 기기 화면 방향을 고정해 본다. 안 되면 화면을 돌려서 맞춘다.
  if (settings.layout !== 'auto') screen.orientation?.lock?.(want)?.catch(() => {});
  else screen.orientation?.unlock?.();
  const rotate = want !== deviceLayout;
  const W = rotate ? vh : vw, H = rotate ? vw : vh;
  document.documentElement.style.setProperty('--W', W + 'px');
  document.documentElement.style.setProperty('--H', H + 'px');
  elRoot.classList.toggle('rotated', rotate);
  layout = want;
  if (game) render();
}
window.addEventListener('resize', applyLayout);
screen.orientation?.addEventListener?.('change', applyLayout);

/* =========================================================
 * 온라인 대국 (다른 기기와 두기)
 * ======================================================= */
const NET_TEXT = {
  connecting: '⏳ 연결 준비 중…', waiting: '⏳ 상대를 기다리는 중', connected: '🟢 연결됨',
  lost: '🔴 연결 끊김 · 다시 연결 중…', off: '',
};
function netBadge() {
  const t = NET_TEXT[netStatus] ?? '';
  const code = netStatus === 'waiting' && online ? ` (방 번호 ${online.code})` : '';
  return t ? `<span class="net-badge ${netStatus}">${t}${code}</span>` : '';
}
function warnOffline() {
  setMsg('bottom', '상대 기기와 연결이 끊겨 있어요. 다시 연결되면 할 수 있어요.', 'warn', '', 3500);
}
function netSend(m) { return link ? link.send(m) : false; }

// 상대에게 보낼 게임: 상대 기기에서는 자리가 반대
const forPeer = g => ({ ...structuredClone(g), whiteSeat: other(g.whiteSeat) });
// a가 b보다 나중 상태인지: 1 / 같음 0 / -1
function compareGames(a, b) {
  if (!b) return 1; if (!a) return -1;
  if (a.created !== b.created) return a.created > b.created ? 1 : -1;
  if (a.moves.length !== b.moves.length) return a.moves.length > b.moves.length ? 1 : -1;
  return (a.result ? 1 : 0) - (b.result ? 1 : 0);
}
function adoptGame(g) {
  const c = new Chess();
  try { for (const m of g.moves) c.move(m); } catch { return; }
  const wasResult = !!game?.result;
  game = g; chess = c;
  game.tipsShown ??= { w: {}, b: {} };
  if (game.clock.running) game.clock.last = Date.now();
  resetUi(); closeModal();
  saveGame(); render();
  if (game.paused) showPause();
  else if (game.result && !wasResult) showEndBanner();
}

function onNetStatus(s) {
  const prev = netStatus;
  netStatus = s;
  if (s === 'taken') {               // 방 번호가 겹치면 다른 번호로
    online.code = newRoomCode(); saveOnline();
    link.close(); link = makeLink(); link.host(online.code, true);
    redrawOnlineModal(); return;
  }
  if (s === 'notfound') {
    onlineJoinError = `${online.code}번 방을 찾을 수 없어요. 번호를 확인해 주세요.`;
    stopOnline(false); redrawOnlineModal(); return;
  }
  if (s === 'connected') {
    netSend({ t: 'hello', v: APP_VERSION, name: settings.names[online.me], me: online.me, game: forPeer(game) });
    if (online.role === 'guest') online.joined = true;
    saveOnline();
  }
  if (s === 'lost' && prev === 'connected') {
    if (game?.clock.running) pause(true);     // 끊겨 있는 동안 시계는 멈춘다
    sound('bad');
  }
  if (game) renderPanel('top');
  redrawOnlineModal();
}

function onNetMessage(m) {
  if (!m || typeof m !== 'object') return;
  switch (m.t) {
    case 'hello': {
      online.peerName = String(m.name || '상대').slice(0, 10);
      if (m.v !== APP_VERSION) setMsg('bottom', '두 기기의 앱 버전이 달라요. 두 기기 모두 앱을 닫았다가 다시 열어 주세요.', 'warn', '버전이 달라요', 12000);
      if (online.role === 'host') {
        if (online.fresh) {
          // 새 방: 아들 자리 사람이 흰 말(먼저)
          online.fresh = false;
          const whiteSeat = online.me === 'top' ? 'bottom' : 'top';
          startNewGame({ whiteSeat, clock: settings.clock });
          netSend({ t: 'sync', game: forPeer(game) });
        } else if (compareGames(m.game, game) > 0) {
          adoptGame(m.game);     // 보낸 쪽에서 이미 이 기기 기준으로 바꿔서 보냈다
        } else {
          netSend({ t: 'sync', game: forPeer(game) });
        }
      }
      saveOnline(); render();
      setTimeout(announceConnected, 500);
      break;
    }
    case 'sync': {
      if (compareGames(m.game, game) >= 0) adoptGame(m.game);
      break;
    }
    case 'resync': netSend({ t: 'sync', game: forPeer(game) }); break;
    case 'move':
      if (m.n !== game.moves.length + 1) { netSend({ t: 'resync' }); break; }
      doMove(m.m, true, m.ms);
      break;
    case 'act':
      if (SYNC_ACTS.includes(m.a)) panelAct('top', m.a);
      break;
    case 'new':
      startNewGame({ whiteSeat: m.whiteSeat, clock: m.clock, created: m.created });
      break;
    case 'pause': pause(true, m.ms); break;
    case 'resume': resume(true); break;
    case 'bye':
      stopOnline(false);
      setMsg('bottom', '상대가 온라인 대국을 끝냈어요. 이 기기 혼자 두는 게임으로 돌아왔어요.', 'info', '', 8000);
      break;
  }
}

function makeLink() { return new Link({ onStatus: onNetStatus, onMessage: onNetMessage }); }

async function startOnline() {
  try { await loadPeerLib(); } catch {
    onlineJoinError = '연결 프로그램을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.';
    stopOnline(false); redrawOnlineModal(); return;
  }
  if (!online) return;
  link?.close();
  link = makeLink();
  if (online.role === 'host') link.host(online.code, !!online.fresh);
  else link.join(online.code, !online.joined);
}

// 온라인 시작: 지금 혼자 두던 게임은 저장해 두고, 온라인 게임으로 바꾼다
function beginOnline(role, me, code) {
  if (game) save(KEY.game, game);
  online = { role, me, code, fresh: role === 'host', joined: false, peerName: '' };
  saveOnline();
  localStorage.removeItem(KEY.onlineGame);
  game = newGameState({ whiteSeat: me === 'top' ? 'bottom' : 'top', clock: { enabled: false }, created: 0 });
  chess = new Chess();
  resetUi(); saveGame(); render();
  startOnline();
}
// 온라인 끝: 혼자 두던 게임으로 돌아간다
function stopOnline(tell) {
  if (tell) netSend({ t: 'bye' });
  const l = link; link = null;
  if (l) setTimeout(() => l.close(), tell ? 300 : 0);
  online = null; netStatus = 'off';
  localStorage.removeItem(KEY.online);
  if (!restore()) { game = newGameState({ whiteSeat: 'top', clock: settings.clock }); chess = new Chess(); }
  resetUi(); render();
  if (game.paused) showPause();
}

let onlineModal = null, onlineStep = 'pick', onlineMe = 'bottom', onlineDigits = '', onlineJoinError = '';
function redrawOnlineModal() { if (onlineModal && onlineModal.isConnected) drawOnline(onlineModal); }
function announceConnected() {
  if (!online || netStatus !== 'connected') return;
  if (onlineModal && onlineModal.isConnected) closeModal();
  onlineModal = null;
  setMsg('bottom', `${esc(josa(online.peerName, '과와'))} 연결됐어요! 각자 자기 기기에서 두면 돼요.`, 'tip', '📡 연결됨', 6000);
  sound('ping');
}
function drawOnline(m) {
  const sheet = m.querySelector('.sheet');
  if (online) {
    const waiting = netStatus !== 'connected';
    sheet.innerHTML = `
      <h2>📡 다른 기기와 두기</h2>
      ${online.role === 'host' && (online.fresh || waiting) ? `
        <p class="online-lead">다른 기기에서 이 주소를 열고<br><b>메뉴(☰) → 📡 다른 기기와 두기 → 방 참가하기</b>를 누른 뒤<br>이 번호를 입력하세요.</p>
        <div class="room-code">${online.code}</div>` : ''}
      ${online.role === 'guest' ? `<p class="online-lead">${online.code}번 방</p>` : ''}
      <div class="online-status">${netBadge() || '⏳ 연결 준비 중…'}${netStatus === 'connected' && online.peerName ? ` — ${esc(online.peerName)}` : ''}</div>
      <p class="online-note">이 기기: <b>${esc(settings.names[online.me])}</b></p>
      <div class="row" style="margin-top:20px">
        <button class="btn danger grow" data-act="leave">${online.fresh ? '취소' : '온라인 대국 끝내기'}</button>
        <button class="btn primary grow" data-act="close">닫기</button>
      </div>`;
    return;
  }
  if (onlineStep === 'join') {
    sheet.innerHTML = `
      <h2>방 참가하기</h2>
      <p class="online-lead">방을 만든 기기에 나온 번호 4자리를 눌러 주세요.</p>
      <div class="room-code input">${(onlineDigits + '____').slice(0, 4).split('').join(' ')}</div>
      ${onlineJoinError ? `<div class="warn-text">${onlineJoinError}</div>` : ''}
      <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button class="btn" data-act="digit" data-d="${n}">${n}</button>`).join('')}
        <button class="btn" data-act="back">⌫</button><button class="btn" data-act="digit" data-d="0">0</button>
        <button class="btn primary" data-act="go" ${onlineDigits.length === 4 ? '' : 'disabled'}>연결</button></div>
      <div class="row" style="margin-top:16px"><button class="btn grow" data-act="pick">← 뒤로</button></div>`;
    return;
  }
  sheet.innerHTML = `
    <h2>📡 다른 기기와 두기</h2>
    <p class="online-lead">각자 자기 태블릿·폰으로 둘 수 있어요. 두 기기 모두 인터넷이 연결되어 있어야 해요.</p>
    <h3>이 기기에서 둘 사람</h3>
    <div class="seg">${SEATS.map(s => `<button class="btn ${onlineMe === s ? 'on' : ''}" data-act="me" data-seat="${s}">${esc(settings.names[s])}</button>`).join('')}</div>
    ${onlineJoinError ? `<div class="warn-text">${onlineJoinError}</div>` : ''}
    <div class="row" style="margin-top:22px">
      <button class="btn primary grow" data-act="host">방 만들기</button>
      <button class="btn primary grow" data-act="join">방 참가하기</button>
    </div>
    <p class="online-note">한 기기에서 방을 만들고, 다른 기기에서 그 번호로 참가해요. 지금 이 기기에서 두던 게임은 저장해 두었다가 온라인을 끝내면 다시 이어서 둘 수 있어요.</p>
    <div class="row" style="margin-top:12px"><button class="btn grow" data-act="close">닫기</button></div>`;
}
function openOnline(seat) {
  onlineStep = 'pick'; onlineDigits = ''; onlineJoinError = '';
  onlineModal = openModal(seat, '', {
    onMount: drawOnline,
    onClick(b, m) {
      const a = b.dataset.act;
      if (a === 'me') onlineMe = b.dataset.seat;
      if (a === 'host') { onlineJoinError = ''; beginOnline('host', onlineMe, newRoomCode()); }
      if (a === 'join') { onlineStep = 'join'; onlineDigits = ''; onlineJoinError = ''; }
      if (a === 'pick') { onlineStep = 'pick'; onlineJoinError = ''; }
      if (a === 'digit' && onlineDigits.length < 4) onlineDigits += b.dataset.d;
      if (a === 'back') onlineDigits = onlineDigits.slice(0, -1);
      if (a === 'go' && onlineDigits.length === 4) { onlineJoinError = ''; beginOnline('guest', onlineMe, onlineDigits); }
      if (a === 'leave') { stopOnline(true); onlineStep = 'pick'; }
      if (b.isConnected || a !== 'leave') drawOnline(m);
    },
  });
}

/* =========================================================
 * 시작
 * ======================================================= */
document.addEventListener('contextmenu', e => e.preventDefault());
buildSquares();
applyLayout();
if (online && !online.code) { online = null; localStorage.removeItem(KEY.online); }
if (!restore()) {
  if (online) { game = newGameState({ whiteSeat: online.me === 'top' ? 'bottom' : 'top', clock: { enabled: false }, created: 0 }); chess = new Chess(); render(); }
  else startNewGame({ whiteSeat: 'top', clock: settings.clock });
} else { render(); if (game.paused) showPause(); else if (game.result) showEndBanner(); }
if (online) { netStatus = 'connecting'; render(); startOnline(); }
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
window.__chess = { get chess() { return chess; }, get game() { return game; }, get online() { return online; }, get net() { return netStatus; }, doMove, startNewGame };
