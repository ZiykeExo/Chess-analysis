(function () {
  const $ = id => document.getElementById(id);
  const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟\uFE0E' };
  const game = new Chess();
  let fens = [game.fen()], ucis = [], sans = [];
  let view = 0, flipped = false, sel = -1, hint = null, thinking = false, analyzing = false, token = 0;
  let evalsW = null, bestAt = null, cls = null;
  const engine = new Engine('engine/stockfish.js');   // local relative path
  let ready = false;

  /* ---------- helpers ---------- */
  const startTurn = () => fens[0].split(' ')[1];
  const startFull = () => parseInt(fens[0].split(' ')[5] || '1', 10) || 1;
  const toWhite = (score, fen) => {
    const sign = fen.split(' ')[1] === 'w' ? 1 : -1;
    return score.mate !== undefined ? { mate: score.mate * sign } : { cp: score.cp * sign };
  };
  const fmt = s => s.mate !== undefined ? (s.mate > 0 ? 'M' + s.mate : '-M' + Math.abs(s.mate)) : (s.cp >= 0 ? '+' : '') + (s.cp / 100).toFixed(2);
  const pct = s => s.mate !== undefined ? (s.mate > 0 ? 100 : 0) : 100 / (1 + Math.exp(-s.cp / 400));
  const clip = s => s.mate !== undefined ? (s.mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, s.cp));
  const pvToSan = (fen, pv, max) => {
    const g = new Chess(fen), out = []; 
    for (const u of pv.slice(0, max || 8)) {
      const m = g.findUci(u); if (!m) break;
      const num = g.turn === 'w' ? g.full + '. ' : (out.length ? '' : g.full + '… ');
      out.push(num + g.move(m));
    }
    return out.join(' ');
  };
  const engineColor = () => { const m = $('mode').value; return m === '2' ? null : (m === 'w' ? 'b' : 'w'); };
  const atEnd = () => view === fens.length - 1;

  /* ---------- rendering ---------- */
  function render() {
    const pos = new Chess(fens[view]);
    const boardEl = $('board'); boardEl.innerHTML = '';
    const last = view > 0 ? ucis[view - 1] : null;
    const lf = last ? Chess.sqIdx(last.slice(0, 2)) : -1, lt = last ? Chess.sqIdx(last.slice(2, 4)) : -1;
    const targets = (atEnd() && sel >= 0) ? pos.movesFrom(sel) : [];
    const chk = pos.inCheck() ? pos.kingSq(pos.turn) : -1;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const i = flipped ? (7 - r) * 8 + (7 - c) : r * 8 + c;
      const d = document.createElement('div');
      d.className = 'sq ' + (((i >> 3) + (i & 7)) % 2 === 0 ? 'l' : 'd');
      if (i === lf || i === lt) d.classList.add('last');
      if (i === sel) d.classList.add('sel');
      if (i === chk) d.classList.add('chk');
      if (hint && (i === hint.from || i === hint.to)) d.classList.add('hint');
      const t = targets.find(m => m.to === i);
      if (t) d.classList.add(pos.board[i] || t.flag === 'e' ? 'cap' : 'dot');
      const p = pos.board[i];
      if (p) { const s = document.createElement('span'); s.className = p === p.toUpperCase() ? 'pw' : 'pb'; s.textContent = GLYPH[p.toLowerCase()]; d.appendChild(s); }
      if (c === 0) { const e = document.createElement('i'); e.className = 'coord rk'; e.textContent = 8 - (i >> 3); e.style.fontStyle = 'normal'; d.appendChild(e); }
      if (r === 7) { const e = document.createElement('i'); e.className = 'coord fl'; e.textContent = 'abcdefgh'[i & 7]; e.style.fontStyle = 'normal'; d.appendChild(e); }
      d.onclick = () => onSquare(i);
      boardEl.appendChild(d);
    }
    renderMoves(); $('fen').value = fens[view];
    const st = atEnd() ? game.status() : pos.status();
    $('result').textContent = (atEnd() && st) ? `${st.result} — ${st.reason}` : '';
    if (st) setEval({ cp: st.result === '1/2-1/2' ? 0 : 0 }, fens[view], st);
  }
  function renderMoves() {
    const el = $('moves'); el.innerHTML = '';
    const white0 = startTurn() === 'w';
    const rows = []; let k = 1;
    if (!white0) rows.push({ n: startFull(), w: null, b: 1 });
    for (; k <= sans.length; k++) {
      const isW = (k % 2 === 1) === white0;
      if (isW) rows.push({ n: startFull() + Math.floor((k - 1 + (white0 ? 0 : 1)) / 2), w: k, b: null });
      else if (rows.length && rows[rows.length - 1].b === null && rows[rows.length - 1].w !== null) rows[rows.length - 1].b = k;
    }
    if (!white0 && rows[0]) rows[0].b = sans.length ? 1 : null;
    const cell = ply => {
      const s = document.createElement('span');
      if (ply === null) return s;
      s.className = 'm' + (ply === view ? ' cur' : '');
      const q = cls && cls[ply];
      s.textContent = sans[ply - 1] + (q ? q.mark : '');
      if (q) { s.classList.add(q.cls); s.title = q.tip; }
      s.onclick = () => { view = ply; sel = -1; hint = null; render(); startLive(); };
      return s;
    };
    for (const r of rows) {
      const n = document.createElement('span'); n.textContent = r.n + '.'; n.style.color = 'var(--muted)';
      el.appendChild(n); el.appendChild(cell(r.w)); el.appendChild(cell(r.b));
    }
    const cur = el.querySelector('.cur'); if (cur) cur.scrollIntoView({ block: 'nearest' });
  }
  function setEval(score, fen, over) {
    if (over) {
      $('eval').textContent = over.result === '1/2-1/2' ? '½–½' : over.result; $('pv').textContent = over.reason; $('depth').textContent = '';
      $('barw').style.height = (over.result === '1-0' ? 100 : over.result === '0-1' ? 0 : 50) + '%'; $('bartxt').textContent = ''; return;
    }
    const w = toWhite(score, fen);
    $('eval').textContent = fmt(w); $('bartxt').textContent = fmt(w);
    $('barw').style.height = pct(w) + '%';
  }

  /* ---------- input ---------- */
  function onSquare(i) {
    if (!atEnd() || thinking || analyzing || game.status()) return;
    if (engineColor() === game.turn) return;
    const p = game.board[i];
    const mine = p && (p === p.toUpperCase()) === (game.turn === 'w');
    if (sel >= 0) {
      const cands = game.movesFrom(sel).filter(m => m.to === i);
      if (cands.length) { choose(cands).then(m => play(m)); return; }
    }
    sel = mine ? i : -1; hint = null; render();
  }
  function choose(cands) {
    if (cands.length === 1) return Promise.resolve(cands[0]);
    return new Promise(res => {
      const box = $('promo'), inner = box.firstElementChild; inner.innerHTML = '';
      for (const pr of 'qrbn') {
        const b = document.createElement('button'); const white = game.turn === 'w';
        b.textContent = GLYPH[pr]; b.className = white ? 'pw' : 'pb'; b.style.background = '#a9794f';
        b.onclick = () => { box.style.display = 'none'; res(cands.find(m => m.promo === pr)); };
        inner.appendChild(b);
      }
      box.style.display = 'flex';
    });
  }
  function play(m) {
    token++; if (engine.worker) engine.stop();
    const u = game.uci(m), san = game.move(m);
    ucis.push(u); sans.push(san); fens.push(game.fen());
    view = fens.length - 1; sel = -1; hint = null; evalsW = null; cls = null; $('asum').textContent = ''; drawGraph();
    render(); next();
  }
  function next() {
    if (game.status()) return;
    if (engineColor() === game.turn && ready) engineMove(); else startLive();
  }

  /* ---------- engine use ---------- */
  async function engineMove() {
    const my = ++token; thinking = true; $('status').textContent = 'Engine thinking…';
    const fen = game.fen();
    const r = await engine.search(fen, { movetime: +$('think').value }, i => { if (my === token) setEvalInfo(i, fen); });
    thinking = false;
    if (my !== token) return;
    $('status').textContent = 'Your move';
    const m = r.bestmove && game.findUci(r.bestmove);
    if (m) play(m);
  }
  function setEvalInfo(i, fen) {
    setEval(i.score, fen);
    $('pv').textContent = pvToSan(fen, i.pv, 8); $('depth').textContent = 'depth ' + i.depth;
  }
  function startLive() {
    if (!ready || thinking || analyzing) return;
    const fen = fens[view];
    if (new Chess(fen).status()) { engine.stop(); return; }
    if (!$('live').checked) { engine.stop(); return; }
    const my = ++token;
    engine.search(fen, {}, i => { if (my === token) setEvalInfo(i, fen); });
  }
  async function showHint() {
    if (!ready || thinking || analyzing || !atEnd() || game.status()) return;
    const my = ++token, fen = game.fen();
    $('status').textContent = 'Searching…';
    const r = await engine.search(fen, { movetime: 1000 }, i => { if (my === token) setEvalInfo(i, fen); });
    if (my !== token) return;
    $('status').textContent = 'Ready';
    const m = r.bestmove && game.findUci(r.bestmove);
    if (m) { hint = m; render(); }
    startLive();
  }

  /* ---------- whole-game analysis ---------- */
  async function analyzeGame() {
    if (!ready || thinking || analyzing || sans.length === 0) return;
    analyzing = true; token++; const my = token; $('analyze').disabled = true;
    const depth = +$('adepth').value, n = fens.length;
    const ev = new Array(n), best = new Array(n);
    for (let i = 0; i < n; i++) {
      $('aprog').textContent = `Analyzing ${i + 1}/${n}…`;
      const g = new Chess(fens[i]), st = g.status();
      if (st) { ev[i] = st.result === '1-0' ? 1000 : st.result === '0-1' ? -1000 : 0; best[i] = null; continue; }
      const r = await engine.search(fens[i], { depth });
      if (my !== token) { analyzing = false; $('analyze').disabled = false; $('aprog').textContent = 'Cancelled'; return; }
      ev[i] = clip(toWhite(r.score, fens[i])); best[i] = r.bestmove;
    }
    evalsW = ev; bestAt = best; cls = {};
    const tot = { w: { i: 0, m: 0, b: 0, loss: 0, n: 0 }, b: { i: 0, m: 0, b: 0, loss: 0, n: 0 } };
    for (let k = 1; k < n; k++) {
      const white = (k % 2 === 1) === (startTurn() === 'w');
      let loss = white ? ev[k - 1] - ev[k] : ev[k] - ev[k - 1];
      if (ucis[k - 1] === best[k - 1]) loss = 0;
      loss = Math.max(0, loss);
      const side = tot[white ? 'w' : 'b']; side.loss += loss; side.n++;
      let mark = '', c = '';
      if (loss >= 300) { mark = '??'; c = 'blunder'; side.b++; } else if (loss >= 150) { mark = '?'; c = 'mistake'; side.m++; } else if (loss >= 70) { mark = '?!'; c = 'inacc'; side.i++; }
      let tip = `loss ${(loss / 100).toFixed(2)}`;
      if (best[k - 1] && ucis[k - 1] !== best[k - 1]) tip += ` — best was ${pvToSan(fens[k - 1], [best[k - 1]], 1).replace(/^\d+\.+\s*…?\s*/, '')}`;
      cls[k] = { mark, cls: c, tip };
    }
    const line = (nm, s) => `${nm}: ${s.i} inaccuracies, ${s.m} mistakes, ${s.b} blunders, avg loss ${s.n ? (s.loss / s.n / 100).toFixed(2) : '0.00'}`;
    $('asum').innerHTML = line('White', tot.w) + '<br>' + line('Black', tot.b);
    $('aprog').textContent = 'Done'; analyzing = false; $('analyze').disabled = false;
    drawGraph(); render(); startLive();
  }
  function drawGraph() {
    const cv = $('graph'), c = cv.getContext('2d'), W = cv.width, H = cv.height;
    c.clearRect(0, 0, W, H);
    c.strokeStyle = '#888'; c.beginPath(); c.moveTo(0, H / 2); c.lineTo(W, H / 2); c.stroke();
    if (!evalsW) return;
    const n = evalsW.length, x = i => n < 2 ? 0 : i * (W - 1) / (n - 1), y = v => H / 2 - (v / 1000) * (H / 2 - 4);
    c.beginPath(); c.moveTo(x(0), H / 2);
    evalsW.forEach((v, i) => c.lineTo(x(i), y(v))); c.lineTo(x(n - 1), H / 2); c.closePath();
    c.fillStyle = 'rgba(160,160,160,.55)'; c.fill();
    c.beginPath(); evalsW.forEach((v, i) => i ? c.lineTo(x(i), y(v)) : c.moveTo(x(i), y(v))); c.strokeStyle = '#1976d2'; c.lineWidth = 2; c.stroke();
    const vx = x(view); c.strokeStyle = '#e53935'; c.lineWidth = 1; c.beginPath(); c.moveTo(vx, 0); c.lineTo(vx, H); c.stroke();
  }

  /* ---------- controls ---------- */
  function reset(fen) {
    token++; if (engine.worker) { engine.stop(); engine.newGame(); }
    thinking = false; analyzing = false; $('analyze').disabled = false; $('aprog').textContent = '';
    game.load(fen || Chess.START); fens = [game.fen()]; ucis = []; sans = []; view = 0; sel = -1; hint = null; evalsW = null; cls = null;
    $('asum').textContent = ''; $('pv').textContent = ''; $('depth').textContent = ''; $('eval').textContent = '–';
    drawGraph();
    const ec = engineColor(); if (ec === 'w') flipped = false; else if (ec === 'b') flipped = true;
    render(); next();
  }
  for (let i = 0; i <= 20; i++) { const o = document.createElement('option'); o.value = i; o.textContent = 'Level ' + i + (i === 20 ? ' (max)' : ''); if (i === 8) o.selected = true; $('level').appendChild(o); }
  $('level').onchange = () => engine.setOption('Skill Level', $('level').value);
  $('new').onclick = () => reset();
  $('mode').onchange = () => reset();
  $('flip').onclick = () => { flipped = !flipped; render(); };
  $('undo').onclick = () => {
    token++; if (engine.worker) engine.stop(); thinking = false; analyzing = false; $('analyze').disabled = false;
    let k = engineColor() ? 2 : 1;
    if (engineColor() && game.turn === engineColor()) k = 1;   // engine to move: only undo the human's last move
    while (k-- > 0 && game.hist.length) { game.undo(); ucis.pop(); sans.pop(); fens.pop(); }
    view = fens.length - 1; sel = -1; hint = null; evalsW = null; cls = null; $('asum').textContent = ''; drawGraph(); render();
    if (engineColor() === game.turn) startLive(); else next();
  };
  $('hint').onclick = showHint;
  $('live').onchange = startLive;
  $('analyze').onclick = analyzeGame;
  $('loadfen').onclick = () => { try { new Chess($('fen').value); $('mode').value = '2'; reset($('fen').value); } catch (e) { alert('Invalid FEN: ' + e.message); } };
  $('copyfen').onclick = () => { $('fen').select(); try { document.execCommand('copy'); } catch (e) {} };
  $('graph').onclick = e => {
    if (!evalsW) return; const r = $('graph').getBoundingClientRect();
    view = Math.round((e.clientX - r.left) / r.width * (evalsW.length - 1)); sel = -1; hint = null; render(); drawGraph(); startLive();
  };
  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === 'ArrowLeft' && view > 0) { view--; sel = -1; hint = null; render(); drawGraph(); startLive(); }
    if (e.key === 'ArrowRight' && view < fens.length - 1) { view++; sel = -1; hint = null; render(); drawGraph(); startLive(); }
  });

  /* ---------- boot ---------- */
  render();
  if (location.protocol === 'file:') {
    $('status').textContent = 'Open this through a local web server, not file:// (browsers block Workers/WASM there). See README.';
  } else {
    engine.start().then(() => {
      ready = true; engine.setOption('Skill Level', $('level').value);
      $('status').textContent = (engine.name || 'Stockfish') + ' — local, offline';
      reset();
    }).catch(err => { $('status').textContent = 'Engine failed to start: ' + err.message; });
  }
})();
