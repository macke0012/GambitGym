import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import type { ExplorerSettings, LichessAuth, OpeningIndex, PositionStats } from '../types';
import { START_FEN, playMoves, toEpd } from './chess-utils';
import { loadOpenings } from './openings';

type ExplorerModule = typeof import('./explorer');
type AuthModule = typeof import('./lichess-auth');

let index: OpeningIndex;
beforeAll(async () => {
  index = await loadOpenings();
});

const AUTH_KEY = 'opening-trainer.lichess-auth.v1';
const SETTINGS_KEY = 'opening-trainer.explorer.v1';

const MASTERS: ExplorerSettings = {
  source: 'masters',
  ratings: [1600, 1800, 2000],
  speeds: ['blitz', 'rapid', 'classical'],
  minShare: 0.05,
  minGames: 20,
  maxPlies: 30,
};
const LICHESS: ExplorerSettings = { ...MASTERS, source: 'lichess', ratings: [2000, 1800], speeds: ['rapid', 'blitz'] };

// Ruy Lopez after 4...Nf6 (book has no name for it; after 5.O-O it is "Ruy Lopez: Morphy Defense").
const RUY_FEN = playMoves(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6']).fen();
// Real /masters response for RUY_FEN (trimmed): castling comes as king-takes-rook "e1h1".
const RUY_MASTERS = {
  white: 28616,
  draws: 54578,
  black: 17781,
  moves: [
    { uci: 'd2d3', san: 'd3', averageRating: 2412, white: 2240, draws: 2845, black: 1618, game: null, opening: { eco: 'C77', name: 'Ruy Lopez: Morphy Defense, Anderssen Variation' } },
    { uci: 'e1h1', san: 'O-O', averageRating: 2417, white: 24576, draws: 49449, black: 14697, game: null, opening: null },
    { uci: 'h1f1', san: 'Rf1', averageRating: 2417, white: 0, draws: 0, black: 1, game: null, opening: null },
  ],
  topGames: [],
  opening: null,
};

// The same position by two move orders (different halfmove clocks): "Indian Defense: Knights Variation".
const INDIAN_A = playMoves(['Nf3', 'Nf6', 'd4']).fen();
const INDIAN_B = playMoves(['d4', 'Nf6', 'Nf3']).fen();

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const EMPTY = { white: 0, draws: 0, black: 0, moves: [], topGames: [], opening: null };

interface Env {
  ex: ExplorerModule;
  auth: AuthModule;
  fetch: ReturnType<typeof vi.fn>;
}

async function setup(opts: { auth?: LichessAuth; settings?: ExplorerSettings } = {}): Promise<Env> {
  const local = fakeStorage({
    ...(opts.auth ? { [AUTH_KEY]: JSON.stringify(opts.auth) } : {}),
    ...(opts.settings ? { [SETTINGS_KEY]: JSON.stringify(opts.settings) } : {}),
  });
  const fetch = vi.fn();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('fetch', fetch);
  vi.resetModules();
  const ex = await import('./explorer');
  const auth = await import('./lichess-auth');
  return { ex, auth, fetch };
}

const TOKEN: LichessAuth = { token: 'lio_good', username: 'me', method: 'oauth', connectedAt: 1 };

const urlOf = (call: unknown[]) => new URL(call[0] as string);
const headersOf = (call: unknown[]) => (call[1] as RequestInit | undefined)?.headers as Record<string, string>;
const tick = () => new Promise((r) => setTimeout(r, 0));

/** fetch whose responses the test releases one by one. */
function controlledFetch(fetch: ReturnType<typeof vi.fn>) {
  const pending: { url: string; signal?: AbortSignal; resolve: (r: Response) => void }[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  fetch.mockImplementation(
    (url: string, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const done = () => inFlight--;
        pending.push({
          url,
          signal: init?.signal ?? undefined,
          resolve: (r) => {
            done();
            resolve(r);
          },
        });
        init?.signal?.addEventListener('abort', () => {
          done();
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }),
  );
  return { pending, maxInFlight: () => maxInFlight };
}

beforeEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('mapping', () => {
  it('maps a masters response: totals, shares, sorting, castling uci, opening names', async () => {
    const { ex, fetch } = await setup();
    fetch.mockResolvedValue(json(200, RUY_MASTERS));
    const stats = await ex.getPositionStats(RUY_FEN, MASTERS, { index });

    const url = urlOf(fetch.mock.calls[0]);
    expect(url.origin + url.pathname).toBe('https://explorer.lichess.ovh/masters');
    expect(url.searchParams.get('fen')).toBe(`${toEpd(RUY_FEN)} 0 1`);
    expect(url.searchParams.get('moves')).toBe('20');
    expect(url.searchParams.get('topGames')).toBe('0');
    expect(headersOf(fetch.mock.calls[0])).toEqual({}); // not connected: anonymous

    const total = 28616 + 54578 + 17781;
    expect(stats).toMatchObject({ source: 'masters', total, white: 28616, draws: 54578, black: 17781 });
    expect(stats.notice).toBeUndefined();
    expect(stats.opening).toBeUndefined(); // neither the API nor the book names this position
    expect(stats.moves.map((m) => m.san)).toEqual(['O-O', 'd3', 'Rf1']);
    const [castle, d3, rf1] = stats.moves;
    expect(castle).toEqual({
      uci: 'e1g1',
      san: 'O-O',
      games: 24576 + 49449 + 14697,
      white: 24576,
      draws: 49449,
      black: 14697,
      share: (24576 + 49449 + 14697) / total,
      averageRating: 2417,
      opening: { eco: 'C78', name: 'Ruy Lopez: Morphy Defense' }, // from the book (API had none)
    });
    expect(d3.opening).toEqual({ eco: 'C77', name: 'Ruy Lopez: Morphy Defense, Anderssen Variation' }); // from the API
    expect(d3.uci).toBe('d2d3');
    expect(rf1).toMatchObject({ uci: 'h1f1', games: 1 });
    expect(rf1.opening).toBeUndefined();
  });

  it('names the position from the book and falls back to the sum of moves for the total', async () => {
    const { ex, fetch } = await setup();
    fetch.mockResolvedValue(
      json(200, {
        white: 0,
        draws: 0,
        black: 0,
        moves: [
          { uci: 'c7c5', san: 'c5', white: 3, draws: 1, black: 0, opening: null },
          { uci: 'e7e6', san: 'e6', white: 1, draws: 1, black: 4, opening: null },
          { uci: 'zz', san: 'Qxh9', white: 5, draws: 5, black: 5 }, // garbage: dropped
        ],
        opening: null,
      }),
    );
    const stats = await ex.getPositionStats(INDIAN_A, MASTERS, { index });
    expect(stats.opening?.name).toBe('Indian Defense: Knights Variation');
    expect(stats.total).toBe(10);
    expect(stats.moves.map((m) => [m.san, m.games, m.share])).toEqual([
      ['e6', 6, 0.6],
      ['c5', 4, 0.4],
    ]);
  });

  it('treats a position without explorer games as a valid result', async () => {
    const { ex, fetch } = await setup();
    fetch.mockResolvedValue(json(200, EMPTY));
    const stats = await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    expect(stats).toEqual({ source: 'masters', total: 0, white: 0, draws: 0, black: 0, moves: [] });
  });

  it('builds book stats from the named lines', async () => {
    const { ex } = await setup();
    const stats = ex.bookStats(START_FEN, index, 'why');
    const conts = index.continuations(toEpd(START_FEN));
    const sum = conts.reduce((s, c) => s + c.weight, 0);
    expect(stats).toMatchObject({ source: 'book', notice: 'why', total: sum, white: 0, draws: 0, black: 0 });
    expect(stats.moves).toHaveLength(conts.length);
    expect(stats.moves[0]).toMatchObject({ uci: 'e2e4', san: 'e4', games: conts[0].weight, white: 0, draws: 0, black: 0 });
    expect(stats.moves[0].share).toBeCloseTo(conts[0].weight / sum);
    expect(stats.moves[0].opening?.name).toBe("King's Pawn Game");
  });
});

describe('sources and fallbacks', () => {
  it('queries the players database with the token and filters when connected', async () => {
    const { ex, fetch } = await setup({ auth: TOKEN });
    fetch.mockResolvedValue(json(200, RUY_MASTERS));
    const stats = await ex.getPositionStats(RUY_FEN, LICHESS, { index });
    expect(stats.source).toBe('lichess');
    expect(stats.notice).toBeUndefined();
    const url = urlOf(fetch.mock.calls[0]);
    expect(url.origin + url.pathname).toBe('https://explorer.lichess.ovh/lichess');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      variant: 'standard',
      speeds: 'blitz,rapid',
      ratings: '1800,2000',
      moves: '20',
      topGames: '0',
      recentGames: '0',
    });
    expect(headersOf(fetch.mock.calls[0])).toEqual({ Authorization: 'Bearer lio_good' });
  });

  it('uses masters when the players database is chosen but Lichess is not connected', async () => {
    const { ex, fetch } = await setup();
    fetch.mockResolvedValue(json(200, RUY_MASTERS));
    const stats = await ex.getPositionStats(RUY_FEN, LICHESS, { index });
    expect(stats.source).toBe('masters');
    expect(stats.notice).toBe('Connect Lichess to use the players database — showing masters games');
    expect(urlOf(fetch.mock.calls[0]).pathname).toBe('/masters');
  });

  it('sends the token to masters too when connected', async () => {
    const { ex, fetch } = await setup({ auth: TOKEN });
    fetch.mockResolvedValue(json(200, RUY_MASTERS));
    await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    expect(headersOf(fetch.mock.calls[0])).toEqual({ Authorization: 'Bearer lio_good' });
  });

  it('forgets a rejected token and falls back to anonymous masters', async () => {
    const { ex, auth, fetch } = await setup({ auth: TOKEN });
    fetch.mockImplementation(async (url: string) => (url.includes('/lichess?') ? json(401, {}) : json(200, RUY_MASTERS)));
    const listener = vi.fn();
    auth.subscribeAuth(listener);

    const stats = await ex.getPositionStats(RUY_FEN, LICHESS, { index });
    expect(stats.source).toBe('masters');
    expect(stats.notice).toBe(ex.NOTICES.reconnect);
    expect(stats.notice).toMatch(/reconnect/);
    expect(auth.getAuth()).toBeNull();
    expect(listener).toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(headersOf(fetch.mock.calls[1])).toEqual({}); // masters retried without the token

    // Later requests keep asking to reconnect (served from the cache).
    const again = await ex.getPositionStats(RUY_FEN, LICHESS, { index });
    expect(again.notice).toBe(ex.NOTICES.reconnect);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('retries masters anonymously when it rejects the token', async () => {
    const { ex, auth, fetch } = await setup({ auth: TOKEN });
    fetch.mockImplementation(async (_url: string, init?: RequestInit) =>
      (init?.headers as Record<string, string>)?.Authorization ? json(401, {}) : json(200, RUY_MASTERS),
    );
    const stats = await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    expect(stats.source).toBe('masters');
    expect(stats.notice).toBe(ex.NOTICES.reconnectMasters);
    expect(auth.getAuth()).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('falls back to the book when masters needs an account', async () => {
    const { ex, fetch } = await setup();
    fetch.mockResolvedValue(json(401, { error: 'Unauthorized' }));
    const stats = await ex.getPositionStats(START_FEN, MASTERS, { index });
    expect(stats.source).toBe('book');
    expect(stats.notice).toBe('Lichess requires an account for explorer stats — connect Lichess');
    expect(stats.moves[0].san).toBe('e4');
  });

  it.each([
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['HTTP 500', () => Promise.resolve(new Response('oops', { status: 500 }))],
    ['HTTP 503', () => Promise.resolve(new Response('', { status: 503 }))],
    ['bad JSON', () => Promise.resolve(new Response('<html>', { status: 200 }))],
    ['an unexpected shape', () => Promise.resolve(json(200, { hello: 'world' }))],
  ])('falls back to the book on %s, without caching it', async (_name, respond) => {
    const { ex, fetch } = await setup();
    fetch.mockImplementation(respond);
    const stats = await ex.getPositionStats(START_FEN, MASTERS, { index });
    expect(stats.source).toBe('book');
    expect(stats.notice).toBe('Explorer unavailable — using book data');
    expect(stats.total).toBeGreaterThan(0);
    await ex.getPositionStats(START_FEN, MASTERS, { index });
    expect(fetch).toHaveBeenCalledTimes(2); // book fallbacks are not cached
  });

  it('falls back to the book when the players database fails', async () => {
    const { ex, fetch } = await setup({ auth: TOKEN });
    fetch.mockResolvedValue(new Response('', { status: 502 }));
    const stats = await ex.getPositionStats(START_FEN, LICHESS, { index });
    expect(stats).toMatchObject({ source: 'book', notice: ex.NOTICES.unavailable });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('cools down for a minute after HTTP 429', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { ex, fetch } = await setup();
    fetch.mockResolvedValueOnce(new Response('', { status: 429 }));
    const stats = await ex.getPositionStats(START_FEN, MASTERS, { index });
    expect(stats).toMatchObject({ source: 'book', notice: 'Explorer is rate-limiting — using book data for a minute' });
    expect(ex.explorerCooldownRemaining()).toBe(60_000);

    vi.advanceTimersByTime(59_000);
    const during = await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    expect(during.notice).toBe(ex.NOTICES.rateLimited);
    expect(fetch).toHaveBeenCalledTimes(1); // no request during the cooldown

    vi.advanceTimersByTime(1_000);
    fetch.mockResolvedValueOnce(json(200, RUY_MASTERS));
    const after = await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    expect(after.source).toBe('masters');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('still serves cached results during the cooldown', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { ex, fetch } = await setup();
    fetch.mockResolvedValueOnce(json(200, RUY_MASTERS)).mockResolvedValueOnce(new Response('', { status: 429 }));
    await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    await ex.getPositionStats(START_FEN, MASTERS, { index }); // 429
    expect((await ex.getPositionStats(RUY_FEN, MASTERS, { index })).source).toBe('masters');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('settles queued requests with the book when a 429 arrives', async () => {
    const { ex, fetch } = await setup();
    const ctl = controlledFetch(fetch);
    const a = ex.getPositionStats(START_FEN, MASTERS, { index });
    const b = ex.getPositionStats(RUY_FEN, MASTERS, { index });
    await tick();
    expect(fetch).toHaveBeenCalledTimes(1);
    ctl.pending[0].resolve(new Response('', { status: 429 }));
    expect((await a).notice).toBe(ex.NOTICES.rateLimited);
    expect((await b).notice).toBe(ex.NOTICES.rateLimited);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('returns empty book stats for an invalid FEN without asking Lichess', async () => {
    const { ex, fetch } = await setup();
    const stats = await ex.getPositionStats('not a fen', MASTERS, { index });
    expect(stats).toMatchObject({ source: 'book', total: 0, moves: [] });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('cache', () => {
  it('serves a repeated position from memory', async () => {
    const { ex, fetch } = await setup();
    fetch.mockImplementation(async () => json(200, RUY_MASTERS));
    const first = await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    const second = await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    expect(second).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('shares entries between transpositions (key = EPD)', async () => {
    const { ex, fetch } = await setup();
    fetch.mockImplementation(async () => json(200, EMPTY));
    expect(INDIAN_A).not.toBe(INDIAN_B);
    expect(ex.statsCacheKey('masters', MASTERS, INDIAN_A)).toBe(ex.statsCacheKey('masters', MASTERS, INDIAN_B));
    await ex.getPositionStats(INDIAN_A, MASTERS, { index });
    await ex.getPositionStats(INDIAN_B, MASTERS, { index });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keys players-database entries by ratings and speeds', async () => {
    const { ex, fetch } = await setup({ auth: TOKEN });
    fetch.mockImplementation(async () => json(200, EMPTY));
    await ex.getPositionStats(RUY_FEN, LICHESS, { index });
    await ex.getPositionStats(RUY_FEN, { ...LICHESS, ratings: [1800, 2000], minShare: 0.2 }, { index }); // same filters
    expect(fetch).toHaveBeenCalledTimes(1);
    await ex.getPositionStats(RUY_FEN, { ...LICHESS, ratings: [2200] }, { index });
    await ex.getPositionStats(RUY_FEN, { ...LICHESS, speeds: ['bullet'] }, { index });
    await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('peekPositionStats reads the memory cache synchronously', async () => {
    const { ex, fetch } = await setup();
    fetch.mockImplementation(async () => json(200, RUY_MASTERS));
    expect(ex.peekPositionStats(RUY_FEN, MASTERS)).toBeNull();
    const stats = await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    expect(ex.peekPositionStats(RUY_FEN, MASTERS)).toBe(stats);
    expect(ex.peekPositionStats(RUY_FEN, LICHESS)).toEqual({ ...stats, notice: ex.NOTICES.connect });
  });
});

describe('request queue', () => {
  it('runs one request at a time, in order', async () => {
    const { ex, fetch } = await setup();
    const ctl = controlledFetch(fetch);
    const fens = [START_FEN, RUY_FEN, INDIAN_A];
    const results = fens.map((fen) => ex.getPositionStats(fen, MASTERS, { index }));
    await tick();
    expect(fetch).toHaveBeenCalledTimes(1);
    for (let i = 0; i < fens.length; i++) {
      expect(new URL(ctl.pending[i].url).searchParams.get('fen')).toBe(`${toEpd(fens[i])} 0 1`);
      ctl.pending[i].resolve(json(200, EMPTY));
      await tick();
    }
    await Promise.all(results);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(ctl.maxInFlight()).toBe(1);
  });

  it('deduplicates identical concurrent requests', async () => {
    const { ex, fetch } = await setup();
    const ctl = controlledFetch(fetch);
    const a = ex.getPositionStats(INDIAN_A, MASTERS, { index });
    const b = ex.getPositionStats(INDIAN_B, MASTERS, { index }); // transposition: same request
    await tick();
    ctl.pending[0].resolve(json(200, EMPTY));
    const [sa, sb] = await Promise.all([a, b]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sa).toEqual(sb);
  });
});

describe('abort', () => {
  const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

  it('rejects at once for an already aborted signal', async () => {
    const { ex, fetch } = await setup();
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(ex.getPositionStats(START_FEN, MASTERS, { index, signal: ctrl.signal })).rejects.toSatisfy(isAbort);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('removes an aborted waiter from the queue', async () => {
    const { ex, fetch } = await setup();
    const ctl = controlledFetch(fetch);
    const a = ex.getPositionStats(START_FEN, MASTERS, { index });
    const ctrl = new AbortController();
    const b = ex.getPositionStats(RUY_FEN, MASTERS, { index, signal: ctrl.signal });
    const c = ex.getPositionStats(INDIAN_A, MASTERS, { index });
    await tick();
    ctrl.abort();
    await expect(b).rejects.toSatisfy(isAbort);
    ctl.pending[0].resolve(json(200, EMPTY));
    await a;
    await tick();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(new URL(ctl.pending[1].url).searchParams.get('fen')).toBe(`${toEpd(INDIAN_A)} 0 1`); // b was skipped
    ctl.pending[1].resolve(json(200, EMPTY));
    expect((await c).source).toBe('masters');
  });

  it('cancels the in-flight fetch when its only caller aborts, and moves on', async () => {
    const { ex, fetch } = await setup();
    const ctl = controlledFetch(fetch);
    const ctrl = new AbortController();
    const a = ex.getPositionStats(START_FEN, MASTERS, { index, signal: ctrl.signal });
    const b = ex.getPositionStats(RUY_FEN, MASTERS, { index });
    await tick();
    ctrl.abort();
    await expect(a).rejects.toSatisfy(isAbort);
    expect(ctl.pending[0].signal?.aborted).toBe(true);
    await tick();
    expect(fetch).toHaveBeenCalledTimes(2);
    ctl.pending[1].resolve(json(200, RUY_MASTERS));
    expect((await b).source).toBe('masters');
  });

  it('keeps a shared request alive while another caller still waits', async () => {
    const { ex, fetch } = await setup();
    const ctl = controlledFetch(fetch);
    const ctrl = new AbortController();
    const a = ex.getPositionStats(RUY_FEN, MASTERS, { index, signal: ctrl.signal });
    const b = ex.getPositionStats(RUY_FEN, MASTERS, { index });
    await tick();
    ctrl.abort();
    await expect(a).rejects.toSatisfy(isAbort);
    expect(ctl.pending[0].signal?.aborted).toBe(false);
    ctl.pending[0].resolve(json(200, RUY_MASTERS));
    expect((await b).moves[0].uci).toBe('e1g1');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('usePositionStats (server render)', () => {
  function Probe(props: { fen: string | null; onResult: (r: { stats: PositionStats | null; loading: boolean }) => void }) {
    props.onResult(ex.usePositionStats(props.fen, index));
    return null;
  }
  let ex: ExplorerModule;

  it('is idle without a fen, loading for an unknown position, immediate for a cached one', async () => {
    const env = await setup();
    ex = env.ex;
    env.fetch.mockImplementation(async () => json(200, RUY_MASTERS));
    const seen: { stats: PositionStats | null; loading: boolean }[] = [];
    const render = (fen: string | null) => renderToString(createElement(Probe, { fen, onResult: (r) => seen.push(r) }));

    render(null);
    expect(seen.at(-1)).toEqual({ stats: null, loading: false });
    render(RUY_FEN);
    expect(seen.at(-1)).toEqual({ stats: null, loading: true });
    const stats = await ex.getPositionStats(RUY_FEN, MASTERS, { index });
    render(RUY_FEN);
    expect(seen.at(-1)).toEqual({ stats, loading: false });
  });
});
