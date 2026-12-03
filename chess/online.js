// 두 기기 사이 연결 (PeerJS). 서버 없이 기기끼리 직접 연결하고,
// 서로 찾는 데만 PeerJS 무료 공용 서버(0.peerjs.com)를 쓴다.
// 방 번호 4자리 → 방 만든 기기의 PeerJS 아이디가 된다.

const PREFIX = 'seojin-chess-v1-';
const RETRY_MS = 3000;
const PING_MS = 3000;
const DEAD_MS = 12000;

export function loadPeerLib() {
  if (window.Peer) return Promise.resolve();
  return new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = 'vendor/peerjs.min.js';
    s.onload = () => ok();
    s.onerror = () => fail(new Error('peerjs'));
    document.head.appendChild(s);
  });
}

// 테스트용: 주소에 ?peer=localhost:9000 을 붙이면 그 서버를 쓴다
function peerOptions() {
  const q = new URLSearchParams(location.search).get('peer');
  if (!q) return { debug: 0 };
  const [host, port] = q.split(':');
  return { host, port: +port || 9000, path: '/', secure: false, debug: 0 };
}

export const newRoomCode = () => String(Math.floor(1000 + Math.random() * 9000));

/*
 * 상태(onStatus): 'connecting' 서버에 접속 중 · 'waiting' 상대를 기다리는 중(방 만든 쪽)
 *   · 'connected' 연결됨 · 'lost' 끊김(자동으로 다시 연결 중)
 *   · 'taken' 방 번호가 이미 쓰이는 중(처음 만들 때만) · 'notfound' 그 번호의 방이 없음(처음 참가할 때만)
 */
export class Link {
  constructor({ onStatus, onMessage }) {
    this.h = { onStatus, onMessage };
    this.peer = null;
    this.conn = null;
    this.closed = false;
    this.ever = false;          // 한 번이라도 연결된 적이 있는지
    this.lastSeen = 0;
    this.timer = setInterval(() => this.beat(), PING_MS);
  }
  status(s) { this.state = s; if (!this.closed) this.h.onStatus(s); }

  // 방 만들기 (first: 처음 만드는 것이면 번호가 겹칠 때 바로 알려준다)
  host(code, first = false) {
    this.role = 'host'; this.code = code; this.first = first;
    this.status(this.ever ? 'lost' : 'connecting');
    const p = this.peer = new window.Peer(PREFIX + code, peerOptions());
    p.on('open', () => this.status(this.conn?.open ? 'connected' : this.ever ? 'lost' : 'waiting'));
    p.on('connection', c => this.attach(c));
    this.watchPeer(p);
  }

  // 방 참가
  join(code, first = false) {
    this.role = 'guest'; this.code = code; this.first = first;
    this.status(this.ever ? 'lost' : 'connecting');
    const p = this.peer = new window.Peer(peerOptions());
    p.on('open', () => this.dial());
    this.watchPeer(p);
  }

  watchPeer(p) {
    p.on('disconnected', () => {
      // 서버와의 연결만 끊긴 것. 기기끼리 연결은 그대로일 수 있다
      if (this.closed || p !== this.peer) return;
      setTimeout(() => { if (!this.closed && p === this.peer && p.disconnected && !p.destroyed) p.reconnect(); }, RETRY_MS);
    });
    p.on('error', e => {
      if (this.closed || p !== this.peer) return;
      if (e.type === 'unavailable-id' && this.first) { this.status('taken'); return; }
      if (e.type === 'peer-unavailable') {
        if (this.first) { this.status('notfound'); return; }
        this.status('lost'); this.retry(); return;
      }
      if (!this.conn?.open) this.status(this.role === 'host' && !this.ever ? 'connecting' : 'lost');
      this.retry();
    });
  }

  dial() {
    if (this.closed || this.conn?.open) return;
    this.dialAt = Date.now();
    this.attach(this.peer.connect(PREFIX + this.code, { reliable: true }));
  }

  retry() {
    clearTimeout(this.rt);
    this.rt = setTimeout(() => {
      this.rt = null;
      if (this.closed) return;
      const p = this.peer;
      if (!p || p.destroyed || (this.role === 'host' && p.disconnected && !p.open)) {
        try { p?.destroy(); } catch { /* 무시 */ }
        if (this.role === 'host') this.host(this.code); else this.join(this.code);
        return;
      }
      if (this.conn?.open) return;
      if (p.disconnected) p.reconnect();        // 다시 열리면 open 이벤트에서 dial
      else if (this.role === 'guest') this.dial();
    }, RETRY_MS);
  }

  attach(c) {
    if (this.conn && this.conn !== c) { try { this.conn.close(); } catch { /* 무시 */ } }
    this.conn = c;
    c.on('open', () => {
      if (this.conn !== c) return;
      this.first = false; this.ever = true; this.lastSeen = Date.now();
      this.status('connected');
    });
    c.on('data', d => {
      if (this.conn !== c) return;
      this.lastSeen = Date.now();
      if (d && d.t === 'ping') return;
      this.h.onMessage(d);
    });
    c.on('close', () => { if (this.conn === c) { this.conn = null; this.lost(); } });
    c.on('error', () => { /* close에서 처리 */ });
  }

  lost() {
    if (this.closed) return;
    this.status(this.role === 'host' && !this.ever ? 'waiting' : 'lost');
    if (this.role === 'guest') this.retry();
  }

  // 3초마다 신호를 보내고, 12초 동안 아무것도 안 오면 끊긴 것으로 본다
  beat() {
    const c = this.conn;
    if (!c || !c.open) {
      // 참가한 쪽이 연결을 시도했는데 10초 동안 답이 없으면 다시 시도
      if (this.role === 'guest' && !this.closed && !this.rt && this.dialAt && Date.now() - this.dialAt > 10000) this.retry();
      return;
    }
    try { c.send({ t: 'ping' }); } catch { /* 무시 */ }
    if (Date.now() - this.lastSeen > DEAD_MS) {
      try { c.close(); } catch { /* 무시 */ }
      if (this.conn === c) { this.conn = null; this.lost(); }
    }
  }

  send(m) {
    if (!this.conn?.open) return false;
    try { this.conn.send(m); return true; } catch { return false; }
  }

  close() {
    this.closed = true;
    clearInterval(this.timer); clearTimeout(this.rt);
    try { this.conn?.close(); } catch { /* 무시 */ }
    try { this.peer?.destroy(); } catch { /* 무시 */ }
  }
}
