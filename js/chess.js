/* Minimal local chess rules engine (no dependencies). Board index 0 = a8 ... 63 = h1. */
(function (root) {
  const FILES = 'abcdefgh';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const sqName = i => FILES[i & 7] + (8 - (i >> 3));
  const sqIdx = s => (8 - parseInt(s[1], 10)) * 8 + FILES.indexOf(s[0]);
  const isWhite = p => p >= 'A' && p <= 'Z';
  const KN = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
  const KG = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
  const DG = [[-1,-1],[-1,1],[1,-1],[1,1]], ST = [[-1,0],[1,0],[0,-1],[0,1]];

  class Chess {
    constructor(fen) { this.load(fen || START); }
    load(fen) {
      const f = fen.trim().split(/\s+/);
      if (f.length < 4) throw new Error('Bad FEN');
      this.board = [];
      const rows = f[0].split('/');
      if (rows.length !== 8) throw new Error('Bad FEN rows');
      for (const row of rows) for (const ch of row) {
        if (/\d/.test(ch)) for (let k = 0; k < +ch; k++) this.board.push('');
        else if ('pnbrqkPNBRQK'.includes(ch)) this.board.push(ch);
        else throw new Error('Bad FEN piece');
      }
      if (this.board.length !== 64) throw new Error('Bad FEN size');
      if (this.board.filter(p => p === 'K').length !== 1 || this.board.filter(p => p === 'k').length !== 1) throw new Error('Need one king per side');
      this.turn = f[1] === 'b' ? 'b' : 'w';
      this.castling = f[2] === '-' ? '' : f[2];
      this.ep = f[3] === '-' ? -1 : sqIdx(f[3]);
      this.half = parseInt(f[4] || '0', 10) || 0;
      this.full = parseInt(f[5] || '1', 10) || 1;
      this.hist = [];
      this.keys = [this._key()];
    }
    _key() { return this.board.join(',') + this.turn + this.castling; }
    fen() {
      let s = '';
      for (let r = 0; r < 8; r++) {
        let e = 0;
        for (let c = 0; c < 8; c++) {
          const p = this.board[r * 8 + c];
          if (!p) e++; else { if (e) { s += e; e = 0; } s += p; }
        }
        if (e) s += e;
        if (r < 7) s += '/';
      }
      return `${s} ${this.turn} ${this.castling || '-'} ${this.ep < 0 ? '-' : sqName(this.ep)} ${this.half} ${this.full}`;
    }
    _snap() { return { b: this.board.slice(), t: this.turn, c: this.castling, e: this.ep, h: this.half, f: this.full }; }
    _restore(s) { this.board = s.b; this.turn = s.t; this.castling = s.c; this.ep = s.e; this.half = s.h; this.full = s.f; }

    attacked(sq, by) {
      const b = this.board, r = sq >> 3, c = sq & 7;
      const at = (rr, cc) => rr >= 0 && rr < 8 && cc >= 0 && cc < 8 ? b[rr * 8 + cc] : null;
      const W = by === 'w';
      const pr = W ? r + 1 : r - 1, pp = W ? 'P' : 'p';
      if (at(pr, c - 1) === pp || at(pr, c + 1) === pp) return true;
      const n = W ? 'N' : 'n', k = W ? 'K' : 'k';
      for (const [dr, dc] of KN) if (at(r + dr, c + dc) === n) return true;
      for (const [dr, dc] of KG) if (at(r + dr, c + dc) === k) return true;
      const q = W ? 'Q' : 'q', rk = W ? 'R' : 'r', bs = W ? 'B' : 'b';
      for (const [dirs, a] of [[DG, bs], [ST, rk]]) for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
          const p = b[rr * 8 + cc];
          if (p) { if (p === a || p === q) return true; break; }
          rr += dr; cc += dc;
        }
      }
      return false;
    }
    kingSq(color) { return this.board.indexOf(color === 'w' ? 'K' : 'k'); }
    inCheck(color) { color = color || this.turn; return this.attacked(this.kingSq(color), color === 'w' ? 'b' : 'w'); }

    _pseudo() {
      const b = this.board, W = this.turn === 'w', out = [];
      const enemy = p => p && isWhite(p) !== W;
      const push = (from, to, piece, extra) => out.push(Object.assign({ from, to, piece, captured: b[to] || '', promo: '', flag: '' }, extra));
      for (let i = 0; i < 64; i++) {
        const p = b[i];
        if (!p || isWhite(p) !== W) continue;
        const t = p.toLowerCase(), r = i >> 3, c = i & 7;
        if (t === 'p') {
          const d = W ? -1 : 1, start = W ? 6 : 1, last = W ? 0 : 7, r1 = r + d;
          const add = (to, extra) => {
            if ((to >> 3) === last) for (const pr of 'qrbn') push(i, to, p, Object.assign({ promo: pr }, extra));
            else push(i, to, p, extra);
          };
          if (r1 >= 0 && r1 < 8) {
            if (!b[r1 * 8 + c]) {
              add(r1 * 8 + c);
              if (r === start && !b[(r + 2 * d) * 8 + c]) push(i, (r + 2 * d) * 8 + c, p, { flag: 'd' });
            }
            for (const dc of [-1, 1]) {
              const cc = c + dc; if (cc < 0 || cc > 7) continue;
              const to = r1 * 8 + cc;
              if (enemy(b[to])) add(to);
              else if (to === this.ep && !b[to]) push(i, to, p, { flag: 'e', captured: W ? 'p' : 'P' });
            }
          }
        } else if (t === 'n' || t === 'k') {
          for (const [dr, dc] of (t === 'n' ? KN : KG)) {
            const rr = r + dr, cc = c + dc;
            if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
            const to = rr * 8 + cc;
            if (!b[to] || enemy(b[to])) push(i, to, p);
          }
          if (t === 'k') {
            const opp = W ? 'b' : 'w', home = W ? 60 : 4;
            if (i === home && !this.attacked(home, opp)) {
              const K = W ? 'K' : 'k', Q = W ? 'Q' : 'q', R = W ? 'R' : 'r';
              if (this.castling.includes(K) && b[home + 3] === R && !b[home + 1] && !b[home + 2] &&
                  !this.attacked(home + 1, opp) && !this.attacked(home + 2, opp)) push(i, home + 2, p, { flag: 'k' });
              if (this.castling.includes(Q) && b[home - 4] === R && !b[home - 1] && !b[home - 2] && !b[home - 3] &&
                  !this.attacked(home - 1, opp) && !this.attacked(home - 2, opp)) push(i, home - 2, p, { flag: 'q' });
            }
          }
        } else {
          const dirs = t === 'b' ? DG : t === 'r' ? ST : DG.concat(ST);
          for (const [dr, dc] of dirs) {
            let rr = r + dr, cc = c + dc;
            while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
              const to = rr * 8 + cc;
              if (!b[to]) push(i, to, p);
              else { if (enemy(b[to])) push(i, to, p); break; }
              rr += dr; cc += dc;
            }
          }
        }
      }
      return out;
    }
    _apply(m) {
      const b = this.board, W = this.turn === 'w';
      b[m.to] = m.promo ? (W ? m.promo.toUpperCase() : m.promo) : m.piece;
      b[m.from] = '';
      if (m.flag === 'e') b[m.to + (W ? 8 : -8)] = '';
      if (m.flag === 'k') { b[m.to - 1] = b[m.to + 1]; b[m.to + 1] = ''; }
      if (m.flag === 'q') { b[m.to + 1] = b[m.to - 2]; b[m.to - 2] = ''; }
      let c = this.castling;
      if (m.piece === 'K') c = c.replace(/[KQ]/g, '');
      if (m.piece === 'k') c = c.replace(/[kq]/g, '');
      for (const s of [m.from, m.to]) {
        if (s === 63) c = c.replace('K', ''); if (s === 56) c = c.replace('Q', '');
        if (s === 7) c = c.replace('k', ''); if (s === 0) c = c.replace('q', '');
      }
      this.castling = c;
      this.ep = m.flag === 'd' ? (m.from + m.to) / 2 : -1;
      this.half = (m.piece.toLowerCase() === 'p' || m.captured) ? 0 : this.half + 1;
      if (!W) this.full++;
      this.turn = W ? 'b' : 'w';
    }
    legalMoves() {
      const res = [], me = this.turn;
      for (const m of this._pseudo()) {
        const s = this._snap();
        this._apply(m);
        if (!this.inCheck(me)) res.push(m);
        this._restore(s);
      }
      return res;
    }
    movesFrom(sq) { return this.legalMoves().filter(m => m.from === sq); }
    uci(m) { return sqName(m.from) + sqName(m.to) + m.promo; }
    findUci(str) {
      return this.legalMoves().find(m => this.uci(m) === str.toLowerCase()) || null;
    }
    san(m, legal) {
      legal = legal || this.legalMoves();
      let s;
      if (m.flag === 'k') s = 'O-O';
      else if (m.flag === 'q') s = 'O-O-O';
      else {
        const t = m.piece.toUpperCase();
        if (t === 'P') s = (m.captured ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
        else {
          const others = legal.filter(o => !(o.from === m.from && o.to === m.to && o.promo === m.promo) && o.piece === m.piece && o.to === m.to);
          let dis = '';
          if (others.length) {
            if (!others.some(o => (o.from & 7) === (m.from & 7))) dis = FILES[m.from & 7];
            else if (!others.some(o => (o.from >> 3) === (m.from >> 3))) dis = String(8 - (m.from >> 3));
            else dis = sqName(m.from);
          }
          s = t + dis + (m.captured ? 'x' : '') + sqName(m.to);
        }
      }
      const snap = this._snap();
      this._apply(m);
      if (this.inCheck(this.turn)) s += this.legalMoves().length ? '+' : '#';
      this._restore(snap);
      return s;
    }
    move(m) {
      const san = this.san(m);
      this.hist.push({ snap: this._snap(), move: m, san });
      this._apply(m);
      this.keys.push(this._key());
      return san;
    }
    undo() {
      const h = this.hist.pop();
      if (!h) return null;
      this._restore(h.snap);
      this.keys.pop();
      return h.move;
    }
    insufficient() {
      const ps = this.board.filter(p => p && p.toLowerCase() !== 'k');
      if (!ps.length) return true;
      if (ps.length === 1 && /[nb]/i.test(ps[0])) return true;
      return false;
    }
    /* returns null or { over:true, result:'1-0'|'0-1'|'1/2-1/2', reason } */
    status() {
      if (!this.legalMoves().length) {
        if (this.inCheck()) return { over: true, result: this.turn === 'w' ? '0-1' : '1-0', reason: 'Checkmate' };
        return { over: true, result: '1/2-1/2', reason: 'Stalemate' };
      }
      if (this.insufficient()) return { over: true, result: '1/2-1/2', reason: 'Insufficient material' };
      if (this.half >= 100) return { over: true, result: '1/2-1/2', reason: 'Fifty-move rule' };
      const k = this.keys[this.keys.length - 1];
      if (this.keys.filter(x => x === k).length >= 3) return { over: true, result: '1/2-1/2', reason: 'Threefold repetition' };
      return null;
    }
    perft(d) {
      if (d === 0) return 1;
      const ms = this.legalMoves();
      if (d === 1) return ms.length;
      let n = 0;
      for (const m of ms) { const s = this._snap(); this._apply(m); n += this.perft(d - 1); this._restore(s); }
      return n;
    }
  }
  Chess.START = START; Chess.sqName = sqName; Chess.sqIdx = sqIdx;
  if (typeof module !== 'undefined' && module.exports) module.exports = Chess; else root.Chess = Chess;
})(typeof self !== 'undefined' ? self : this);
