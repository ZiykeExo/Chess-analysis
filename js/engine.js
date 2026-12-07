/* UCI wrapper around the LOCAL Stockfish WASM worker. No network access of any kind. */
(function (root) {
  class Engine {
    constructor(path) {
      this.path = path || 'engine/stockfish.js';   // relative local path; wasm is resolved as engine/stockfish.wasm
      this.worker = null; this.listeners = new Set(); this.chain = Promise.resolve();
      this.current = null; this.name = ''; this.gen = 0;
    }
    _emit(line) { for (const l of [...this.listeners]) l(line); }
    start() {
      this.worker = new Worker(this.path);
      this.worker.onmessage = ev => { if (typeof ev.data === 'string') this._emit(ev.data); };
      this.worker.onerror = e => this._emit('error ' + (e.message || 'worker failed'));
      return this._wait('uci', l => l === 'uciok', 30000)
        .then(() => this._wait('isready', l => l === 'readyok', 30000))
        .then(() => { this.send('setoption name Hash value 16'); return this; });
    }
    send(cmd) { this.worker.postMessage(cmd); }
    _wait(cmd, test, timeout) {
      return new Promise((res, rej) => {
        const t = setTimeout(() => { this.listeners.delete(fn); rej(new Error('Engine timeout on ' + cmd)); }, timeout || 60000);
        const fn = line => {
          if (line.startsWith('id name ')) this.name = line.slice(8);
          if (line.startsWith('error ')) { clearTimeout(t); this.listeners.delete(fn); rej(new Error(line)); }
          else if (test(line)) { clearTimeout(t); this.listeners.delete(fn); res(line); }
        };
        this.listeners.add(fn);
        this.send(cmd);
      });
    }
    setOption(name, value) { this.send(`setoption name ${name} value ${value}`); }
    stop() { if (this.current) this.send('stop'); }
    /* opts: {depth, movetime}. onInfo receives parsed info. Resolves {bestmove, score, depth, pv}.
       score is from the side-to-move's view: {cp} or {mate}. */
    search(fen, opts, onInfo) {
      const g = ++this.gen;
      const run = () => new Promise(resolve => {
        const best = { bestmove: null, score: null, depth: 0, pv: [] };
        if (g !== this.gen) { best.superseded = true; return resolve(best); }   // a newer request replaced this one
        const fn = line => {
          if (line.startsWith('info ') && line.includes(' score ') && !line.includes('lowerbound') && !line.includes('upperbound')) {
            const m = line.match(/depth (\d+).*?score (cp|mate) (-?\d+).*?(?: pv (.*))?$/);
            if (m) {
              best.depth = +m[1]; best.score = { [m[2]]: +m[3] }; best.pv = m[4] ? m[4].trim().split(' ') : best.pv;
              if (onInfo) onInfo({ depth: best.depth, score: best.score, pv: best.pv });
            }
          } else if (line.startsWith('bestmove')) {
            const bm = line.split(' ')[1];
            best.bestmove = bm && bm !== '(none)' ? bm : null;
            this.listeners.delete(fn); this.current = null; resolve(best);
          }
        };
        this.listeners.add(fn);
        this.current = fn;
        this.send('position fen ' + fen);
        this.send(opts.movetime ? `go movetime ${opts.movetime}` : opts.depth ? `go depth ${opts.depth}` : 'go infinite');
      });
      if (this.current) this.send('stop');     // cancel any running search; wait for its bestmove
      this.chain = this.chain.then(run, run);
      return this.chain;
    }
    newGame() { this.send('ucinewgame'); }
    terminate() { if (this.worker) this.worker.terminate(); }
  }
  root.Engine = Engine;
})(self);
