/* Exercises js/engine.js against the real local engine via a Worker shim (child process over stdio). */
const cp = require('child_process'), path = require('path'), fs = require('fs'), vm = require('vm');
const root = path.join(__dirname, '..');
class Worker {
  constructor(p) {
    this.p = cp.spawn(process.execPath, [path.join(root, p)], { stdio: 'pipe' }); let buf = '';
    this.p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); this.onmessage && this.onmessage({ data: l }); } });
  }
  postMessage(c) { this.p.stdin.write(c + '\n'); }
  terminate() { this.p.kill(); }
}
const ctx = { Worker, setTimeout, clearTimeout, console }; ctx.self = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'js/engine.js'), 'utf8'), ctx);
const Engine = ctx.Engine; const Chess = require('../js/chess.js');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const e = new Engine('engine/stockfish.js'); await e.start();
  ok(/Stockfish/.test(e.name), 'start(): uci/isready handshake, name = ' + e.name);
  let infos = 0;
  const r = await e.search(Chess.START, { depth: 8 }, () => infos++);
  ok(/^[a-h][1-8][a-h][1-8]/.test(r.bestmove) && r.depth >= 8 && r.score && r.pv.length, `depth search: ${r.bestmove}, depth ${r.depth}, score ${JSON.stringify(r.score)}, ${infos} info callbacks`);
  const mate = await e.search('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', { movetime: 300 });
  ok(mate.bestmove === 'a1a8' && mate.score.mate === 1, 'movetime search finds mate in 1: ' + JSON.stringify(mate.score));
  const g = new Chess('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'); ok(g.san(g.findUci('a1a8')) === 'Ra8#', 'SAN of mating move = Ra8#');
  // infinite search, then superseding requests in quick succession (the stale one must be skipped, nothing may hang)
  const inf = e.search(Chess.START, {});
  await new Promise(r => setTimeout(r, 400));
  const b = e.search('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', {});
  const c = e.search('rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1', { depth: 6 });
  const [ri, rb, rc] = await Promise.race([Promise.all([inf, b, c]), new Promise((_, j) => setTimeout(() => j(new Error('HANG')), 15000))]);
  ok(ri.bestmove && rb.superseded === true && /^[a-h][1-8]/.test(rc.bestmove), `superseding: inf->${ri.bestmove}, skipped=${rb.superseded}, last->${rc.bestmove}`);
  e.terminate(); console.log(fails ? 'FAILED' : 'wrapper OK'); process.exit(fails ? 1 : 0);
})().catch(err => { console.log('FAIL ' + err.message); process.exit(1); });
