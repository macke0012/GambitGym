import { useEffect, useState } from 'react';
import type { EngineEval, EngineEvalLine } from '../types';

export interface AnalyzeOptions {
  depth?: number;
  skillLevel?: number;
  multiPv?: number;
  signal?: AbortSignal;
}

const DEFAULT_DEPTH = 14;
const DEFAULT_SKILL_LEVEL = 20;
const WIN_PERCENT_SCALE = 0.00368208;

function normalizePerspective(value: number, sideToMove: 'w' | 'b'): number {
  const normalized = sideToMove === 'b' ? -value : value;
  return normalized === 0 ? 0 : normalized;
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Analysis aborted', 'AbortError');
  }
  const err = new Error('Analysis aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Parse a single UCI `info` line into a partial `EngineEval`, normalizing `cp` and `mate`
 * scores to White's perspective (negated when `sideToMove === 'b'`).
 * Returns `null` for non-`info` lines, `info string` lines, or lines without eval/depth/pv fields.
 */
export function parseUciInfo(line: string, sideToMove: 'w' | 'b'): Partial<EngineEval> | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('info ') || trimmed === 'info string' || trimmed.startsWith('info string ')) {
    return null;
  }

  const out: Partial<EngineEval> = {};
  let hasField = false;

  const depthMatch = /\bdepth\s+(\d+)\b/.exec(trimmed);
  if (depthMatch) {
    out.depth = Number.parseInt(depthMatch[1], 10);
    hasField = true;
  }

  const scoreMatch = /\bscore\s+(cp|mate)\s+(-?\d+)\b/.exec(trimmed);
  if (scoreMatch) {
    const kind = scoreMatch[1];
    const rawVal = Number.parseInt(scoreMatch[2], 10);
    const val = normalizePerspective(rawVal, sideToMove);
    if (kind === 'cp') {
      out.cp = val;
      out.mate = null;
    } else {
      out.mate = val;
      out.cp = null;
    }
    hasField = true;
  }

  const pvMatch = /\bpv\s+(.+)$/.exec(trimmed);
  if (pvMatch) {
    const moves = pvMatch[1].trim().split(/\s+/).filter(Boolean);
    if (moves.length > 0) {
      out.pvUci = moves;
      out.bestMoveUci = moves[0];
      hasField = true;
    }
  }

  return hasField ? out : null;
}

/**
 * Format an `EngineEval` (White's perspective) for display:
 * e.g. `"+1.4"`, `"-0.3"`, `"0.0"`, `"M3"`, `"-M2"`, `"—"`.
 */
export function formatEval(ev: EngineEval | null): string {
  if (!ev) return '—';
  if (ev.mate !== null) {
    return ev.mate >= 0 ? `M${ev.mate}` : `-M${Math.abs(ev.mate)}`;
  }
  if (ev.cp !== null) {
    const pawns = ev.cp / 100;
    const absStr = Math.abs(pawns).toFixed(1);
    if (absStr === '0.0') return '0.0';
    return pawns > 0 ? `+${absStr}` : `-${absStr}`;
  }
  return '—';
}

/**
 * Convert an `EngineEval` into White's evaluation bar share in `[0, 100]`.
 * Uses a smooth logistic curve on centipawns and 100/0 on forced mates.
 */
export function evalWinPercent(ev: EngineEval | null): number {
  if (!ev) return 50;
  if (ev.mate !== null) {
    if (ev.mate > 0) return 100;
    if (ev.mate < 0) return 0;
    return 50;
  }
  if (ev.cp !== null) {
    const win = 50 + 50 * (2 / (1 + Math.exp(-WIN_PERCENT_SCALE * ev.cp)) - 1);
    return Math.max(0, Math.min(100, win));
  }
  return 50;
}

interface QueuedJob {
  fen: string;
  sideToMove: 'w' | 'b';
  depth: number;
  skillLevel: number;
  multiPv: number;
  signal?: AbortSignal;
  aborted: boolean;
  latest: Partial<EngineEval>;
  pvLines: Map<number, Partial<EngineEvalLine>>;
  resolve: (ev: EngineEval) => void;
  reject: (err: unknown) => void;
  cleanupSignal?: () => void;
}

type InitStage = 'idle' | 'uci' | 'isready' | 'ready';

/**
 * Queued UCI client wrapping a single lazy Stockfish Web Worker.
 * Safe to instantiate in SSR/Node; throws `"Web Workers are unavailable"` when `analyze` is called without `Worker`.
 */
export class StockfishEngine {
  private worker: Worker | null = null;
  private initStage: InitStage = 'idle';
  private initPromise: Promise<void> | null = null;
  private resolveInit: (() => void) | null = null;
  private rejectInit: ((err: unknown) => void) | null = null;
  private currentSkillLevel = DEFAULT_SKILL_LEVEL;
  private currentMultiPv = 1;
  private queue: QueuedJob[] = [];
  private activeJob: QueuedJob | null = null;

  private ensureReady(): Promise<void> {
    if (typeof Worker === 'undefined') {
      return Promise.reject(new Error('Web Workers are unavailable'));
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = new Promise<void>((resolve, reject) => {
      this.resolveInit = resolve;
      this.rejectInit = reject;

      let worker: Worker;
      try {
        const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';
        worker = new Worker(`${base}stockfish/stockfish-19-lite-single.js`);
      } catch (err) {
        this.initPromise = null;
        this.initStage = 'idle';
        this.resolveInit = null;
        this.rejectInit = null;
        reject(err);
        return;
      }

      this.worker = worker;
      this.initStage = 'uci';

      worker.onmessage = (event: MessageEvent) => {
        const raw = typeof event?.data === 'string' ? event.data : String(event?.data ?? '');
        const lines = raw.split(/\r?\n/);
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (line) this.handleLine(line);
        }
      };

      worker.onerror = (event: ErrorEvent) => {
        const msg =
          event && typeof event.message === 'string' && event.message
            ? event.message
            : 'Stockfish worker error';
        this.failWorker(new Error(msg));
      };

      worker.postMessage('uci');
    });

    return this.initPromise;
  }

  private handleLine(line: string): void {
    if (this.initStage === 'uci') {
      if (line === 'uciok') {
        this.initStage = 'isready';
        this.worker?.postMessage('isready');
      }
      return;
    }

    if (this.initStage === 'isready') {
      if (line === 'readyok') {
        this.initStage = 'ready';
        const resolve = this.resolveInit;
        this.resolveInit = null;
        this.rejectInit = null;
        resolve?.();
      }
      return;
    }

    const job = this.activeJob;
    if (!job) return;

    if (line.startsWith('info ')) {
      const pvMatch = /\bmultipv\s+(\d+)\b/.exec(line);
      const pvIndex = pvMatch ? Number.parseInt(pvMatch[1], 10) : 1;
      if (pvIndex > job.multiPv) return;

      const parsed = parseUciInfo(line, job.sideToMove);
      if (!parsed) return;

      const target =
        pvIndex === 1
          ? job.latest
          : (job.pvLines.get(pvIndex) ?? (() => {
              const entry: Partial<EngineEvalLine> = {};
              job.pvLines.set(pvIndex, entry);
              return entry;
            })());

      if (parsed.depth !== undefined) {
        target.depth = parsed.depth;
      }
      if ('cp' in parsed || 'mate' in parsed) {
        target.cp = parsed.cp ?? null;
        target.mate = parsed.mate ?? null;
      }
      if (parsed.pvUci !== undefined) {
        target.pvUci = parsed.pvUci;
        if (parsed.bestMoveUci !== undefined) {
          target.bestMoveUci = parsed.bestMoveUci;
        }
      }
      if (pvIndex === 1) {
        job.pvLines.set(1, job.latest);
      }
      return;
    }

    if (line.startsWith('bestmove')) {
      const match = /^bestmove\s+(\S+)/.exec(line);
      const token = match?.[1];
      const bestMoveUci =
        token && token !== '(none)' ? token : (job.latest.bestMoveUci ?? '');

      job.cleanupSignal?.();
      this.activeJob = null;

      if (!job.aborted) {
        const result: EngineEval = {
          cp: job.latest.cp ?? null,
          mate: job.latest.mate ?? null,
          depth: job.latest.depth ?? 0,
          bestMoveUci,
          pvUci: job.latest.pvUci ?? [],
        };
        if (job.multiPv > 1) {
          const topLines: EngineEvalLine[] = [];
          const sortedIndices = [...job.pvLines.keys()].sort((a, b) => a - b);
          for (const idx of sortedIndices) {
            const lineData = job.pvLines.get(idx);
            const uci = idx === 1 ? bestMoveUci : (lineData?.bestMoveUci ?? '');
            if (!uci) continue;
            topLines.push({
              cp: lineData?.cp ?? null,
              mate: lineData?.mate ?? null,
              depth: lineData?.depth ?? result.depth,
              bestMoveUci: uci,
              pvUci: lineData?.pvUci ?? [uci],
            });
          }
          if (topLines.length > 0) result.topLines = topLines;
        }
        job.resolve(result);
      }

      void this.drainQueue();
    }
  }

  private failWorker(err: Error): void {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }

    const rejectInit = this.rejectInit;
    this.initPromise = null;
    this.initStage = 'idle';
    this.resolveInit = null;
    this.rejectInit = null;
    this.currentSkillLevel = DEFAULT_SKILL_LEVEL;
    this.currentMultiPv = 1;

    const active = this.activeJob;
    this.activeJob = null;
    const queued = this.queue.splice(0);

    rejectInit?.(err);

    if (active) {
      active.cleanupSignal?.();
      if (!active.aborted) {
        active.reject(err);
      }
    }

    for (const job of queued) {
      job.cleanupSignal?.();
      if (!job.aborted) {
        job.reject(err);
      }
    }
  }

  private async drainQueue(): Promise<void> {
    if (this.activeJob !== null || this.queue.length === 0) return;

    const job = this.queue.shift();
    if (!job) return;
    if (job.aborted) {
      void this.drainQueue();
      return;
    }

    this.activeJob = job;

    try {
      await this.ensureReady();
    } catch (err) {
      if (this.activeJob === job) {
        job.cleanupSignal?.();
        this.activeJob = null;
        if (!job.aborted) {
          job.reject(err);
        }
        void this.drainQueue();
      }
      return;
    }

    // If disposed or aborted while waiting for worker init, stop here.
    if (this.activeJob !== job || !this.worker) {
      return;
    }
    if (job.aborted) {
      job.cleanupSignal?.();
      this.activeJob = null;
      void this.drainQueue();
      return;
    }

    if (job.skillLevel !== this.currentSkillLevel) {
      this.worker.postMessage(`setoption name Skill Level value ${job.skillLevel}`);
      this.currentSkillLevel = job.skillLevel;
    }
    if (job.multiPv !== this.currentMultiPv) {
      this.worker.postMessage(`setoption name MultiPV value ${job.multiPv}`);
      this.currentMultiPv = job.multiPv;
    }

    this.worker.postMessage(`position fen ${job.fen}`);
    this.worker.postMessage(`go depth ${job.depth}`);
  }

  /**
   * Queue a FEN analysis on the underlying Stockfish worker.
   * Rejects with `"Web Workers are unavailable"` when `Worker` is not defined.
   */
  async analyze(fen: string, opts?: AnalyzeOptions): Promise<EngineEval> {
    if (typeof Worker === 'undefined') {
      throw new Error('Web Workers are unavailable');
    }
    if (opts?.signal?.aborted) {
      throw createAbortError();
    }

    const parts = fen.trim().split(/\s+/);
    const sideToMove: 'w' | 'b' = parts[1] === 'b' ? 'b' : 'w';
    const depth = Math.max(1, Math.round(opts?.depth ?? DEFAULT_DEPTH));
    const skillLevel =
      opts?.skillLevel !== undefined
        ? Math.max(0, Math.min(20, Math.round(opts.skillLevel)))
        : DEFAULT_SKILL_LEVEL;
    const multiPv = Math.max(1, Math.min(5, Math.round(opts?.multiPv ?? 1)));

    return new Promise<EngineEval>((resolve, reject) => {
      const job: QueuedJob = {
        fen,
        sideToMove,
        depth,
        skillLevel,
        multiPv,
        signal: opts?.signal,
        aborted: false,
        latest: {},
        pvLines: new Map(),
        resolve,
        reject,
      };

      if (opts?.signal) {
        const signal = opts.signal;
        const onAbort = () => {
          if (job.aborted) return;
          job.aborted = true;
          job.cleanupSignal?.();

          if (this.activeJob === job) {
            job.reject(createAbortError());
            if (this.initStage === 'ready' && this.worker) {
              this.worker.postMessage('stop');
            }
          } else {
            const idx = this.queue.indexOf(job);
            if (idx !== -1) this.queue.splice(idx, 1);
            job.reject(createAbortError());
          }
        };

        signal.addEventListener('abort', onAbort, { once: true });
        job.cleanupSignal = () => signal.removeEventListener('abort', onAbort);
      }

      this.queue.push(job);
      void this.drainQueue();
    });
  }

  /** Terminate the underlying worker and reject any pending or queued analyses. */
  dispose(): void {
    this.failWorker(new Error('Engine disposed'));
  }
}

let sharedEngine: StockfishEngine | null = null;

/** Return the lazily-created shared `StockfishEngine` singleton. */
export function getSharedEngine(): StockfishEngine {
  if (!sharedEngine) {
    sharedEngine = new StockfishEngine();
  }
  return sharedEngine;
}

/**
 * React hook that evaluates `fen` with the shared Stockfish engine when `enabled` is true.
 * Cancels stale analyses when `fen`, `depth`, or `enabled` changes or on unmount.
 */
export function useEngineEval(
  fen: string | null,
  enabled: boolean,
  depth?: number,
): { eval: EngineEval | null; analyzing: boolean; error: string | null } {
  const effectiveDepth = depth ?? DEFAULT_DEPTH;
  const reqKey = enabled && fen ? `${fen}\n${effectiveDepth}` : null;

  const [result, setResult] = useState<{
    reqKey: string;
    eval: EngineEval | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!enabled || !fen || reqKey === null) return;

    const ctrl = new AbortController();
    getSharedEngine()
      .analyze(fen, { depth: effectiveDepth, signal: ctrl.signal })
      .then(
        (ev) => {
          if (ctrl.signal.aborted) return;
          setResult({ reqKey, eval: ev, error: null });
        },
        (err) => {
          if (ctrl.signal.aborted) return;
          setResult({
            reqKey,
            eval: null,
            error: err instanceof Error ? err.message : String(err),
          });
        },
      );

    return () => {
      ctrl.abort();
    };
  }, [enabled, fen, effectiveDepth, reqKey]);

  if (!enabled || !fen || reqKey === null) {
    return { eval: null, analyzing: false, error: null };
  }
  if (result && result.reqKey === reqKey) {
    return { eval: result.eval, analyzing: false, error: result.error };
  }
  return { eval: null, analyzing: true, error: null };
}
