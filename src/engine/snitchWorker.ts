import { Chess, type Square } from 'chess.js';
import type { SnitchVerdict } from '../ai/personas';
import { resolveAssetUrl } from '../utils/assetUrl';
import type { DifficultyLevel, PlayerColor, SnitchAnalysis } from '../types/game';

export interface EvalResult {
  scoreCpWhite: number;
  mateWhite: number | null;
  bestMove: string | null;
  depth: number;
  rawText: string;
}

export interface CandidateMove {
  uci: string;
  scoreText: string;
  scoreCpPov: number;
  matePov: number | null;
  pvIndex: number;
  pvMoves?: string[];
}

const PIECE_NAMES_CZ: Record<string, string> = {
  p: 'pěšce',
  n: 'jezdce',
  b: 'střelce',
  r: 'věž',
  q: 'dámu',
  k: 'krále',
};

const PIECE_VALUES: Record<string, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

function getSideToMove(fen: string): PlayerColor {
  const parts = fen.trim().split(/\s+/);
  return parts[1] === 'b' ? 'b' : 'w';
}

function toPlayerPovCp(evalRes: EvalResult, playerColor: PlayerColor): number {
  const sign = playerColor === 'w' ? 1 : -1;
  if (evalRes.mateWhite !== null) {
    const mateForPlayer = evalRes.mateWhite * sign;
    return mateForPlayer > 0 ? 10000 - Math.abs(mateForPlayer) * 10 : -10000 + Math.abs(mateForPlayer) * 10;
  }
  return evalRes.scoreCpWhite * sign;
}

function formatScoreText(evalRes: EvalResult, playerColor: PlayerColor): string {
  const sign = playerColor === 'w' ? 1 : -1;
  if (evalRes.mateWhite !== null) {
    const m = evalRes.mateWhite * sign;
    return m > 0 ? `#${m}` : `-#${Math.abs(m)}`;
  }
  const pawns = (evalRes.scoreCpWhite * sign) / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

export class StockfishSnitch {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private evalCache = new Map<string, EvalResult>();
  private currentLineHandler: ((line: string) => void) | null = null;

  constructor() {
    this.initWorker();
  }

  private initWorker(): void {
    this.readyPromise = new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const workerUrl = (path: string) => {
        const rel = resolveAssetUrl(path);
        return typeof window !== 'undefined' ? new URL(rel, window.location.href).href : rel;
      };

      const startWorker = (scriptPath: string, allowFallback: boolean) => {
        try {
          const w = new Worker(workerUrl(scriptPath));
          this.worker = w;

          let uciOk = false;
          const failTimer = window.setTimeout(() => {
            if (!uciOk && allowFallback) {
              w.terminate();
              startWorker('stockfish/stockfish.js', false);
            } else {
              finish();
            }
          }, 3500);

          w.onmessage = (ev: MessageEvent<string>) => {
            const line = String(ev.data ?? '').trim();
            if (!line) return;
            if (line === 'uciok') {
              uciOk = true;
              w.postMessage('setoption name Threads value 1');
              w.postMessage('setoption name Hash value 16');
              w.postMessage('isready');
              return;
            }
            if (line === 'readyok') {
              window.clearTimeout(failTimer);
              finish();
              return;
            }
            this.currentLineHandler?.(line);
          };

          w.onerror = () => {
            window.clearTimeout(failTimer);
            if (allowFallback) {
              w.terminate();
              startWorker('stockfish/stockfish.js', false);
            } else {
              this.worker = null;
              finish();
            }
          };

          w.postMessage('uci');
        } catch {
          if (allowFallback) {
            startWorker('stockfish/stockfish.js', false);
          } else {
            this.worker = null;
            finish();
          }
        }
      };

      startWorker('stockfish/stockfish.wasm.js', true);
    });
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  public async evaluate(fen: string, depth = 11, timeoutMs = 380): Promise<EvalResult> {
    const cached = this.evalCache.get(`${fen}|${depth}`);
    if (cached) return cached;

    if (this.readyPromise) {
      await this.readyPromise;
    }

    const res = await this.enqueue(async () => {
      const again = this.evalCache.get(`${fen}|${depth}`);
      if (again) return again;

      const w = this.worker;
      if (!w) {
        return {
          scoreCpWhite: 0,
          mateWhite: null,
          bestMove: null,
          depth: 0,
          rawText: '0.00',
        };
      }

      const stm = getSideToMove(fen);
      const stmSign = stm === 'w' ? 1 : -1;

      return await new Promise<EvalResult>((resolve) => {
        let bestCpWhite = 0;
        let bestMateWhite: number | null = null;
        let bestDepth = 0;
        let bestMove: string | null = null;
        let finished = false;

        const done = (bm: string | null) => {
          if (finished) return;
          finished = true;
          this.currentLineHandler = null;
          window.clearTimeout(hardTimer);
          const result: EvalResult = {
            scoreCpWhite: bestCpWhite,
            mateWhite: bestMateWhite,
            bestMove: bm ?? bestMove,
            depth: bestDepth,
            rawText:
              bestMateWhite !== null
                ? `M${bestMateWhite}`
                : `${(bestCpWhite / 100).toFixed(2)}`,
          };
          if (this.evalCache.size > 60) {
            const firstKey = this.evalCache.keys().next().value;
            if (firstKey) this.evalCache.delete(firstKey);
          }
          this.evalCache.set(`${fen}|${depth}`, result);
          resolve(result);
        };

        this.currentLineHandler = (line: string) => {
          if (line.startsWith('info ')) {
            const depthMatch = /\bdepth\s+(\d+)/.exec(line);
            const curDepth = depthMatch ? parseInt(depthMatch[1], 10) : 0;

            const mateMatch = /\bscore\s+mate\s+(-?\d+)/.exec(line);
            const cpMatch = /\bscore\s+cp\s+(-?\d+)/.exec(line);
            const pvMatch = /\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)/.exec(line);

            if (curDepth >= bestDepth) {
              if (mateMatch) {
                bestDepth = curDepth;
                bestMateWhite = parseInt(mateMatch[1], 10) * stmSign;
                bestCpWhite = bestMateWhite > 0 ? 10000 : -10000;
              } else if (cpMatch) {
                bestDepth = curDepth;
                bestMateWhite = null;
                bestCpWhite = parseInt(cpMatch[1], 10) * stmSign;
              }
              if (pvMatch) {
                bestMove = pvMatch[1];
              }
            }
            return;
          }

          if (line.startsWith('bestmove ')) {
            const m = /^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?)/.exec(line);
            done(m ? m[1] : bestMove);
          }
        };

        const hardTimer = window.setTimeout(() => {
          try {
            w.postMessage('stop');
          } catch {
            // ignore
          }
          window.setTimeout(() => done(bestMove), 35);
        }, timeoutMs);

        w.postMessage(`position fen ${fen}`);
        w.postMessage(`go depth ${depth} movetime ${Math.max(150, timeoutMs - 30)}`);
      });
    });

    return res;
  }

  public primePosition(fen: string): void {
    void this.evaluate(fen, 10, 260);
  }

  public async getMoveForDifficulty(
    fen: string,
    legalUciMoves: string[],
    difficulty: DifficultyLevel,
  ): Promise<string> {
    if (legalUciMoves.length === 0) {
      throw new Error('Žádné legální tahy pro engine.');
    }
    if (legalUciMoves.length === 1) {
      return legalUciMoves[0];
    }
    if (this.readyPromise) {
      await this.readyPromise;
    }

    const legalSet = new Set(legalUciMoves);
    const params =
      difficulty === 'easy'
        ? {
            skillLevel: 2,
            depth: 3,
            movetime: 120,
            hardTimeoutMs: 240,
            multiPv: Math.min(3, legalUciMoves.length),
          }
        : difficulty === 'hard'
          ? {
              skillLevel: 20,
              depth: 14,
              movetime: 900,
              hardTimeoutMs: 1050,
              multiPv: 1,
            }
          : {
              skillLevel: 9,
              depth: 7,
              movetime: 300,
              hardTimeoutMs: 430,
              multiPv: 1,
            };

    return await this.enqueue(async () => {
      const w = this.worker;
      if (!w) {
        return legalUciMoves[Math.floor(Math.random() * legalUciMoves.length)];
      }

      return await new Promise<string>((resolve) => {
        const pvMap = new Map<number, { depth: number; uci: string }>();
        let singleBestMove: string | null = null;
        let singleBestDepth = -1;
        let finished = false;

        const finish = (uciBestMove: string | null) => {
          if (finished) return;
          finished = true;
          this.currentLineHandler = null;
          window.clearTimeout(hardTimer);
          try {
            w.postMessage('setoption name MultiPV value 1');
            w.postMessage('setoption name Skill Level value 20');
          } catch {
            // ignore
          }

          if (params.multiPv > 1) {
            const seen = new Set<string>();
            const topMoves: string[] = [];
            const sortedSlots = [...pvMap.entries()].sort((a, b) => a[0] - b[0]);
            for (const [, entry] of sortedSlots) {
              if (!legalSet.has(entry.uci) || seen.has(entry.uci)) continue;
              seen.add(entry.uci);
              topMoves.push(entry.uci);
              if (topMoves.length >= 3) break;
            }
            if (topMoves.length > 0) {
              resolve(topMoves[Math.floor(Math.random() * topMoves.length)]);
              return;
            }
          }

          const candidate = uciBestMove ?? singleBestMove;
          if (candidate && legalSet.has(candidate)) {
            resolve(candidate);
            return;
          }
          resolve(legalUciMoves[Math.floor(Math.random() * legalUciMoves.length)]);
        };

        this.currentLineHandler = (line: string) => {
          if (line.startsWith('info ')) {
            const pvMatch = /\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)/.exec(line);
            if (!pvMatch) return;
            const uci = pvMatch[1];
            if (!legalSet.has(uci)) return;

            const depthMatch = /\bdepth\s+(\d+)/.exec(line);
            const curDepth = depthMatch ? parseInt(depthMatch[1], 10) : 0;

            if (params.multiPv > 1) {
              const multiMatch = /\bmultipv\s+(\d+)/.exec(line);
              const pvIndex = multiMatch ? parseInt(multiMatch[1], 10) : 1;
              const prev = pvMap.get(pvIndex);
              if (!prev || curDepth >= prev.depth) {
                pvMap.set(pvIndex, { depth: curDepth, uci });
              }
            } else if (curDepth >= singleBestDepth) {
              singleBestDepth = curDepth;
              singleBestMove = uci;
            }
            return;
          }

          if (line.startsWith('bestmove ')) {
            const m = /^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?)/.exec(line);
            finish(m ? m[1] : null);
          }
        };

        const hardTimer = window.setTimeout(() => {
          try {
            w.postMessage('stop');
          } catch {
            // ignore
          }
          window.setTimeout(() => finish(null), 35);
        }, params.hardTimeoutMs);

        w.postMessage(`setoption name Skill Level value ${params.skillLevel}`);
        w.postMessage(`setoption name MultiPV value ${params.multiPv}`);
        w.postMessage(`position fen ${fen}`);
        w.postMessage(`go depth ${params.depth} movetime ${params.movetime}`);
      });
    });
  }

  public async getFallbackMove(
    fen: string,
    legalUciMoves: string[],
    difficulty: DifficultyLevel = 'normal',
  ): Promise<string> {
    if (legalUciMoves.length === 0) {
      throw new Error('Žádné legální tahy pro fallback.');
    }
    return this.getMoveForDifficulty(fen, legalUciMoves, difficulty);
  }

  public async getCandidateMoves(
    fen: string,
    legalUciMoves: string[],
    count = 3,
    depth = 10,
    timeoutMs = 280,
  ): Promise<CandidateMove[]> {
    if (legalUciMoves.length === 0) return [];
    if (this.readyPromise) {
      await this.readyPromise;
    }

    const multiPv = Math.min(Math.max(1, count), legalUciMoves.length);
    const legalSet = new Set(legalUciMoves);

    return await this.enqueue(async () => {
      const w = this.worker;
      if (!w) return [];

      return await new Promise<CandidateMove[]>((resolve) => {
        const pvMap = new Map<
          number,
          {
            depth: number;
            uci: string;
            scoreCpPov: number;
            matePov: number | null;
            scoreText: string;
            pvMoves: string[];
          }
        >();
        let finished = false;

        const finish = () => {
          if (finished) return;
          finished = true;
          this.currentLineHandler = null;
          window.clearTimeout(hardTimer);
          try {
            w.postMessage('setoption name MultiPV value 1');
          } catch {
            // ignore
          }

          const seen = new Set<string>();
          const out: CandidateMove[] = [];
          const sortedSlots = [...pvMap.entries()].sort((a, b) => a[0] - b[0]);
          for (const [pvIndex, entry] of sortedSlots) {
            if (!legalSet.has(entry.uci) || seen.has(entry.uci)) continue;
            seen.add(entry.uci);
            out.push({
              uci: entry.uci,
              scoreText: entry.scoreText,
              scoreCpPov: entry.scoreCpPov,
              matePov: entry.matePov,
              pvIndex,
              pvMoves: entry.pvMoves,
            });
          }
          resolve(out.slice(0, count));
        };

        this.currentLineHandler = (line: string) => {
          if (line.startsWith('info ')) {
            const pvMatch = /\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?(?:\s+[a-h][1-8][a-h][1-8][qrbn]?)*)/.exec(
              line,
            );
            if (!pvMatch) return;
            const pvMoves = pvMatch[1].trim().split(/\s+/).slice(0, 4);
            const uci = pvMoves[0];
            if (!uci || !legalSet.has(uci)) return;

            const depthMatch = /\bdepth\s+(\d+)/.exec(line);
            const curDepth = depthMatch ? parseInt(depthMatch[1], 10) : 0;
            const multiMatch = /\bmultipv\s+(\d+)/.exec(line);
            const pvIndex = multiMatch ? parseInt(multiMatch[1], 10) : 1;

            const mateMatch = /\bscore\s+mate\s+(-?\d+)/.exec(line);
            const cpMatch = /\bscore\s+cp\s+(-?\d+)/.exec(line);

            let scoreCpPov = 0;
            let matePov: number | null = null;
            let scoreText = '0.00';
            if (mateMatch) {
              const m = parseInt(mateMatch[1], 10);
              matePov = m;
              scoreCpPov = m > 0 ? 10000 - Math.abs(m) * 10 : -10000 + Math.abs(m) * 10;
              scoreText = m > 0 ? `#${m}` : `-#${Math.abs(m)}`;
            } else if (cpMatch) {
              scoreCpPov = parseInt(cpMatch[1], 10);
              const pawns = scoreCpPov / 100;
              scoreText = `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
            }

            const prev = pvMap.get(pvIndex);
            if (!prev || curDepth >= prev.depth) {
              pvMap.set(pvIndex, { depth: curDepth, uci, scoreCpPov, matePov, scoreText, pvMoves });
            }
            return;
          }

          if (line.startsWith('bestmove ')) {
            finish();
          }
        };

        const hardTimer = window.setTimeout(() => {
          try {
            w.postMessage('stop');
          } catch {
            // ignore
          }
          window.setTimeout(finish, 30);
        }, timeoutMs);

        w.postMessage('setoption name Skill Level value 20');
        w.postMessage(`setoption name MultiPV value ${multiPv}`);
        w.postMessage(`position fen ${fen}`);
        w.postMessage(`go depth ${depth} movetime ${Math.max(120, timeoutMs - 40)}`);
      });
    });
  }

  public async analyzePlayerMove(params: {
    beforeFen: string;
    afterFen: string;
    playerColor: PlayerColor;
    playedUci: string;
    playedSan: string;
  }): Promise<SnitchAnalysis> {
    const { beforeFen, afterFen, playerColor, playedUci, playedSan } = params;

    const beforeEval = await this.evaluate(beforeFen, 11, 360);
    const afterEval = await this.evaluate(afterFen, 11, 360);

    const beforePlayerCp = toPlayerPovCp(beforeEval, playerColor);
    const afterPlayerCp = toPlayerPovCp(afterEval, playerColor);
    const cpLoss = Math.max(0, beforePlayerCp - afterPlayerCp);

    const beforeScoreText = formatScoreText(beforeEval, playerColor);
    const afterScoreText = formatScoreText(afterEval, playerColor);

    const afterChess = new Chess(afterFen);
    const beforeChess = new Chess(beforeFen);
    const legalCountBefore = beforeChess.moves().length;

    const sign = playerColor === 'w' ? 1 : -1;
    const beforeMatePlayer = beforeEval.mateWhite !== null ? beforeEval.mateWhite * sign : null;
    const afterMatePlayer = afterEval.mateWhite !== null ? afterEval.mateWhite * sign : null;

    if (afterChess.isCheckmate()) {
      return {
        verdict: 'BRILLIANT',
        report: `BRILLIANT – Hráč právě dal tahem ${playedSan} mat! Pozice skončila jeho výhrou.`,
        cpLoss: 0,
        bestMoveBefore: beforeEval.bestMove,
        beforeScoreText,
        afterScoreText,
      };
    }

    // Kontrola přehlédnutého matu
    if (beforeMatePlayer !== null && beforeMatePlayer > 0 && (afterMatePlayer === null || afterMatePlayer <= 0)) {
      return {
        verdict: 'MISSED_MATE',
        report: `MISSED_MATE – Hráč tahem ${playedSan} právě přehlédl vynucený mat (nejlepší byl ${beforeEval.bestMove ?? 'jiný tah'}). Vysměj se jeho slepotě.`,
        cpLoss: Math.max(cpLoss, 500),
        bestMoveBefore: beforeEval.bestMove,
        beforeScoreText,
        afterScoreText,
      };
    }

    // Kontrola, zda hráč nechal viset hodnotnou figuru bez dostatečné kompenzace
    const destSq = playedUci.slice(2, 4) as Square;
    const movedPiece = afterChess.get(destSq);
    const hangingHint =
      movedPiece &&
      movedPiece.color === playerColor &&
      PIECE_VALUES[movedPiece.type] >= 300 &&
      afterChess.isAttacked(destSq, playerColor === 'w' ? 'b' : 'w')
        ? ` Navíc postavil ${PIECE_NAMES_CZ[movedPiece.type]} na ${destSq} přímo pod útok.`
        : '';

    let verdict: SnitchVerdict = 'NORMAL';
    let report = `NORMAL – Hráč zahrál solidní, standardní tah ${playedSan}. Popíchni ho běžně v roli.`;

    if (cpLoss >= 250 || (afterMatePlayer !== null && afterMatePlayer < 0 && (beforeMatePlayer === null || beforeMatePlayer >= 0))) {
      verdict = 'BLUNDER';
      report = `BLUNDER – Hráč právě udělal totální hrubku tahem ${playedSan} (ztráta ${cpLoss} cp, stav ${beforeScoreText} -> ${afterScoreText}).${hangingHint} Sežer ho zaživa.`;
    } else if (cpLoss >= 100) {
      verdict = 'INACCURACY';
      report = `INACCURACY – Hráč udělal citelnou nepřesnost tahem ${playedSan} (ztráta ${cpLoss} cp, stav ${beforeScoreText} -> ${afterScoreText}).${hangingHint} Rýpni si do jeho děravého plánu.`;
    } else if (
      cpLoss <= 15 &&
      legalCountBefore >= 12 &&
      (beforeEval.bestMove === playedUci || afterChess.isCheck() || playedSan.includes('x'))
    ) {
      verdict = 'BRILLIANT';
      report = `BRILLIANT – Hráč našel velmi silný tah ${playedSan} (skóre ${afterScoreText}). Tvař se kysele, neochotně to uznej a svaluj to na náhodu či podvod.`;
    }

    return {
      verdict,
      report,
      cpLoss,
      bestMoveBefore: beforeEval.bestMove,
      beforeScoreText,
      afterScoreText,
    };
  }

  public dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
