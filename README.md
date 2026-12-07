# Offline Chess (local Stockfish 19 WASM)

Everything runs in the browser from files in this folder. No CDN, no remote engine, no network calls.

## Run

Browsers refuse to start Workers/WASM from `file://`, so serve the folder locally (any static server works):

    python3 -m http.server 8000      # then open http://localhost:8000
    # or: npx serve .

Once the page has loaded, you can switch off the internet: play, hints, live analysis and
whole-game analysis keep working because the engine is `engine/stockfish.js` + `engine/stockfish.wasm`.
The Worker finds its WASM by replacing `.js` with `.wasm` in its own path, so keep both files side by side with the same base name.

## Layout

    engine/stockfish.js     Stockfish.js 19 (lite, single-threaded) — this file IS the Web Worker script
    engine/stockfish.wasm   the engine binary (1.8 MB)
    engine/LICENSE          GPLv3
    engine/VERSION.txt
    js/chess.js             move generation / rules (perft-tested)
    js/engine.js            UCI wrapper: new Worker('engine/stockfish.js') + uci/isready/position/go/stop
    js/app.js, index.html   UI

## Verify

    node tests/verify.js           # CDN/URL scan, file + WASM validity, Worker-path emulation, real UCI session, perft
    node tests/engine-wrapper.js   # js/engine.js against the real engine

Needs only Node 18+ and no network.

## License

Stockfish is GPLv3. If you distribute this site, you must make the corresponding source available
(Stockfish.js: https://github.com/nmrugg/stockfish.js — Stockfish: https://github.com/official-stockfish/Stockfish).
