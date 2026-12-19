/**
 * Zero-API-key client-side Chess AI engine powered by Stockfish 19 Lite Single WASM
 * in a non-blocking Web Worker, paired with a pure-JS alpha-beta Minimax fallback.
 */

const BASE_WEIGHTS = {
  p: 100,
  n: 320,
  b: 335,
  r: 500,
  q: 900,
  k: 20000,
};

const CENTER_BONUS = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [5, 10, 10, -10, -10, 10, 10, 5],
  [5, 5, 12, 16, 16, 12, 5, 5],
  [0, 8, 16, 26, 26, 16, 8, 0],
  [0, 8, 16, 26, 26, 16, 8, 0],
  [5, 5, 12, 16, 16, 12, 5, 5],
  [5, 10, 10, -10, -10, 10, 10, 5],
  [0, 0, 0, 0, 0, 0, 0, 0],
];

export const DIFFICULTY_PRESETS = {
  easy: {
    id: 'easy',
    label: 'Easy',
    eloLabel: '~700 ELO',
    skillLevel: 1,
    useEloLimit: false,
    depth: 2,
    moveTimeMs: 140,
    fallbackDepth: 1,
    blunderChance: 0.28,
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    eloLabel: '~1350 ELO',
    skillLevel: 9,
    useEloLimit: true,
    uciElo: 1350,
    depth: 5,
    moveTimeMs: 320,
    fallbackDepth: 2,
    blunderChance: 0.06,
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    eloLabel: '~2100+ ELO',
    skillLevel: 20,
    useEloLimit: false,
    depth: 12,
    moveTimeMs: 650,
    fallbackDepth: 3,
    blunderChance: 0,
  },
};

function evaluateBoard(chess) {
  if (chess.isCheckmate()) {
    return chess.turn() === 'w' ? -99999 : 99999;
  }
  if (chess.isDraw() || chess.isStalemate()) {
    return 0;
  }

  const grid = chess.board();
  let score = 0;

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const sq = grid[r][c];
      if (!sq) continue;
      let val = BASE_WEIGHTS[sq.type] || 0;
      val += CENTER_BONUS[r][c];
      if (sq.type === 'p') {
        const advance = sq.color === 'w' ? 6 - r : r - 1;
        val += advance * 9;
      }
      score += sq.color === 'b' ? val : -val;
    }
  }

  return score;
}

function orderMoves(moves) {
  return moves.sort((a, b) => {
    const capA = a.captured ? BASE_WEIGHTS[a.captured] - BASE_WEIGHTS[a.piece] * 0.1 : 0;
    const capB = b.captured ? BASE_WEIGHTS[b.captured] - BASE_WEIGHTS[b.piece] * 0.1 : 0;
    const promA = a.promotion ? 800 : 0;
    const promB = b.promotion ? 800 : 0;
    return capB + promB - (capA + promA);
  });
}

function minimax(chess, depth, alpha, beta, maximizingBlack, state) {
  if (state && (state.nodes += 1) % 256 === 0 && performance.now() > state.deadline) {
    state.aborted = true;
    return evaluateBoard(chess);
  }
  if (depth === 0 || chess.isGameOver()) {
    return evaluateBoard(chess);
  }

  const moves = orderMoves(chess.moves({ verbose: true }));
  if (maximizingBlack) {
    let best = -Infinity;
    for (const m of moves) {
      chess.move(m);
      const val = minimax(chess, depth - 1, alpha, beta, false, state);
      chess.undo();
      if (state?.aborted) return best > -Infinity ? best : val;
      if (val > best) best = val;
      if (val > alpha) alpha = val;
      if (beta <= alpha) break;
    }
    return best;
  }

  let best = Infinity;
  for (const m of moves) {
    chess.move(m);
    const val = minimax(chess, depth - 1, alpha, beta, true, state);
    chess.undo();
    if (state?.aborted) return best < Infinity ? best : val;
    if (val < best) best = val;
    if (val < beta) beta = val;
    if (beta <= alpha) break;
  }
  return best;
}

/**
 * Pure-JS fallback evaluator (alpha-beta pruning + piece-square tables)
 * used automatically if Stockfish WASM / Web Worker is unavailable.
 */
export function chooseFallbackMove(chess, difficulty = 'medium') {
  const preset = DIFFICULTY_PRESETS[difficulty] || DIFFICULTY_PRESETS.medium;
  const moves = orderMoves(chess.moves({ verbose: true }));
  if (moves.length === 0) return null;

  const isBlack = chess.turn() === 'b';
  const scored = [];
  const state = {
    nodes: 0,
    deadline: performance.now() + 260,
    aborted: false,
  };

  for (const m of moves) {
    chess.move(m);
    const val = minimax(
      chess,
      Math.max(0, preset.fallbackDepth - 1),
      -Infinity,
      Infinity,
      !isBlack,
      state
    );
    chess.undo();
    scored.push({ move: m, val });
    if (state.aborted) break;
  }

  scored.sort((a, b) => (isBlack ? b.val - a.val : a.val - b.val));

  // Occasional beginner inaccuracies on Easy difficulty
  if (preset.blunderChance > 0 && scored.length > 2 && Math.random() < preset.blunderChance) {
    const poolSize = Math.min(4, scored.length);
    const pickIdx = 1 + Math.floor(Math.random() * (poolSize - 1));
    return scored[pickIdx].move;
  }

  const bestScore = scored[0].val;
  const nearBest = scored.filter((item) => Math.abs(item.val - bestScore) <= 6);
  return nearBest[Math.floor(Math.random() * nearBest.length)]?.move || scored[0].move;
}

export function matchUciToChessMove(chess, uciStr) {
  if (!uciStr || uciStr === '(none)' || uciStr.length < 4) return null;
  const from = uciStr.slice(0, 2);
  const to = uciStr.slice(2, 4);
  const promo = uciStr.length >= 5 ? uciStr[4].toLowerCase() : undefined;

  const legal = chess.moves({ verbose: true });
  return (
    legal.find(
      (m) => m.from === from && m.to === to && (!promo || m.promotion === promo)
    ) || null
  );
}

/**
 * Coordinates Stockfish 19 Lite WASM inside a dedicated Web Worker with
 * clean fallback to pure-JS alpha-beta Minimax.
 */
export class ChessBotEngine {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.initPromise = null;
    this.useFallback = false;
    this.pendingResolve = null;
    this.pendingTimeout = null;
    this.engineName = 'Stockfish 19 Lite WASM';
  }

  async ensureWorker() {
    if (this.useFallback) return false;
    if (this.ready && this.worker) return true;
    if (this.initPromise) return this.initPromise;

    if (typeof Worker === 'undefined' || typeof window === 'undefined') {
      this.useFallback = true;
      this.engineName = 'Alpha-Beta Fallback';
      return false;
    }

    this.initPromise = new Promise((resolve) => {
      try {
        const worker = new Worker('/stockfish/stockfish-19-lite-single.js');
        this.worker = worker;

        let uciAck = false;
        const bootTimer = setTimeout(() => {
          if (!this.ready) {
            this.useFallback = true;
            this.engineName = 'Alpha-Beta Fallback';
            try {
              worker.terminate();
            } catch {
              // ignore
            }
            this.worker = null;
            resolve(false);
          }
        }, 3800);

        worker.onerror = () => {
          clearTimeout(bootTimer);
          this.useFallback = true;
          this.engineName = 'Alpha-Beta Fallback';
          this.worker = null;
          if (this.pendingResolve) {
            const res = this.pendingResolve;
            this.pendingResolve = null;
            clearTimeout(this.pendingTimeout);
            res(null);
          }
          resolve(false);
        };

        worker.onmessage = (ev) => {
          const line = String(ev.data || '').trim();
          if (!line) return;

          if (line === 'uciok' && !uciAck) {
            uciAck = true;
            worker.postMessage('isready');
            return;
          }

          if (line === 'readyok' && !this.ready) {
            clearTimeout(bootTimer);
            this.ready = true;
            this.engineName = 'Stockfish 19 WASM';
            resolve(true);
            return;
          }

          if (line.startsWith('bestmove ') && this.pendingResolve) {
            const token = line.split(/\s+/)[1];
            const res = this.pendingResolve;
            this.pendingResolve = null;
            clearTimeout(this.pendingTimeout);
            res(token);
          }
        };

        worker.postMessage('uci');
      } catch {
        this.useFallback = true;
        this.engineName = 'Alpha-Beta Fallback';
        resolve(false);
      }
    });

    return this.initPromise;
  }

  cancel() {
    clearTimeout(this.pendingTimeout);
    if (this.pendingResolve) {
      const res = this.pendingResolve;
      this.pendingResolve = null;
      res(null);
    }
    if (this.worker && this.ready) {
      try {
        this.worker.postMessage('stop');
      } catch {
        // ignore
      }
    }
  }

  async requestBestMove(chess, difficulty = 'medium') {
    const preset = DIFFICULTY_PRESETS[difficulty] || DIFFICULTY_PRESETS.medium;
    const workerOk = await this.ensureWorker();

    if (!workerOk || !this.worker) {
      this.engineName = 'Alpha-Beta Fallback';
      return {
        move: chooseFallbackMove(chess, difficulty),
        engine: this.engineName,
      };
    }

    const fen = chess.fen();

    const uciToken = await new Promise((resolve) => {
      this.cancel();
      this.pendingResolve = resolve;

      this.pendingTimeout = setTimeout(() => {
        if (this.pendingResolve === resolve) {
          this.pendingResolve = null;
          try {
            this.worker.postMessage('stop');
          } catch {
            // ignore
          }
          resolve(null);
        }
      }, preset.moveTimeMs + 1500);

      try {
        if (preset.useEloLimit) {
          this.worker.postMessage('setoption name UCI_LimitStrength value true');
          this.worker.postMessage(`setoption name UCI_Elo value ${preset.uciElo}`);
        } else {
          this.worker.postMessage('setoption name UCI_LimitStrength value false');
        }
        this.worker.postMessage(`setoption name Skill Level value ${preset.skillLevel}`);
        this.worker.postMessage(`position fen ${fen}`);
        this.worker.postMessage(`go depth ${preset.depth} movetime ${preset.moveTimeMs}`);
      } catch {
        clearTimeout(this.pendingTimeout);
        this.pendingResolve = null;
        resolve(null);
      }
    });

    const matched = matchUciToChessMove(chess, uciToken);
    if (matched) {
      return {
        move: matched,
        engine: 'Stockfish 19 WASM',
      };
    }

    // Fallback safety if Stockfish timed out or returned null
    return {
      move: chooseFallbackMove(chess, difficulty),
      engine: 'Alpha-Beta Fallback',
    };
  }

  dispose() {
    this.cancel();
    if (this.worker) {
      try {
        this.worker.postMessage('quit');
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
    this.ready = false;
  }
}
