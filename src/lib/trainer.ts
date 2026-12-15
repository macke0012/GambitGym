// Pure drill logic: no React, no DOM. Owned by the drill agent.
//
// A drill is an immutable `DrillState`; every transition returns a new state (or the very same
// object when the call is a no-op, so callers can detect that with `===`).
//
//   let s = createDrill(index, config, rng);   // snapshots the explorer settings into s.rules
//   s = playOpponentMove(s, stats);            // whenever s.phase === 'opponent'
//   s = attemptMove(s, { from: 'g1', to: 'f3' }, stats);
//   s.lastResult                               // { kind: 'correct' | 'wrong', san, stat?, ... }
//   expectedMoves(s, stats)                    // accepted moves for the trainee (hint arrows)
//
// Explore drills past opening.moves are driven by real game statistics. While `needsStats(s)` is
// true, fetch the PositionStats of `s.fen`, call `finishIfEnd(s, stats)` as soon as they arrive (the
// drill may end right there), and pass the same stats to the calls above. Omitting `stats` means
// "use the named-line book" (Phase 1 behaviour). Inside opening.moves, and in 'line' mode, stats
// are never needed and are ignored.
//
// Moves are compared by resulting position (EPD), so "+"/"#" suffixes in the data never matter.
import { Chess, SQUARES } from 'chess.js';
import type { Move, Square } from 'chess.js';
import type { Color, DrillConfig, ExplorerSettings, MoveStat, OpeningIndex, PositionStats } from '../types';
import { START_FEN, toEpd } from './chess-utils';
import { getExplorerSettings } from './settings';

/** Random source returning a float in [0, 1), like Math.random. Inject a seeded one in tests. */
export type Rng = () => number;

/** Where a position's statistics came from. */
export type StatsSource = PositionStats['source'];

/** The explore rules of one drill, snapshotted from the explorer settings when it is created or restarted. */
export interface DrillRules {
  /** Stats moves below this share (0..1) are neither played by the opponent nor accepted from the trainee. */
  minShare: number;
  /** Past the line, a position (not from the book) with fewer games than this ends the drill unless the book continues. */
  minGames: number;
  /** Explore drills end after this many plies in total. */
  maxPlies: number;
}

export interface MoveInput {
  from: string;
  to: string;
  /**
   * Promotion piece ('q', 'r', 'b', 'n'). When omitted on a promoting move, the book's choice is
   * used if the book has a promotion on that from/to (e.g. an underpromotion), otherwise a queen.
   */
  promotion?: string;
}

export interface PlayedMove {
  /** SAN as produced by chess.js (with "+"/"#" where applicable). */
  san: string;
  from: string;
  to: string;
  by: 'trainee' | 'opponent';
  /** Wrong attempts the trainee made before finding this move (always 0 for opponent moves). */
  wrongTries: number;
  /** The move's statistics, when it was played past the line and the stats have it. */
  stat?: MoveStat;
  /** Source of the statistics the move was judged/picked with (set for every move past the line in explore mode). */
  source?: StatsSource;
}

/**
 * Why a legal trainee move was rejected:
 * - 'not-line-move': inside opening.moves, it isn't the line's move;
 * - 'rare':          past the line, the stats have it but below minShare (and it isn't a book continuation);
 * - 'not-played':    past the line, the stats don't have it (and it isn't a book continuation).
 */
export type WrongReason = 'not-line-move' | 'rare' | 'not-played';

/** Outcome of the trainee's latest move attempt. Illegal moves are ignored and never recorded. */
export type AttemptResult =
  | {
      kind: 'correct';
      san: string;
      /** The move's statistics (past the line, when the stats have the move). */
      stat?: MoveStat;
      /** Source of the stats the move was judged with (past the line only). */
      source?: StatsSource;
    }
  /** A legal move that is not accepted here. It is NOT applied. */
  | { kind: 'wrong'; san: string; reason: WrongReason; stat?: MoveStat; source?: StatsSource };

/** 'trainee' / 'opponent' = whose turn it is; 'complete' = the drill is over. */
export type DrillPhase = 'trainee' | 'opponent' | 'complete';

export type EndKind = 'line-complete' | 'end-of-theory' | 'few-games' | 'move-limit' | 'game-over';

/** Why a drill ended. `text` is ready to show ("End of theory", "Move limit reached", …). */
export interface EndReason {
  kind: EndKind;
  text: string;
}

export interface DrillState {
  readonly index: OpeningIndex;
  readonly config: DrillConfig;
  readonly rng: Rng;
  /** Explore rules, fixed for the life of this drill (a restart takes a fresh snapshot). */
  readonly rules: DrillRules;
  /** Current position (full FEN). */
  readonly fen: string;
  readonly history: readonly PlayedMove[];
  readonly phase: DrillPhase;
  /** Set when (and only when) phase === 'complete'. */
  readonly endReason: EndReason | null;
  /** Total wrong attempts in this drill. */
  readonly mistakes: number;
  /** Wrong attempts on the trainee's current move (reset after every applied move). */
  readonly wrongTries: number;
  /** The trainee asked for a hint on the current move (reset after every applied move). */
  readonly hintRequested: boolean;
  /** Number of moves on which the trainee asked for a hint. */
  readonly hintsUsed: number;
  readonly lastResult: AttemptResult | null;
}

/** A move that is acceptable (for the trainee) or playable (for the opponent) in the current position. */
export interface CandidateMove {
  san: string;
  from: string;
  to: string;
  promotion?: string;
  /** 1 for a move of the drilled line; games for a stats move; the book weight for a book-only move. */
  weight: number;
  /** EPD after the move. */
  epd: string;
  /** The move's statistics, when the stats used have it (book continuations below minShare included). */
  stat?: MoveStat;
}

export interface DrillProgress {
  /** Plies played so far. */
  ply: number;
  /** Plies in the drilled line (opening.moves.length). */
  linePlies: number;
  /** True while the drill is still inside opening.moves (always true in 'line' mode until complete). */
  inLine: boolean;
  /** Trainee moves played so far. */
  traineeMoves: number;
  /** Trainee moves contained in the drilled line. */
  traineeMovesInLine: number;
}

/** After this many wrong tries on one move the hint is shown automatically. */
export const AUTO_HINT_AFTER = 2;

/** Hard ceiling on explore drills, whatever the settings say. */
export const MAX_DRILL_PLIES = 200;

export const END_TEXT: Record<Exclude<EndKind, 'game-over'>, string> = {
  'line-complete': 'Line complete',
  'end-of-theory': 'End of theory',
  'few-games': 'Few games past this point',
  'move-limit': 'Move limit reached',
};

// ---------------------------------------------------------------------------------------------
// Creation

/** Drill rules from explorer settings, sanitised (shares clamped to 0..1, plies to 1..MAX_DRILL_PLIES). */
export function drillRulesFrom(settings: Pick<ExplorerSettings, 'minShare' | 'minGames' | 'maxPlies'>): DrillRules {
  const num = (v: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  return {
    minShare: Math.min(1, Math.max(0, num(settings.minShare, 0))),
    minGames: Math.max(0, num(settings.minGames, 0)),
    maxPlies: Math.min(MAX_DRILL_PLIES, Math.max(1, Math.floor(num(settings.maxPlies, MAX_DRILL_PLIES)))),
  };
}

/** Rules from the current explorer settings (getExplorerSettings()). */
export function currentDrillRules(): DrillRules {
  return drillRulesFrom(getExplorerSettings());
}

/** A new drill. `rules` default to a snapshot of the current explorer settings. */
export function createDrill(
  index: OpeningIndex,
  config: DrillConfig,
  rng: Rng = Math.random,
  rules: DrillRules = currentDrillRules(),
): DrillState {
  return {
    index,
    config,
    rng,
    rules,
    fen: START_FEN,
    history: [],
    ...settle(config, rules, START_FEN, 0),
    mistakes: 0,
    wrongTries: 0,
    hintRequested: false,
    hintsUsed: 0,
    lastResult: null,
  };
}

/** A fresh drill with the same index, config and random source, and a fresh snapshot of the settings. */
export function restartDrill(state: DrillState, rules: DrillRules = currentDrillRules()): DrillState {
  return createDrill(state.index, state.config, state.rng, rules);
}

// ---------------------------------------------------------------------------------------------
// Transitions

/**
 * The trainee tries a move. Returns the same state object when nothing happens (not the trainee's
 * turn, illegal move, or from === to). Otherwise `lastResult` tells whether it was correct:
 * a correct move is applied; a wrong one is not, and counts as a mistake.
 *
 * Past the line (see needsStats) the move is judged against `stats` (omitted = the book): any stats
 * move with share >= minShare (book stats: any) or any named-book continuation is correct. If the
 * stats say the position is the end, the drill completes instead (no move is judged).
 */
export function attemptMove(state: DrillState, input: MoveInput, stats?: PositionStats): DrillState {
  if (state.phase !== 'trainee' || input.from === input.to) return state;

  let view: StatsView | null = null;
  let accepted: CandidateMove[];
  if (needsStats(state)) {
    view = viewAt(state, stats);
    const end = endOf(state, view);
    if (end) return finish(state, end);
    accepted = mergeCandidates(view.popular, view.book);
  } else {
    accepted = lineCandidates(state);
  }

  let promotion = input.promotion;
  if (!promotion && isPromotionAttempt(state.fen, input.from, input.to)) {
    promotion = accepted.find((c) => c.from === input.from && c.to === input.to && c.promotion)?.promotion ?? 'q';
  }
  const played = tryMove(state.fen, { from: input.from, to: input.to, promotion });
  if (!played) return state;

  const epd = toEpd(played.after);
  const info = view ? statInfo(view, epd) : {};
  if (!accepted.some((c) => c.epd === epd)) {
    const reason: WrongReason = !view ? 'not-line-move' : info.stat ? 'rare' : 'not-played';
    return {
      ...state,
      mistakes: state.mistakes + 1,
      wrongTries: state.wrongTries + 1,
      lastResult: { kind: 'wrong', san: played.san, reason, ...info },
    };
  }
  return advance(state, played, 'trainee', { kind: 'correct', san: played.san, ...info }, info);
}

/**
 * The opponent plays: the next line move while inside opening.moves. Past the line (explore mode)
 * a weighted random pick (by games) among the stats moves with share >= minShare (book stats: all),
 * or among the named-book continuations when there are none; if the stats say the position is the
 * end, the drill completes instead. Returns the same state when it is not the opponent's turn.
 */
export function playOpponentMove(state: DrillState, stats?: PositionStats): DrillState {
  if (state.phase !== 'opponent') return state;

  if (!needsStats(state)) {
    const [line] = lineCandidates(state);
    const played = line ? tryMove(state.fen, line) : null;
    if (!played) return finish(state, endReason('end-of-theory'));
    return advance(state, played, 'opponent', state.lastResult, {});
  }

  const view = viewAt(state, stats);
  const end = endOf(state, view);
  if (end) return finish(state, end);
  const pick = weightedPick(view.popular.length > 0 ? view.popular : view.book, state.rng);
  const played = tryMove(state.fen, pick);
  if (!played) return finish(state, endReason('end-of-theory'));
  return advance(state, played, 'opponent', state.lastResult, statInfo(view, pick.epd));
}

/**
 * Past the line: complete the drill if `stats` (omitted = the book) make the current position an end
 * (no candidates and no book continuation; or, for non-book stats, fewer than minGames games and no
 * book continuation). Returns the same state otherwise, and whenever needsStats(state) is false.
 */
export function finishIfEnd(state: DrillState, stats?: PositionStats): DrillState {
  if (!needsStats(state)) return state;
  const end = endOf(state, viewAt(state, stats));
  return end ? finish(state, end) : state;
}

/** Mark the hint as requested for the current move. No-op unless it is the trainee's turn. */
export function requestHint(state: DrillState): DrillState {
  if (state.phase !== 'trainee' || state.hintRequested) return state;
  // An automatically shown hint is already visible; asking again does not count as a hint used.
  const alreadyVisible = state.wrongTries >= AUTO_HINT_AFTER;
  return { ...state, hintRequested: true, hintsUsed: state.hintsUsed + (alreadyVisible ? 0 : 1) };
}

// ---------------------------------------------------------------------------------------------
// Queries

/**
 * True when the current position is judged by game statistics: an explore drill, past
 * opening.moves, not complete. Fetch PositionStats for `state.fen` only then.
 */
export function needsStats(state: DrillState): boolean {
  return state.config.mode === 'explore' && state.phase !== 'complete' && !isInLine(state);
}

/** The colour to move in the current position. */
export function sideToMove(state: DrillState): Color {
  return new Chess(state.fen).turn() === 'w' ? 'white' : 'black';
}

/** True while the drill is still playing through opening.moves. */
export function isInLine(state: DrillState): boolean {
  return state.history.length < state.config.opening.moves.length;
}

/**
 * The moves the drill plays or recommends for the side to move, most played first: the next line
 * move inside opening.moves; past it, the stats moves with share >= minShare (book stats: all) —
 * or, when there are none, the named-book continuations. This is the opponent's pool.
 * Empty when complete, or when `stats` (omitted = the book) make the position an end.
 */
export function candidateMoves(state: DrillState, stats?: PositionStats): CandidateMove[] {
  if (state.phase === 'complete') return [];
  if (!needsStats(state)) return lineCandidates(state);
  const view = viewAt(state, stats);
  if (endOf(state, view)) return [];
  return view.popular.length > 0 ? view.popular : view.book;
}

/**
 * The moves the trainee may play (for hint arrows), best first: the line move inside opening.moves;
 * past it, the stats moves with share >= minShare (most played first), then any other named-book
 * continuation. Empty when it isn't the trainee's turn.
 */
export function expectedMoves(state: DrillState, stats?: PositionStats): CandidateMove[] {
  if (state.phase !== 'trainee') return [];
  if (!needsStats(state)) return lineCandidates(state);
  const view = viewAt(state, stats);
  if (endOf(state, view)) return [];
  return mergeCandidates(view.popular, view.book);
}

/** Whether the hint should be on screen: requested, or shown automatically after repeated mistakes. */
export function isHintVisible(state: DrillState): boolean {
  return state.phase === 'trainee' && (state.hintRequested || state.wrongTries >= AUTO_HINT_AFTER);
}

export function getProgress(state: DrillState): DrillProgress {
  const { color, opening } = state.config;
  const parity = color === 'white' ? 0 : 1;
  return {
    ply: state.history.length,
    linePlies: opening.moves.length,
    inLine: isInLine(state),
    traineeMoves: state.history.filter((m) => m.by === 'trainee').length,
    traineeMovesInLine: opening.moves.filter((_, i) => i % 2 === parity).length,
  };
}

/** The last move played (either side), for highlighting. */
export function lastMove(state: DrillState): PlayedMove | undefined {
  return state.history[state.history.length - 1];
}

export interface LegalTarget {
  square: string;
  capture: boolean;
}

/**
 * Legal destination squares for the trainee's piece on `from` (for click-to-move dots).
 * Empty when it isn't the trainee's turn or the square holds no trainee piece.
 */
export function legalTargets(state: DrillState, from: string): LegalTarget[] {
  if (state.phase !== 'trainee' || !isTraineePiece(state, from)) return [];
  const seen = new Map<string, LegalTarget>();
  for (const m of verboseMoves(new Chess(state.fen), from)) {
    if (!seen.has(m.to)) seen.set(m.to, { square: m.to, capture: m.isCapture() });
  }
  return [...seen.values()];
}

/** Whether `square` holds a piece of the trainee's colour. */
export function isTraineePiece(state: DrillState, square: string): boolean {
  const piece = pieceAt(new Chess(state.fen), square);
  return !!piece && piece.color === (state.config.color === 'white' ? 'w' : 'b');
}

/**
 * Weighted random choice by `weight` (non-positive weights count as zero; all-zero falls back
 * to a uniform pick). Throws on an empty list.
 */
export function weightedPick<T extends { weight: number }>(items: readonly T[], rng: Rng): T {
  if (items.length === 0) throw new Error('weightedPick: empty list');
  const weights = items.map((it) => (Number.isFinite(it.weight) && it.weight > 0 ? it.weight : 0));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    if (weights[i] === 0) continue;
    r -= weights[i];
    if (r < 0) return items[i];
  }
  // Floating-point edge (rng() very close to 1): the last item with a positive weight.
  for (let i = items.length - 1; i >= 0; i--) if (weights[i] > 0) return items[i];
  return items[items.length - 1];
}

/** Small seeded PRNG (mulberry32) — handy for tests and reproducible drills. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------
// Internals

/** A position past the line, seen through its statistics. */
interface StatsView {
  stats: PositionStats;
  /** Legal stats moves with share >= minShare (book stats: all of them), most games first. */
  popular: CandidateMove[];
  /** Named-book continuations, in book order, with their stat when the stats have the move. */
  book: CandidateMove[];
  /** Every legal stats move, keyed by the EPD it leads to. */
  statByEpd: Map<string, MoveStat>;
}

type MoveInfo = { stat?: MoveStat; source?: StatsSource };

function viewAt(state: DrillState, stats: PositionStats | undefined): StatsView {
  const used = stats ?? bookStatsAt(state.index, state.fen);
  const allMoves = used.source === 'book';
  const statByEpd = new Map<string, MoveStat>();
  const popular: CandidateMove[] = [];
  for (const ms of used.moves) {
    const m = resolveStat(state.fen, ms);
    if (!m) continue;
    const epd = toEpd(m.after);
    if (statByEpd.has(epd)) continue;
    statByEpd.set(epd, ms);
    if (allMoves || shareOf(ms, used) >= state.rules.minShare) popular.push(toCandidate(m, ms.games, ms));
  }
  popular.sort((a, b) => b.weight - a.weight);
  const book = bookCandidates(state.index, state.fen).map((c) => {
    const stat = statByEpd.get(c.epd);
    return stat ? { ...c, stat } : c;
  });
  return { stats: used, popular, book, statByEpd };
}

function endOf(state: DrillState, view: StatsView): EndReason | null {
  if (view.book.length > 0) return null;
  if (view.popular.length === 0) return endReason('end-of-theory');
  if (view.stats.source !== 'book' && view.stats.total < state.rules.minGames) return endReason('few-games');
  return null;
}

function statInfo(view: StatsView, epd: string): MoveInfo {
  const stat = view.statByEpd.get(epd);
  return stat ? { stat, source: view.stats.source } : { source: view.stats.source };
}

/** Candidates first, then the book-only moves (deduplicated by resulting position). */
function mergeCandidates(first: CandidateMove[], then: CandidateMove[]): CandidateMove[] {
  const seen = new Set(first.map((c) => c.epd));
  return [...first, ...then.filter((c) => !seen.has(c.epd))];
}

function shareOf(ms: MoveStat, stats: PositionStats): number {
  if (Number.isFinite(ms.share)) return ms.share;
  return stats.total > 0 ? ms.games / stats.total : 0;
}

function finish(state: DrillState, reason: EndReason): DrillState {
  return { ...state, phase: 'complete', endReason: reason };
}

function endReason(kind: Exclude<EndKind, 'game-over'>): EndReason {
  return { kind, text: END_TEXT[kind] };
}

function advance(
  state: DrillState,
  played: Move,
  by: PlayedMove['by'],
  lastResult: AttemptResult | null,
  info: MoveInfo,
): DrillState {
  const history: PlayedMove[] = [
    ...state.history,
    { san: played.san, from: played.from, to: played.to, by, wrongTries: by === 'trainee' ? state.wrongTries : 0, ...info },
  ];
  return {
    ...state,
    fen: played.after,
    history,
    ...settle(state.config, state.rules, played.after, history.length),
    wrongTries: 0,
    hintRequested: false,
    lastResult,
  };
}

/**
 * Phase of a new position, as far as it can be known without statistics. Past the line in explore
 * mode the position may still turn out to be an end once its stats arrive (finishIfEnd).
 */
function settle(
  config: DrillConfig,
  rules: DrillRules,
  fen: string,
  ply: number,
): { phase: DrillPhase; endReason: EndReason | null } {
  const done = (reason: EndReason) => ({ phase: 'complete' as const, endReason: reason });
  const { moves } = config.opening;
  if (ply < moves.length) {
    if (!tryMove(fen, moves[ply])) return done(endReason('end-of-theory')); // broken line data
  } else {
    if (config.mode === 'line') return done(endReason('line-complete'));
    const game = new Chess(fen);
    if (game.moves().length === 0) {
      return done({ kind: 'game-over', text: game.isCheckmate() ? 'Checkmate' : 'Stalemate' });
    }
    if (ply >= Math.min(rules.maxPlies, MAX_DRILL_PLIES)) return done(endReason('move-limit'));
  }
  const turn: Color = fen.split(' ')[1] === 'w' ? 'white' : 'black';
  return { phase: turn === config.color ? 'trainee' : 'opponent', endReason: null };
}

/** Inside opening.moves: the next line move (empty past the line). */
function lineCandidates(state: DrillState): CandidateMove[] {
  const { moves } = state.config.opening;
  const ply = state.history.length;
  if (state.phase === 'complete' || ply >= moves.length) return [];
  const m = tryMove(state.fen, moves[ply]);
  return m ? [toCandidate(m, 1)] : [];
}

/** Every legal named-book continuation, highest weight first. */
function bookCandidates(index: OpeningIndex, fen: string): CandidateMove[] {
  const out: CandidateMove[] = [];
  const seen = new Set<string>();
  for (const c of index.continuations(toEpd(fen))) {
    const m = tryMove(fen, c.san) ?? moveReaching(fen, c.resultEpd);
    if (!m) continue;
    const cand = toCandidate(m, c.weight);
    if (seen.has(cand.epd)) continue;
    seen.add(cand.epd);
    out.push(cand);
  }
  return out.sort((a, b) => b.weight - a.weight);
}

/** Book continuations as PositionStats (games = line weight) — what an omitted `stats` stands for. */
function bookStatsAt(index: OpeningIndex, fen: string): PositionStats {
  const book = bookCandidates(index, fen);
  const total = book.reduce((sum, c) => sum + c.weight, 0);
  const moves: MoveStat[] = book.map((c) => ({
    uci: `${c.from}${c.to}${c.promotion ?? ''}`,
    san: c.san,
    games: c.weight,
    white: 0,
    draws: 0,
    black: 0,
    share: total > 0 ? c.weight / total : 0,
  }));
  return { source: 'book', total, white: 0, draws: 0, black: 0, moves };
}

/** The legal move a MoveStat stands for: by SAN, else by UCI (also king-takes-rook castling, "e1h1"). */
function resolveStat(fen: string, ms: MoveStat): Move | null {
  const bySan = ms.san ? tryMove(fen, ms.san) : null;
  if (bySan) return bySan;
  const u = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(ms.uci ?? '');
  if (!u) return null;
  const [, from, to, promotion] = u;
  const direct = tryMove(fen, { from, to, promotion });
  if (direct) return direct;
  const castle = ({ e1h1: 'g1', e1a1: 'c1', e8h8: 'g8', e8a8: 'c8' } as Record<string, string>)[from + to];
  const piece = pieceAt(new Chess(fen), from);
  return castle && piece?.type === 'k' ? tryMove(fen, { from, to: castle }) : null;
}

function toCandidate(m: Move, weight: number, stat?: MoveStat): CandidateMove {
  const c: CandidateMove = { san: m.san, from: m.from, to: m.to, promotion: m.promotion, weight, epd: toEpd(m.after) };
  if (stat) c.stat = stat;
  return c;
}

/** Apply a move to a copy of `fen`; null if it is illegal or unparseable. */
function tryMove(fen: string, move: string | { from: string; to: string; promotion?: string }): Move | null {
  try {
    return new Chess(fen).move(move);
  } catch {
    return null;
  }
}

/** Fallback when a book SAN can't be parsed: find the legal move that reaches `epd`. */
function moveReaching(fen: string, epd: string): Move | null {
  return verboseMoves(new Chess(fen)).find((m) => toEpd(m.after) === epd) ?? null;
}

function isPromotionAttempt(fen: string, from: string, to: string): boolean {
  return verboseMoves(new Chess(fen), from).some((m) => m.to === to && m.isPromotion());
}

function verboseMoves(game: Chess, square?: string): Move[] {
  if (square === undefined) return game.moves({ verbose: true });
  return isSquare(square) ? game.moves({ square, verbose: true }) : [];
}

function pieceAt(game: Chess, square: string) {
  return isSquare(square) ? game.get(square) : undefined;
}

function isSquare(s: string): s is Square {
  return (SQUARES as readonly string[]).includes(s);
}
