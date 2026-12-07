/* Offline verification. Run: node tests/verify.js   (needs no network, no npm packages) */
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const root = path.join(__dirname, '..');
let fails = 0;
process.on('uncaughtException', e => { console.log('FAIL uncaught exception: ' + String(e && e.message || e).slice(0, 300)); process.exit(1); });
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };

/* 1 + 2: scan sources for CDNs / remote loading */
const CDN = /jsdelivr|unpkg|cdnjs|cloudflare|githubusercontent|raw\.github|esm\.sh|skypack|googleapis|gstatic|stockfish\.online|lichess\.org\/api|chess\.com\/callback/i;
const REMOTE_API = /\bimportScripts\s*\(|\bimport\s*\(|XMLHttpRequest|WebSocket|<script[^>]+src=["']https?:|<link[^>]+href=["']https?:|@import\s+url\(["']?https?:/;
function walk(d) { return fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]); }
const files = walk(root).filter(f => !f.endsWith('.wasm') && !f.endsWith('LICENSE') && !f.endsWith('verify.js') && !f.endsWith('.md'));
let cdnHits = [], remoteHits = [], urlHits = [];
for (const f of files) {
  const rel = path.relative(root, f), txt = fs.readFileSync(f, 'utf8');
  if (CDN.test(txt)) cdnHits.push(rel);
  const isEng = rel === path.join('engine', 'stockfish.js');
  if (REMOTE_API.test(isEng ? txt.replace(/XMLHttpRequest/g, '') : txt)) remoteHits.push(rel);   // engine's XHR is Emscripten glue; it is instrumented in the Worker test below
  const isEngine = rel === path.join('engine', 'stockfish.js');
  const body = isEngine ? txt.replace(/^\/\*![\s\S]*?\*\//, '') : txt;   // engine license header comment is documentation only
  for (const m of body.match(/https?:\/\/[^\s"'`)<>]+/g) || []) urlHits.push(rel + ' -> ' + m);
}
ok(!cdnHits.length, 'no CDN hostnames in source ' + cdnHits.join(','));
ok(!remoteHits.length, 'no importScripts/dynamic import/XHR/WebSocket/remote <script>/<link> ' + remoteHits.join(','));
ok(!urlHits.length, 'no http(s) URLs in code (engine header comment excluded) ' + urlHits.join('; '));
const fetchers = files.filter(f => /\bfetch\s*\(/.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(root, f));
ok(fetchers.every(f => f === path.join('engine', 'stockfish.js')), 'fetch() only used inside engine/stockfish.js (to load its own local .wasm): ' + fetchers.join(','));

/* 3: engine files exist */
for (const f of ['engine/stockfish.js', 'engine/stockfish.wasm', 'engine/LICENSE']) ok(fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).size > 1000, 'exists: ' + f);

/* 4: wasm valid */
const wasm = fs.readFileSync(path.join(root, 'engine/stockfish.wasm'));
ok(wasm.slice(0, 4).equals(Buffer.from([0, 0x61, 0x73, 0x6d])), 'wasm magic bytes (\\0asm)');
ok(WebAssembly.validate(wasm), 'WebAssembly.validate() accepts stockfish.wasm (' + wasm.length + ' bytes)');

/* 5: browser-Worker code path, emulated: run the worker script in a sandbox that looks like a
   WorkerGlobalScope served from http://localhost/engine/stockfish.js, and record every fetch(). */
function workerTest() {
  return new Promise((resolve, reject) => {
    const fetched = [], out = [], xhr = [];
    const base = 'http://localhost:8000/engine/stockfish.js';
    const sandbox = {
      console, WebAssembly, URL, TextDecoder, TextEncoder, setTimeout, clearTimeout, setInterval, clearInterval,
      Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array,
      ArrayBuffer, SharedArrayBuffer, DataView, Atomics, Promise, Date, Math, Object, Array, String, Number, Error, Symbol, Map, Set, JSON, Reflect, Proxy, RegExp,
      performance: { now: () => Date.now() },
      crypto: { getRandomValues: a => require('crypto').randomFillSync(a) },
      queueMicrotask, Response, Headers, ReadableStream,
      fetch: url => {
        fetched.push(String(url));
        const u = String(url);
        if (!u.startsWith('http://localhost:8000/engine/')) return Promise.reject(new Error('NON-LOCAL FETCH ' + u));
        const b = fs.readFileSync(path.join(root, new URL(u).pathname));
        return Promise.resolve(new Response(b, { status: 200, headers: { 'Content-Type': 'application/wasm', 'Content-Length': String(b.length) } }));
      },
    };
    sandbox.self = sandbox; sandbox.globalThis = sandbox;
    sandbox.location = new URL(base); sandbox.location.origin = 'http://localhost:8000';
    sandbox.WorkerGlobalScope = function () {};
    sandbox.onmessage = null;                       // a real WorkerGlobalScope has this property
    sandbox.XMLHttpRequest = function () { xhr.push('constructed'); throw new Error('XHR must not be used'); };
    sandbox.postMessage = d => { if (typeof d === 'string') { out.push(d); sandbox.__on && sandbox.__on(d); } };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root, 'engine/stockfish.js'), 'utf8'), sandbox, { filename: 'engine/stockfish.js' });
    const send = c => sandbox.onmessage({ data: c });
    const wait = (test, ms) => new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout')), ms);
      const chk = () => { const l = out.find(test); if (l) { clearTimeout(t); res(l); } };
      sandbox.__on = chk; chk();
    });
    (async () => {
      await new Promise(r => setTimeout(r, 1500));
      send('uci'); await wait(l => l === 'uciok', 20000);
      send('isready'); await wait(l => l === 'readyok', 20000);
      send('position startpos moves e2e4 e7e5');
      send('go depth 10');
      const bm = await wait(l => l.startsWith('bestmove'), 60000);
      resolve({ fetched, out, bm, xhr });
    })().catch(reject);
  });
}

/* 6/7: real UCI session through Node (stdin/stdout) */
function uciNode() {
  return new Promise((resolve, reject) => {
    const p = cp.spawn(process.execPath, [path.join(root, 'engine/stockfish.js')], { stdio: 'pipe' });
    let buf = ''; const lines = [];
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(buf.slice(0, i).trim()); buf = buf.slice(i + 1); } });
    p.stderr.on('data', d => process.stderr.write(d));
    const waitFor = (t, ms) => new Promise((res, rej) => { const s = Date.now(); const iv = setInterval(() => { const l = lines.find(t); if (l) { clearInterval(iv); res(l); } else if (Date.now() - s > ms) { clearInterval(iv); rej(new Error('timeout')); } }, 20); });
    (async () => {
      p.stdin.write('uci\n'); await waitFor(l => l === 'uciok', 30000);
      p.stdin.write('isready\n'); await waitFor(l => l === 'readyok', 30000);
      p.stdin.write('position fen 6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1\ngo depth 12\n');   // back-rank mate in 1: Ra8#
      const bm = await waitFor(l => l.startsWith('bestmove'), 60000);
      p.stdin.write('quit\n'); setTimeout(() => p.kill(), 200);
      resolve({ lines, bm });
    })().catch(e => { p.kill(); reject(e); });
  });
}

(async () => {
  try {
    const w = await workerTest();
    ok(w.fetched.length > 0 && w.fetched.every(u => u === 'http://localhost:8000/engine/stockfish.wasm'), 'Worker path fetched only the local wasm: ' + JSON.stringify(w.fetched));
    ok(w.xhr.length === 0, 'Worker path made no XMLHttpRequest calls');
    ok(w.out.includes('uciok') && w.out.includes('readyok') && /^bestmove [a-h][1-8][a-h][1-8]/.test(w.bm), 'Worker path: uci/isready/position/go OK -> ' + w.bm);
    const info = w.out.filter(l => l.startsWith('info') && l.includes(' pv ')).pop();
    console.log('     last info:', (info || '').slice(0, 120));
  } catch (e) { ok(false, 'Worker-path emulation: ' + e.message); }
  try {
    const n = await uciNode();
    ok(n.lines.includes('uciok') && n.lines.includes('readyok'), 'Node UCI: uciok + readyok');
    ok(/^bestmove a1a8/.test(n.bm), 'Node UCI: finds back-rank mate -> ' + n.bm);
    console.log('     engine id:', n.lines.find(l => l.startsWith('id name')));
  } catch (e) { ok(false, 'Node UCI session: ' + e.message); }
  /* rules module perft */
  const Chess = require('../js/chess.js');
  ok(new Chess().perft(4) === 197281, 'chess.js perft(4) startpos = 197281');
  ok(new Chess('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1').perft(3) === 97862, 'chess.js perft(3) kiwipete = 97862');
  console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll checks passed');
  process.exit(fails ? 1 : 0);
})();
