// Lichess opening explorer client: real game statistics per position, with a fallback chain
// lichess -> masters -> book, a one-at-a-time request queue, a global rate-limit cooldown and a two-level cache
// (memory LRU + IndexedDB).
import { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { SPEEDS } from '../types';
import type { ExplorerSettings, ExplorerSource, MoveStat, OpeningIndex, PositionStats } from '../types';
import { toEpd } from './chess-utils';
import { idbGet, idbSet } from './idb-cache';
import { getAuth, lichessAuthHeaders, markTokenRejected, useLichessAuth, wasTokenRejected } from './lichess-auth';
import { DEFAULT_EXPLORER_SETTINGS, getExplorerSettings, useExplorerSettings } from './settings';

export interface StatsOptions {
  /** Book used for the offline fallback and for naming moves. */
  index: OpeningIndex;
  signal?: AbortSignal;
}

export const EXPLORER_HOST = 'https://explorer.lichess.ovh';
/** How many moves to ask the explorer for. */
export const EXPLORER_MOVES = 20;
/** After an HTTP 429, no explorer request is made for this long (Lichess asks for a full minute). */
export const RATE_LIMIT_COOLDOWN_MS = 60_000;
export const REQUEST_TIMEOUT_MS = 20_000;
const MEMORY_CACHE_SIZE = 1000;
const TTL_MS: Record<ExplorerSource, number> = {
  masters: 30 * 24 * 3600_000,
  lichess: 7 * 24 * 3600_000,
};

/** The `notice` texts (short: they show in the UI). */
export const NOTICES = {
  connect: 'Connect Lichess to use the players database — showing masters games',
  reconnect: 'Lichess rejected your token — reconnect Lichess. Showing masters games',
  reconnectMasters: 'Lichess rejected your token — reconnect Lichess',
  mastersAuth: 'Lichess requires an account for explorer stats — connect Lichess',
  rateLimited: 'Explorer is rate-limiting — using book data for a minute',
  unavailable: 'Explorer unavailable — using book data',
} as const;

// --- helpers ----------------------------------------------------------------------------------------------------

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function throwIfAborted(signal: AbortSignal | undefined) {
  if (signal?.aborted) throw abortError();
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

function apiOpening(v: unknown): { eco: string; name: string } | undefined {
  return isObj(v) && typeof v.eco === 'string' && typeof v.name === 'string' ? { eco: v.eco, name: v.name } : undefined;
}

function bookOpening(index: OpeningIndex, epd: string): { eco: string; name: string } | undefined {
  const o = index.byEpd.get(epd)?.[0];
  return o ? { eco: o.eco, name: o.name } : undefined;
}

function newGame(fen: string): Chess | null {
  try {
    return new Chess(fen);
  } catch {
    return null;
  }
}

/**
 * Play a move given as SAN (or, failing that, as UCI) in `game` and take it back. Returns standard UCI (castling as
 * e1g1, not the explorer's king-takes-rook e1h1), chess.js SAN and the resulting EPD; null if illegal.
 */
function replay(game: Chess, san: string, uci?: string): { uci: string; san: string; resultEpd: string } | null {
  const attempt = (m: string | { from: string; to: string; promotion?: string }) => {
    try {
      const mv = game.move(m);
      const resultEpd = toEpd(game.fen());
      game.undo();
      return { uci: mv.from + mv.to + (mv.promotion ?? ''), san: mv.san, resultEpd };
    } catch {
      return null;
    }
  };
  const bySan = attempt(san);
  if (bySan) return bySan;
  if (uci && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
    return attempt({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  }
  return null;
}

// Canonical filter lists (sorted, deduplicated, never empty) so equal filters share cache entries and requests.
function sortedRatings(settings: ExplorerSettings): number[] {
  const r = [...new Set(settings.ratings)].sort((a, b) => a - b);
  return r.length > 0 ? r : [...DEFAULT_EXPLORER_SETTINGS.ratings];
}

function sortedSpeeds(settings: ExplorerSettings): string[] {
  const s = SPEEDS.filter((sp) => settings.speeds.includes(sp));
  return s.length > 0 ? s : [...DEFAULT_EXPLORER_SETTINGS.speeds];
}

/** Cache key: source (+ rating/speed filters for lichess) + EPD, so transpositions share an entry. */
export function statsCacheKey(source: ExplorerSource, settings: ExplorerSettings, fen: string): string {
  const epd = toEpd(fen);
  return source === 'lichess'
    ? `lichess|${sortedRatings(settings).join(',')}|${sortedSpeeds(settings).join(',')}|${epd}`
    : `masters|${epd}`;
}

/** Explorer URL for a position. The FEN is normalised (move counters reset) so transpositions share requests. */
export function explorerUrl(source: ExplorerSource, settings: ExplorerSettings, fen: string): string {
  const f = encodeURIComponent(`${toEpd(fen)} 0 1`);
  if (source === 'masters') return `${EXPLORER_HOST}/masters?fen=${f}&moves=${EXPLORER_MOVES}&topGames=0`;
  return (
    `${EXPLORER_HOST}/lichess?variant=standard&fen=${f}` +
    `&speeds=${sortedSpeeds(settings).join(',')}&ratings=${sortedRatings(settings).join(',')}` +
    `&moves=${EXPLORER_MOVES}&topGames=0&recentGames=0`
  );
}

// --- mapping ----------------------------------------------------------------------------------------------------

/** Map an explorer JSON response to PositionStats (no notice). Null when the response doesn't look right. */
export function mapExplorerResponse(
  data: unknown,
  fen: string,
  source: ExplorerSource,
  index: OpeningIndex,
): PositionStats | null {
  if (!isObj(data) || !Array.isArray(data.moves)) return null;
  const game = newGame(fen);
  if (!game) return null;

  const moves: MoveStat[] = [];
  for (const m of data.moves) {
    if (!isObj(m) || typeof m.san !== 'string') continue;
    const played = replay(game, m.san, typeof m.uci === 'string' ? m.uci : undefined);
    if (!played) continue;
    const white = count(m.white);
    const draws = count(m.draws);
    const black = count(m.black);
    const stat: MoveStat = { uci: played.uci, san: played.san, games: white + draws + black, white, draws, black, share: 0 };
    if (typeof m.averageRating === 'number' && Number.isFinite(m.averageRating)) stat.averageRating = m.averageRating;
    const opening = apiOpening(m.opening) ?? bookOpening(index, played.resultEpd);
    if (opening) stat.opening = opening;
    moves.push(stat);
  }
  moves.sort((a, b) => b.games - a.games);

  const white = count(data.white);
  const draws = count(data.draws);
  const black = count(data.black);
  const total = white + draws + black || moves.reduce((s, m) => s + m.games, 0);
  for (const m of moves) m.share = total > 0 ? m.games / total : 0;

  const stats: PositionStats = { source, total, white, draws, black, moves };
  const opening = apiOpening(data.opening) ?? bookOpening(index, toEpd(fen));
  if (opening) stats.opening = opening;
  return stats;
}

/** Offline statistics from the named-line book: games = line weight, no results. */
export function bookStats(fen: string, index: OpeningIndex, notice?: string): PositionStats {
  const epd = toEpd(fen);
  const game = newGame(fen);
  const moves: MoveStat[] = [];
  if (game) {
    for (const c of index.continuations(epd)) {
      const played = replay(game, c.san);
      if (!played) continue;
      const stat: MoveStat = { uci: played.uci, san: played.san, games: c.weight, white: 0, draws: 0, black: 0, share: 0 };
      const opening = bookOpening(index, c.resultEpd);
      if (opening) stat.opening = opening;
      moves.push(stat);
    }
  }
  moves.sort((a, b) => b.games - a.games);
  const total = moves.reduce((s, m) => s + m.games, 0);
  for (const m of moves) m.share = total > 0 ? m.games / total : 0;
  const stats: PositionStats = { source: 'book', total, white: 0, draws: 0, black: 0, moves };
  if (notice) stats.notice = notice;
  const opening = bookOpening(index, epd);
  if (opening) stats.opening = opening;
  return stats;
}

// --- cache ------------------------------------------------------------------------------------------------------

const memory = new Map<string, { stats: PositionStats; expires: number }>();

function memGet(key: string): PositionStats | undefined {
  const hit = memory.get(key);
  if (!hit) return undefined;
  memory.delete(key);
  if (hit.expires <= Date.now()) return undefined;
  memory.set(key, hit); // most recently used last
  return hit.stats;
}

function memSet(key: string, stats: PositionStats, ttl: number) {
  memory.delete(key);
  memory.set(key, { stats, expires: Date.now() + ttl });
  while (memory.size > MEMORY_CACHE_SIZE) memory.delete(memory.keys().next().value!);
}

/** Forget all in-memory explorer results (IndexedDB is left alone; see idbClear). */
export function clearExplorerMemoryCache(): void {
  memory.clear();
}

// --- request queue ----------------------------------------------------------------------------------------------

type Outcome =
  | { kind: 'ok'; data: unknown }
  | { kind: 'unauthorized' }
  | { kind: 'rate-limited' }
  | { kind: 'failed' };

const RATE_LIMITED: Outcome = { kind: 'rate-limited' };
const FAILED: Outcome = { kind: 'failed' };

interface Waiter {
  resolve: (o: Outcome) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

interface Job {
  key: string;
  url: string;
  token: string | null;
  waiters: Set<Waiter>;
  controller: AbortController | null;
}

const queue: Job[] = [];
const jobs = new Map<string, Job>(); // queued or in flight, by url + token
let active: Job | null = null;
let cooldownUntil = 0;

/** Milliseconds left of the rate-limit cooldown (0 = requests allowed). */
export function explorerCooldownRemaining(): number {
  return Math.max(0, cooldownUntil - Date.now());
}

function settle(job: Job, outcome: Outcome) {
  if (jobs.get(job.key) === job) jobs.delete(job.key);
  for (const w of job.waiters) {
    if (w.onAbort) w.signal?.removeEventListener('abort', w.onAbort);
    w.resolve(outcome);
  }
  job.waiters.clear();
}

function dropJob(job: Job) {
  if (jobs.get(job.key) === job) jobs.delete(job.key);
  if (job === active) job.controller?.abort();
  else {
    const i = queue.indexOf(job);
    if (i >= 0) queue.splice(i, 1);
  }
}

async function run(job: Job): Promise<Outcome | null> {
  const controller = new AbortController();
  job.controller = controller;
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(job.url, { headers: lichessAuthHeaders(job.url, job.token), signal: controller.signal });
    if (res.status === 429) {
      cooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
      return RATE_LIMITED;
    }
    if (res.status === 401) return { kind: 'unauthorized' };
    if (!res.ok) return FAILED;
    return { kind: 'ok', data: await res.json() };
  } catch {
    return job.waiters.size === 0 ? null : FAILED; // null: cancelled because nobody waits any more
  } finally {
    clearTimeout(timer);
    job.controller = null;
  }
}

function pump() {
  while (!active && queue.length > 0) {
    const job = queue.shift()!;
    if (explorerCooldownRemaining() > 0) {
      settle(job, RATE_LIMITED);
      continue;
    }
    active = job;
    void run(job).then((outcome) => {
      active = null;
      if (outcome) settle(job, outcome);
      else if (jobs.get(job.key) === job) jobs.delete(job.key);
      pump();
    });
  }
}

/** Queue a GET to the explorer: one request in flight at a time, identical requests share one fetch. */
function request(url: string, token: string | null, signal: AbortSignal | undefined): Promise<Outcome> {
  if (signal?.aborted) return Promise.reject(abortError());
  if (explorerCooldownRemaining() > 0) return Promise.resolve(RATE_LIMITED);
  const key = `${url}\n${token ?? ''}`;
  let job = jobs.get(key);
  if (!job) {
    job = { key, url, token, waiters: new Set(), controller: null };
    jobs.set(key, job);
    queue.push(job);
  }
  const j = job;
  const promise = new Promise<Outcome>((resolve, reject) => {
    const w: Waiter = { resolve };
    if (signal) {
      w.signal = signal;
      w.onAbort = () => {
        j.waiters.delete(w);
        if (j.waiters.size === 0) dropJob(j);
        reject(abortError());
      };
      signal.addEventListener('abort', w.onAbort, { once: true });
    }
    j.waiters.add(w);
  });
  pump();
  return promise;
}

// --- getPositionStats -------------------------------------------------------------------------------------------

type SourceResult = { stats: PositionStats } | { stats?: undefined; kind: 'unauthorized' | 'rate-limited' | 'failed' };

/** One explorer source: memory cache, IndexedDB, then the network (results are cached). */
async function fromExplorer(
  source: ExplorerSource,
  fen: string,
  settings: ExplorerSettings,
  token: string | null,
  index: OpeningIndex,
  signal: AbortSignal | undefined,
): Promise<SourceResult> {
  const key = statsCacheKey(source, settings, fen);
  const mem = memGet(key);
  if (mem) return { stats: mem };

  const stored = await idbGet<PositionStats>(key);
  throwIfAborted(signal);
  if (stored && isObj(stored) && Array.isArray(stored.moves)) {
    memSet(key, stored, TTL_MS[source]);
    return { stats: stored };
  }

  const outcome = await request(explorerUrl(source, settings, fen), token, signal);
  throwIfAborted(signal);
  if (outcome.kind !== 'ok') return { kind: outcome.kind };
  const stats = mapExplorerResponse(outcome.data, fen, source, index);
  if (!stats) return { kind: 'failed' };
  memSet(key, stats, TTL_MS[source]);
  void idbSet(key, stats, TTL_MS[source]);
  return { stats };
}

const withNotice = (stats: PositionStats, notice: string | undefined): PositionStats =>
  notice ? { ...stats, notice } : stats;

async function resolveStats(
  fen: string,
  settings: ExplorerSettings,
  index: OpeningIndex,
  signal: AbortSignal | undefined,
): Promise<PositionStats> {
  let notice: string | undefined;
  let tokenRejected = false;

  if (settings.source === 'lichess') {
    const auth = getAuth();
    if (!auth) {
      notice = wasTokenRejected() ? NOTICES.reconnect : NOTICES.connect;
    } else {
      const r = await fromExplorer('lichess', fen, settings, auth.token, index, signal);
      if (r.stats) return r.stats;
      if (r.kind === 'rate-limited') return bookStats(fen, index, NOTICES.rateLimited);
      if (r.kind === 'failed') return bookStats(fen, index, NOTICES.unavailable);
      markTokenRejected(auth.token);
      tokenRejected = true;
      notice = NOTICES.reconnect;
    }
  }

  // Masters (works anonymously today; send the token anyway in case Lichess starts requiring it).
  const token = tokenRejected ? null : (getAuth()?.token ?? null);
  let r = await fromExplorer('masters', fen, settings, token, index, signal);
  if (!r.stats && r.kind === 'unauthorized' && token) {
    markTokenRejected(token);
    notice ??= NOTICES.reconnectMasters;
    r = await fromExplorer('masters', fen, settings, null, index, signal);
  }
  if (r.stats) return withNotice(r.stats, notice);
  if (r.kind === 'unauthorized') return bookStats(fen, index, NOTICES.mastersAuth);
  if (r.kind === 'rate-limited') return bookStats(fen, index, NOTICES.rateLimited);
  return bookStats(fen, index, NOTICES.unavailable);
}

/**
 * Statistics for a position (full FEN). Never rejects for network/auth/rate-limit problems: it falls back
 * lichess -> masters -> book and explains why in `notice`. Rejects only on abort.
 * Results are cached (memory + IndexedDB) and requests to Lichess are queued one at a time.
 */
export async function getPositionStats(
  fen: string,
  settings: ExplorerSettings,
  opts: StatsOptions,
): Promise<PositionStats> {
  const { index, signal } = opts;
  throwIfAborted(signal);
  if (!newGame(fen)) return bookStats(fen, index); // not a legal position: nothing to ask the explorer
  try {
    return await resolveStats(fen, settings, index, signal);
  } catch (e) {
    if (signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) throw abortError();
    return bookStats(fen, index, NOTICES.unavailable); // unexpected: never break the caller
  }
}

/**
 * Synchronous memory-cache lookup with the same source choice as getPositionStats (no network, no IndexedDB).
 * Null when not cached in memory.
 */
export function peekPositionStats(fen: string, settings: ExplorerSettings): PositionStats | null {
  if (settings.source === 'lichess' && getAuth()) return memGet(statsCacheKey('lichess', settings, fen)) ?? null;
  const hit = memGet(statsCacheKey('masters', settings, fen));
  if (!hit) return null;
  if (settings.source === 'lichess') return withNotice(hit, wasTokenRejected() ? NOTICES.reconnect : NOTICES.connect);
  return hit;
}

// --- hook -------------------------------------------------------------------------------------------------------

/** The part of the settings that changes which statistics are fetched. */
function requestSettingsKey(settings: ExplorerSettings): string {
  return settings.source === 'lichess'
    ? `lichess|${sortedRatings(settings).join(',')}|${sortedSpeeds(settings).join(',')}`
    : 'masters';
}

/** React hook: stats for `fen` with the current explorer settings; refetches when fen or settings change. `fen` null = idle. */
export function usePositionStats(
  fen: string | null,
  index: OpeningIndex,
): { stats: PositionStats | null; loading: boolean } {
  const [settings] = useExplorerSettings();
  const auth = useLichessAuth();
  const reqKey = fen === null ? null : `${requestSettingsKey(settings)}\n${auth?.token ?? ''}\n${fen}`;
  const [result, setResult] = useState<{ reqKey: string; index: OpeningIndex; stats: PositionStats } | null>(null);
  const [retry, setRetry] = useState(0);

  // Cached in memory already? Show it at once (no loading flash when revisiting a position).
  const peeked = useMemo(
    () => (fen === null || reqKey === null ? null : peekPositionStats(fen, settings)),
    [fen, reqKey, settings],
  );

  useEffect(() => {
    if (fen === null || reqKey === null) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The store's current settings are the ones this render saw; only their request-relevant part is in reqKey.
    getPositionStats(fen, getExplorerSettings(), { index, signal: ctrl.signal }).then(
      (stats) => {
        if (ctrl.signal.aborted) return;
        setResult({ reqKey, index, stats });
        // Book data because of the rate limit: try again once the cooldown is over.
        const wait = explorerCooldownRemaining();
        if (stats.source === 'book' && wait > 0) timer = setTimeout(() => setRetry((n) => n + 1), wait + 250);
      },
      () => {}, // aborted: a newer request owns the state
    );
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [fen, reqKey, index, retry]);

  if (fen === null) return { stats: null, loading: false };
  if (result && result.reqKey === reqKey && result.index === index) return { stats: result.stats, loading: false };
  return { stats: peeked, loading: peeked === null };
}
