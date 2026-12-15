import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineEval } from '../types';
import {
  StockfishEngine,
  evalWinPercent,
  formatEval,
  getSharedEngine,
  parseUciInfo,
  useEngineEval,
} from './engine';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const BLACK_TURN_FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

function makeEval(overrides: Partial<EngineEval> = {}): EngineEval {
  return {
    cp: 0,
    mate: null,
    depth: 14,
    bestMoveUci: 'e2e4',
    pvUci: ['e2e4'],
    ...overrides,
  };
}

class MockWorker {
  static instances: MockWorker[] = [];
  readonly url: string | URL;
  readonly sent: string[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;

  constructor(url: string | URL) {
    this.url = url;
    MockWorker.instances.push(this);
  }

  postMessage(msg: string): void {
    this.sent.push(msg);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: string): void {
    this.onmessage?.({ data } as MessageEvent);
  }

  emitError(message = 'Worker crashed'): void {
    this.onerror?.({ message } as ErrorEvent);
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  MockWorker.instances = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseUciInfo', () => {
  it('parses depth, centipawns, and pv for White to move', () => {
    const parsed = parseUciInfo(
      'info depth 14 seldepth 20 multipv 1 score cp 42 nodes 12345 nps 500000 pv e2e4 e7e5 g1f3',
      'w',
    );
    expect(parsed).toEqual({
      depth: 14,
      cp: 42,
      mate: null,
      bestMoveUci: 'e2e4',
      pvUci: ['e2e4', 'e7e5', 'g1f3'],
    });
  });

  it('negates cp and mate scores when Black is to move', () => {
    const cpRes = parseUciInfo('info depth 12 score cp 85 pv c7c5 g1f3', 'b');
    expect(cpRes).toEqual({
      depth: 12,
      cp: -85,
      mate: null,
      bestMoveUci: 'c7c5',
      pvUci: ['c7c5', 'g1f3'],
    });

    const mateForSideToMove = parseUciInfo('info depth 18 score mate 3 pv d8h4', 'b');
    expect(mateForSideToMove).toEqual({
      depth: 18,
      cp: null,
      mate: -3,
      bestMoveUci: 'd8h4',
      pvUci: ['d8h4'],
    });

    const mateAgainstSideToMove = parseUciInfo('info depth 18 score mate -2 pv e8d8', 'b');
    expect(mateAgainstSideToMove).toEqual({
      depth: 18,
      cp: null,
      mate: 2,
      bestMoveUci: 'e8d8',
      pvUci: ['e8d8'],
    });
  });

  it('normalizes zero cp without producing -0', () => {
    const parsed = parseUciInfo('info depth 10 score cp 0 pv e7e5', 'b');
    expect(parsed).not.toBeNull();
    expect(Object.is(parsed?.cp, -0)).toBe(false);
    expect(parsed?.cp).toBe(0);
  });

  it('handles lowerbound/upperbound scores and promotion moves in pv', () => {
    const parsed = parseUciInfo('info depth 16 score cp -150 lowerbound pv e7e8q d8e8', 'w');
    expect(parsed).toEqual({
      depth: 16,
      cp: -150,
      mate: null,
      bestMoveUci: 'e7e8q',
      pvUci: ['e7e8q', 'd8e8'],
    });
  });

  it('parses partial info lines containing only depth', () => {
    expect(parseUciInfo('info depth 9 seldepth 11', 'w')).toEqual({ depth: 9 });
  });

  it('returns null for non-info, info string, and non-eval lines', () => {
    expect(parseUciInfo('', 'w')).toBeNull();
    expect(parseUciInfo('uciok', 'w')).toBeNull();
    expect(parseUciInfo('readyok', 'w')).toBeNull();
    expect(parseUciInfo('bestmove e2e4 ponder e7e5', 'w')).toBeNull();
    expect(parseUciInfo('info string NNUE evaluation using nn-1234.nnue', 'w')).toBeNull();
    expect(parseUciInfo('info currmove e2e4 currmovenumber 1', 'w')).toBeNull();
    expect(parseUciInfo('info nodes 5000 nps 100000', 'w')).toBeNull();
  });
});

describe('formatEval', () => {
  it('formats null and missing scores as em-dash', () => {
    expect(formatEval(null)).toBe('—');
    expect(formatEval(makeEval({ cp: null, mate: null }))).toBe('—');
  });

  it('formats centipawn scores from White perspective', () => {
    expect(formatEval(makeEval({ cp: 140 }))).toBe('+1.4');
    expect(formatEval(makeEval({ cp: -30 }))).toBe('-0.3');
    expect(formatEval(makeEval({ cp: 0 }))).toBe('0.0');
    expect(formatEval(makeEval({ cp: 4 }))).toBe('0.0');
    expect(formatEval(makeEval({ cp: -4 }))).toBe('0.0');
    expect(formatEval(makeEval({ cp: 5 }))).toBe('+0.1');
  });

  it('formats forced mate scores', () => {
    expect(formatEval(makeEval({ cp: null, mate: 3 }))).toBe('M3');
    expect(formatEval(makeEval({ cp: null, mate: -2 }))).toBe('-M2');
  });
});

describe('evalWinPercent', () => {
  it('returns 50 for null or neutral eval', () => {
    expect(evalWinPercent(null)).toBe(50);
    expect(evalWinPercent(makeEval({ cp: 0 }))).toBe(50);
    expect(evalWinPercent(makeEval({ cp: null, mate: null }))).toBe(50);
  });

  it('returns 100/0 for mate', () => {
    expect(evalWinPercent(makeEval({ cp: null, mate: 1 }))).toBe(100);
    expect(evalWinPercent(makeEval({ cp: null, mate: 5 }))).toBe(100);
    expect(evalWinPercent(makeEval({ cp: null, mate: -1 }))).toBe(0);
    expect(evalWinPercent(makeEval({ cp: null, mate: -4 }))).toBe(0);
  });

  it('uses a smooth symmetric logistic curve clamped to 0..100 for cp', () => {
    const p100 = evalWinPercent(makeEval({ cp: 100 }));
    const p300 = evalWinPercent(makeEval({ cp: 300 }));
    const m200 = evalWinPercent(makeEval({ cp: -200 }));
    const p200 = evalWinPercent(makeEval({ cp: 200 }));

    expect(p100).toBeGreaterThan(50);
    expect(p300).toBeGreaterThan(p100);
    expect(p300).toBeLessThan(100);
    expect(p200 + m200).toBeCloseTo(100, 8);
    expect(evalWinPercent(makeEval({ cp: 100000 }))).toBe(100);
    expect(evalWinPercent(makeEval({ cp: -100000 }))).toBe(0);
  });
});

describe('StockfishEngine', () => {
  it('is safe to instantiate in SSR/Node when Worker is undefined and throws only on analyze', async () => {
    vi.stubGlobal('Worker', undefined);
    const engine = new StockfishEngine();
    expect(() => getSharedEngine()).not.toThrow();
    await expect(engine.analyze(START_FEN)).rejects.toThrow('Web Workers are unavailable');
    engine.dispose();
  });

  it('lazily creates one Worker, runs uci -> uciok -> isready -> readyok, and analyzes positions', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const engine = new StockfishEngine();

    expect(MockWorker.instances).toHaveLength(0);

    const promise = engine.analyze(START_FEN, { depth: 12 });
    expect(MockWorker.instances).toHaveLength(1);
    const worker = MockWorker.instances[0];
    expect(String(worker.url)).toBe('/stockfish/stockfish-19-lite-single.js');
    expect(worker.sent).toEqual(['uci']);

    worker.emitMessage('id name Stockfish 19\nuciok');
    expect(worker.sent).toEqual(['uci', 'isready']);

    worker.emitMessage('readyok');
    await flushMicrotasks();

    expect(worker.sent).toEqual(['uci', 'isready', `position fen ${START_FEN}`, 'go depth 12']);

    worker.emitMessage('info depth 10 score cp 18 pv e2e4 e7e5');
    worker.emitMessage('info depth 12 score cp 28 pv e2e4 c7c5 g1f3');
    worker.emitMessage('bestmove e2e4 ponder c7c5');

    const res = await promise;
    expect(res).toEqual({
      cp: 28,
      mate: null,
      depth: 12,
      bestMoveUci: 'e2e4',
      pvUci: ['e2e4', 'c7c5', 'g1f3'],
    });

    // Second analysis reuses the same worker without re-initializing UCI
    const second = engine.analyze(BLACK_TURN_FEN, { depth: 10 });
    await flushMicrotasks();
    expect(MockWorker.instances).toHaveLength(1);
    expect(worker.sent.slice(-2)).toEqual([`position fen ${BLACK_TURN_FEN}`, 'go depth 10']);

    worker.emitMessage('info depth 10 score cp -35 pv c7c5\nbestmove c7c5');
    const secondRes = await second;
    expect(secondRes).toEqual({
      cp: 35,
      mate: null,
      depth: 10,
      bestMoveUci: 'c7c5',
      pvUci: ['c7c5'],
    });

    engine.dispose();
  });

  it('handles bestmove (none) cleanly when no moves exist', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const engine = new StockfishEngine();

    const p = engine.analyze(START_FEN);
    const worker = MockWorker.instances[0];
    worker.emitMessage('uciok');
    worker.emitMessage('readyok');
    await flushMicrotasks();

    worker.emitMessage('info depth 0 score mate 0');
    worker.emitMessage('bestmove (none)');

    await expect(p).resolves.toEqual({
      cp: null,
      mate: 0,
      depth: 0,
      bestMoveUci: '',
      pvUci: [],
    });

    engine.dispose();
  });

  it('updates Skill Level option when specified and restores 20 when omitted later', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const engine = new StockfishEngine();

    const p1 = engine.analyze(START_FEN, { depth: 8, skillLevel: 5 });
    const worker = MockWorker.instances[0];
    worker.emitMessage('uciok');
    worker.emitMessage('readyok');
    await flushMicrotasks();

    expect(worker.sent).toEqual([
      'uci',
      'isready',
      'setoption name Skill Level value 5',
      `position fen ${START_FEN}`,
      'go depth 8',
    ]);
    worker.emitMessage('info depth 8 score cp 10 pv d2d4\nbestmove d2d4');
    await p1;

    const p2 = engine.analyze(START_FEN, { depth: 8 });
    await flushMicrotasks();
    expect(worker.sent.slice(-3)).toEqual([
      'setoption name Skill Level value 20',
      `position fen ${START_FEN}`,
      'go depth 8',
    ]);
    worker.emitMessage('info depth 8 score cp 20 pv e2e4\nbestmove e2e4');
    await p2;

    engine.dispose();
  });

  it('queues concurrent analyze calls sequentially', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const engine = new StockfishEngine();

    const p1 = engine.analyze(START_FEN, { depth: 10 });
    const p2 = engine.analyze(BLACK_TURN_FEN, { depth: 11 });

    const worker = MockWorker.instances[0];
    worker.emitMessage('uciok');
    worker.emitMessage('readyok');
    await flushMicrotasks();

    // Only the first job should have been dispatched so far
    expect(worker.sent).toEqual(['uci', 'isready', `position fen ${START_FEN}`, 'go depth 10']);

    worker.emitMessage('info depth 10 score cp 22 pv e2e4\nbestmove e2e4');
    await flushMicrotasks();

    expect(worker.sent).toEqual([
      'uci',
      'isready',
      `position fen ${START_FEN}`,
      'go depth 10',
      `position fen ${BLACK_TURN_FEN}`,
      'go depth 11',
    ]);

    worker.emitMessage('info depth 11 score cp -15 pv e7e5\nbestmove e7e5');
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.bestMoveUci).toBe('e2e4');
    expect(r2.cp).toBe(15);

    engine.dispose();
  });

  it('supports AbortSignal for pre-aborted, queued, and active jobs', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const engine = new StockfishEngine();

    const pre = new AbortController();
    pre.abort();
    await expect(engine.analyze(START_FEN, { signal: pre.signal })).rejects.toThrow();
    expect(MockWorker.instances).toHaveLength(0);

    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = engine.analyze(START_FEN, { depth: 12, signal: c1.signal });
    const p2 = engine.analyze(BLACK_TURN_FEN, { depth: 12, signal: c2.signal });
    const p3 = engine.analyze(START_FEN, { depth: 6 });

    const worker = MockWorker.instances[0];
    worker.emitMessage('uciok');
    worker.emitMessage('readyok');
    await flushMicrotasks();

    // Abort queued job 2 before it starts
    c2.abort();
    await expect(p2).rejects.toThrow();

    // Abort active job 1 -> sends stop, rejects p1, waits for bestmove before starting job 3
    c1.abort();
    await expect(p1).rejects.toThrow();
    expect(worker.sent).toContain('stop');
    expect(worker.sent.filter((s) => s.startsWith('go '))).toHaveLength(1);

    worker.emitMessage('bestmove e2e4');
    await flushMicrotasks();

    expect(worker.sent.slice(-2)).toEqual([`position fen ${START_FEN}`, 'go depth 6']);
    worker.emitMessage('info depth 6 score cp 12 pv g1f3\nbestmove g1f3');
    const r3 = await p3;
    expect(r3.bestMoveUci).toBe('g1f3');

    engine.dispose();
  });

  it('terminates the worker and rejects pending work on dispose(), and recovers on worker error', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const engine = new StockfishEngine();

    const p1 = engine.analyze(START_FEN);
    const p2 = engine.analyze(BLACK_TURN_FEN);
    const w1 = MockWorker.instances[0];

    engine.dispose();
    expect(w1.terminated).toBe(true);
    await expect(p1).rejects.toThrow('Engine disposed');
    await expect(p2).rejects.toThrow('Engine disposed');

    // Recover after worker error with a fresh worker on subsequent call
    const p3 = engine.analyze(START_FEN, { depth: 5 });
    const w2 = MockWorker.instances[1];
    w2.emitError('WASM load failed');
    await expect(p3).rejects.toThrow('WASM load failed');
    expect(w2.terminated).toBe(true);

    const p4 = engine.analyze(START_FEN, { depth: 5 });
    const w3 = MockWorker.instances[2];
    w3.emitMessage('uciok');
    w3.emitMessage('readyok');
    await flushMicrotasks();
    w3.emitMessage('info depth 5 score cp 14 pv d2d4\nbestmove d2d4');
    await expect(p4).resolves.toMatchObject({ bestMoveUci: 'd2d4', cp: 14 });

    engine.dispose();
  });

  it('collects MultiPV lines when multiPv > 1 and resets back to 1', async () => {
    vi.stubGlobal('Worker', MockWorker);
    const engine = new StockfishEngine();
    const p1 = engine.analyze(START_FEN, { depth: 8, multiPv: 2 });
    const w = MockWorker.instances[0];
    w.emitMessage('uciok');
    w.emitMessage('readyok');
    await flushMicrotasks();

    expect(w.sent).toContain('setoption name MultiPV value 2');
    w.emitMessage('info depth 8 multipv 1 score cp 35 pv e2e4 e7e5');
    w.emitMessage('info depth 8 multipv 2 score cp 12 pv d2d4 d7d5');
    w.emitMessage('bestmove e2e4 ponder e7e5');

    const res = await p1;
    expect(res.bestMoveUci).toBe('e2e4');
    expect(res.topLines).toHaveLength(2);
    expect(res.topLines?.[0]).toMatchObject({ bestMoveUci: 'e2e4', cp: 35 });
    expect(res.topLines?.[1]).toMatchObject({ bestMoveUci: 'd2d4', cp: 12 });

    const p2 = engine.analyze(START_FEN, { depth: 6 });
    await flushMicrotasks();
    expect(w.sent).toContain('setoption name MultiPV value 1');
    w.emitMessage('info depth 6 score cp 20 pv c2c4\nbestmove c2c4');
    const res2 = await p2;
    expect(res2.topLines).toBeUndefined();

    engine.dispose();
  });
});

describe('useEngineEval (SSR render)', () => {
  function Probe(props: {
    fen: string | null;
    enabled: boolean;
    onResult: (r: ReturnType<typeof useEngineEval>) => void;
  }) {
    props.onResult(useEngineEval(props.fen, props.enabled, 12));
    return null;
  }

  it('returns idle state when disabled or fen is null, and analyzing state when enabled', () => {
    const seen: ReturnType<typeof useEngineEval>[] = [];
    const render = (fen: string | null, enabled: boolean) =>
      renderToString(createElement(Probe, { fen, enabled, onResult: (r) => seen.push(r) }));

    render(null, true);
    expect(seen.at(-1)).toEqual({ eval: null, analyzing: false, error: null });

    render(START_FEN, false);
    expect(seen.at(-1)).toEqual({ eval: null, analyzing: false, error: null });

    render(START_FEN, true);
    expect(seen.at(-1)).toEqual({ eval: null, analyzing: true, error: null });
  });
});
