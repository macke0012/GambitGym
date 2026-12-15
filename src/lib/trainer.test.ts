import { afterEach, describe, expect, it, vi } from 'vitest';
import { Chess } from 'chess.js';
import type { Color, Continuation, DrillMode, ExplorerSettings, MoveStat, Opening, OpeningIndex, PositionStats } from '../types';
import { playMoves, toEpd } from './chess-utils';
import {
  AUTO_HINT_AFTER,
  MAX_DRILL_PLIES,
  attemptMove,
  candidateMoves,
  createDrill,
  drillRulesFrom,
  expectedMoves,
  finishIfEnd,
  getProgress,
  isHintVisible,
  isTraineePiece,
  lastMove,
  legalTargets,
  needsStats,
  playOpponentMove,
  requestHint,
  restartDrill,
  seededRng,
  sideToMove,
  weightedPick,
} from './trainer';
import type { DrillRules, DrillState, Rng } from './trainer';

// The trainer snapshots its rules from getExplorerSettings(); tests control what that returns.
const settingsMock = vi.hoisted(() => ({ patch: null as Partial<ExplorerSettings> | null }));
vi.mock('./settings', () => ({
  getExplorerSettings: (): ExplorerSettings => ({
    source: 'masters',
    ratings: [1600, 1800, 2000],
    speeds: ['blitz', 'rapid', 'classical'],
    minShare: 0.05,
    minGames: 20,
    maxPlies: 30,
    ...(settingsMock.patch ?? {}),
  }),
}));
afterEach(() => {
  settingsMock.patch = null;
});

// ---------------------------------------------------------------------------------------------
// Fixture: a tiny hand-built OpeningIndex (independent of the real dataset).

function opening(id: string, moves: string[]): Opening {
  return { id, eco: 'X00', name: id, family: id, moves, epd: toEpd(playMoves(moves).fen()) };
}

const OPENINGS = {
  sicilian: opening('sicilian', ['e4', 'c5']),
  qgd: opening('qgd', ['d4', 'd5']),
  fourMoves: opening('four-moves', ['e4', 'e5', 'Nf3', 'Nc6']),
  giuoco: opening('giuoco', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']), // last move: Black's
  twoKnights: opening('two-knights', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6']),
  ruy: opening('ruy', ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']), // last move: White's
  morphy: opening('morphy', ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']),
  scotch: opening('scotch', ['e4', 'e5', 'Nf3', 'Nc6', 'd4']),
  // Check suffixes deliberately missing ("Bb5" is really "Bb5+") or spurious ("Nf3+").
  philidorCheck: opening('philidor-check', ['e4', 'e5', 'Nf3', 'd6', 'Bb5']),
  spuriousCheck: opening('spurious-check', ['e4+', 'e5', 'Nf3+']),
  // Albin Countergambit, Lasker Trap: ends in an underpromotion (7...fxg1=N+).
  lasker: opening('lasker', ['d4', 'd5', 'c4', 'e5', 'dxe5', 'd4', 'e3', 'Bb4+', 'Bd2', 'dxe3', 'Bxb4', 'exf2+', 'Ke2', 'fxg1=N+']),
  // Phase 2: the only book continuation after 1.e4 c5 is 2.Nf3; Fool's Mate ends in checkmate.
  sicilianNf3: opening('sicilian-nf3', ['e4', 'c5', 'Nf3']),
  foolsMate: opening('fools-mate', ['f3', 'e5', 'g4', 'Qh4#']),
};

/** Builds continuations the way the real index does: one weight per named line through a position. */
function makeIndex(openings: Opening[]): OpeningIndex {
  const conts = new Map<string, Map<string, Continuation>>();
  for (const o of openings) {
    const game = playMoves([]);
    for (const san of o.moves) {
      const from = toEpd(game.fen());
      game.move(san);
      const resultEpd = toEpd(game.fen());
      const byResult = conts.get(from) ?? new Map<string, Continuation>();
      const c = byResult.get(resultEpd) ?? { san, resultEpd, weight: 0 };
      c.weight += 1;
      byResult.set(resultEpd, c);
      conts.set(from, byResult);
    }
  }
  const byEpd = new Map<string, Opening[]>();
  for (const o of openings) byEpd.set(o.epd, [...(byEpd.get(o.epd) ?? []), o]);
  return {
    openings,
    byId: new Map(openings.map((o) => [o.id, o])),
    byEpd,
    search: () => [],
    continuations: (epd) => [...(conts.get(epd)?.values() ?? [])].sort((a, b) => b.weight - a.weight),
    nameFor: () => undefined,
  };
}

const INDEX = makeIndex(Object.values(OPENINGS));

function drill(o: Opening, color: Color, mode: DrillMode, rng?: Rng, rules?: DrillRules): DrillState {
  return createDrill(INDEX, { opening: o, color, mode }, rng, rules);
}

/** Squares of a SAN move in the current position. */
function sq(state: DrillState, san: string): { from: string; to: string } {
  const m = playMoves([]);
  m.load(state.fen);
  const mv = m.move(san);
  return { from: mv.from, to: mv.to };
}

/** Play the trainee's SAN move (must be correct), then the opponent's reply if it's their turn. */
function play(state: DrillState, san: string): DrillState {
  const next = attemptMove(state, sq(state, san));
  expect(next.lastResult).toMatchObject({ kind: 'correct', san: expect.any(String) });
  return next.phase === 'opponent' ? playOpponentMove(next) : next;
}

const sans = (s: DrillState) => s.history.map((m) => m.san);

// ---------------------------------------------------------------------------------------------

describe('line mode', () => {
  it('accepts the line move and rejects others without applying them', () => {
    let s = drill(OPENINGS.giuoco, 'white', 'line');
    expect(s.phase).toBe('trainee');

    const wrong = attemptMove(s, { from: 'd2', to: 'd4' });
    expect(wrong.lastResult).toEqual({ kind: 'wrong', san: 'd4', reason: 'not-line-move' });
    expect(wrong.fen).toBe(s.fen);
    expect(wrong.history).toHaveLength(0);
    expect(wrong.mistakes).toBe(1);
    expect(wrong.wrongTries).toBe(1);
    expect(wrong.phase).toBe('trainee');

    s = attemptMove(wrong, { from: 'e2', to: 'e4' });
    expect(s.lastResult).toEqual({ kind: 'correct', san: 'e4' });
    expect(s.phase).toBe('opponent');
    expect(s.mistakes).toBe(1);
    expect(s.wrongTries).toBe(0);
    expect(s.history[0]).toEqual({ san: 'e4', from: 'e2', to: 'e4', by: 'trainee', wrongTries: 1 });
  });

  it('plays the line for the opponent and completes after the opponent’s last move', () => {
    let s = drill(OPENINGS.giuoco, 'white', 'line');
    s = play(s, 'e4');
    expect(lastMove(s)).toMatchObject({ san: 'e5', by: 'opponent' });
    s = play(s, 'Nf3');
    s = play(s, 'Bc4');
    expect(sans(s)).toEqual(OPENINGS.giuoco.moves);
    expect(s.phase).toBe('complete');
    expect(s.endReason).toEqual({ kind: 'line-complete', text: 'Line complete' });
    expect(s.mistakes).toBe(0);
  });

  it('completes right after the trainee’s move when the line ends on it', () => {
    let s = drill(OPENINGS.ruy, 'white', 'line');
    s = play(s, 'e4');
    s = play(s, 'Nf3');
    s = attemptMove(s, { from: 'f1', to: 'b5' });
    expect(s.lastResult).toEqual({ kind: 'correct', san: 'Bb5' });
    expect(s.phase).toBe('complete');
    expect(playOpponentMove(s)).toBe(s);
  });

  it('lets the opponent move first when the trainee is Black', () => {
    let s = drill(OPENINGS.giuoco, 'black', 'line');
    expect(s.phase).toBe('opponent');
    expect(sideToMove(s)).toBe('white');
    expect(attemptMove(s, { from: 'e7', to: 'e5' })).toBe(s); // not the trainee's turn

    s = playOpponentMove(s);
    expect(sans(s)).toEqual(['e4']);
    expect(s.phase).toBe('trainee');
    s = play(s, 'e5');
    s = play(s, 'Nc6');
    s = attemptMove(s, { from: 'f8', to: 'c5' });
    expect(s.phase).toBe('complete'); // Giuoco ends on Black's move
    expect(sans(s)).toEqual(OPENINGS.giuoco.moves);
  });

  it('completes on the opponent’s move when Black’s line ends on a White move', () => {
    let s = drill(OPENINGS.ruy, 'black', 'line');
    s = playOpponentMove(s);
    s = play(s, 'e5');
    s = play(s, 'Nc6'); // opponent replies Bb5, the last move
    expect(lastMove(s)).toMatchObject({ san: 'Bb5', by: 'opponent' });
    expect(s.phase).toBe('complete');
  });

  it('ignores illegal moves, drops on the same square, and moves out of turn', () => {
    const s = drill(OPENINGS.giuoco, 'white', 'line');
    expect(attemptMove(s, { from: 'e2', to: 'e5' })).toBe(s);
    expect(attemptMove(s, { from: 'e2', to: 'e2' })).toBe(s);
    expect(attemptMove(s, { from: 'e7', to: 'e5' })).toBe(s); // opponent's piece
    expect(attemptMove(s, { from: 'z9', to: 'e4' })).toBe(s);
    expect(playOpponentMove(s)).toBe(s); // trainee's turn
  });
});

describe('explore mode', () => {
  it('follows opening.moves first, even if other book moves exist', () => {
    const s = drill(OPENINGS.fourMoves, 'white', 'explore');
    // 1.d4 is in the book (qgd) but the drilled line starts 1.e4.
    const wrong = attemptMove(s, { from: 'd2', to: 'd4' });
    expect(wrong.lastResult?.kind).toBe('wrong');
    expect(expectedMoves(s).map((m) => m.san)).toEqual(['e4']);
  });

  it('accepts any book continuation for the trainee after the line', () => {
    let s = drill(OPENINGS.fourMoves, 'white', 'explore');
    s = play(s, 'e4');
    s = play(s, 'Nf3');
    expect(getProgress(s).inLine).toBe(false);
    expect(s.phase).toBe('trainee');
    expect(expectedMoves(s).map((m) => m.san).sort()).toEqual(['Bb5', 'Bc4', 'd4']);

    expect(attemptMove(s, { from: 'h2', to: 'h3' }).lastResult?.kind).toBe('wrong');
    for (const san of ['Bc4', 'Bb5', 'd4']) {
      expect(attemptMove(s, sq(s, san)).lastResult).toMatchObject({ kind: 'correct', san, source: 'book' });
    }
  });

  it('ends when the position has no continuations (after the opponent’s move)', () => {
    let s = drill(OPENINGS.fourMoves, 'white', 'explore');
    s = play(s, 'e4');
    s = play(s, 'Nf3');
    s = attemptMove(s, sq(s, 'Bb5'));
    expect(s.phase).toBe('opponent');
    s = playOpponentMove(s); // only book reply: 3...a6
    expect(lastMove(s)?.san).toBe('a6');
    // Past the line the end is only known from the position's stats (omitted = the book).
    expect(s.phase).toBe('trainee');
    s = finishIfEnd(s);
    expect(s.phase).toBe('complete');
    expect(s.endReason?.kind).toBe('end-of-theory');
    expect(sans(s)).toEqual(OPENINGS.morphy.moves);
  });

  it('ends when the trainee’s move leaves the book', () => {
    let s = drill(OPENINGS.fourMoves, 'white', 'explore');
    s = play(s, 'e4');
    s = play(s, 'Nf3');
    s = attemptMove(s, sq(s, 'd4'));
    expect(playOpponentMove(s).phase).toBe('complete');
    expect(finishIfEnd(s).phase).toBe('complete');
  });

  it('ends immediately after the line if its final position is out of book', () => {
    let s = drill(OPENINGS.giuoco, 'white', 'explore');
    s = play(s, 'e4');
    s = play(s, 'Nf3');
    s = play(s, 'Bc4'); // opponent: Bc5, end of the line and of the book
    expect(finishIfEnd(s).phase).toBe('complete');
  });

  it('opponent picks a weighted random continuation using the injected rng', () => {
    // After 1.e4 e5 2.Nf3 Nc6 the book has Bc4 (2 lines), Bb5 (2 lines), d4 (1 line): total 5.
    const pickAfterLine = (r: number) => {
      let s = drill(OPENINGS.fourMoves, 'black', 'explore', () => r);
      s = playOpponentMove(s);
      s = play(s, 'e5');
      s = play(s, 'Nc6');
      return lastMove(s)!;
    };
    // Just before the opponent's pick: three weighted candidates, highest weight first.
    let before = playOpponentMove(drill(OPENINGS.fourMoves, 'black', 'explore'));
    before = play(before, 'e5');
    before = attemptMove(before, sq(before, 'Nc6'));
    expect(before.phase).toBe('opponent');
    expect(candidateMoves(before).map((c) => [c.san, c.weight])).toEqual([['Bc4', 2], ['Bb5', 2], ['d4', 1]]);

    expect(pickAfterLine(0).san).toBe('Bc4'); // [0, 2)
    expect(pickAfterLine(0.39).san).toBe('Bc4');
    expect(pickAfterLine(0.41).san).toBe('Bb5'); // [2, 4)
    expect(pickAfterLine(0.79).san).toBe('Bb5');
    expect(pickAfterLine(0.81).san).toBe('d4'); // [4, 5)
    expect(pickAfterLine(0.999999).san).toBe('d4');
    expect(pickAfterLine(0).by).toBe('opponent');
  });

  it('is reproducible with a seeded rng', () => {
    // A position with several opponent choices: Black trainee, explore from 1.e4 e5 2.Nf3 Nc6.
    const opponentPicks = (seed: number) => {
      const picks: string[] = [];
      const rng = seededRng(seed);
      for (let i = 0; i < 20; i++) {
        let s = drill(OPENINGS.fourMoves, 'black', 'explore', rng);
        s = playOpponentMove(s);
        s = play(s, 'e5');
        s = play(s, 'Nc6');
        picks.push(lastMove(s)!.san);
      }
      return picks;
    };
    expect(opponentPicks(7)).toEqual(opponentPicks(7));
    expect(new Set(opponentPicks(7)).size).toBeGreaterThan(1);
  });
});

describe('weightedPick', () => {
  const items = [
    { id: 'a', weight: 1 },
    { id: 'b', weight: 3 },
    { id: 'z', weight: 0 },
  ];

  it('picks proportionally to weight with a seeded rng', () => {
    const rng = seededRng(12345);
    const counts: Record<string, number> = { a: 0, b: 0, z: 0 };
    const n = 20000;
    for (let i = 0; i < n; i++) counts[weightedPick(items, rng).id]++;
    expect(counts.z).toBe(0);
    expect(counts.b / n).toBeGreaterThan(0.72);
    expect(counts.b / n).toBeLessThan(0.78);
  });

  it('handles boundaries and degenerate weights', () => {
    expect(weightedPick(items, () => 0).id).toBe('a');
    expect(weightedPick(items, () => 0.2499).id).toBe('a');
    expect(weightedPick(items, () => 0.25).id).toBe('b');
    expect(weightedPick(items, () => 0.9999999999).id).toBe('b');
    const zeros = [{ id: 'x', weight: 0 }, { id: 'y', weight: 0 }];
    expect(weightedPick(zeros, () => 0.75).id).toBe('y');
    expect(() => weightedPick([], () => 0)).toThrow();
  });
});

describe('check-suffix tolerance', () => {
  it('accepts a line stored without "+" and records the real SAN', () => {
    let s = drill(OPENINGS.philidorCheck, 'white', 'line');
    s = play(s, 'e4');
    s = play(s, 'Nf3');
    expect(expectedMoves(s).map((m) => [m.from, m.to])).toEqual([['f1', 'b5']]);
    s = attemptMove(s, { from: 'f1', to: 'b5' });
    expect(s.lastResult).toEqual({ kind: 'correct', san: 'Bb5+' });
    expect(s.phase).toBe('complete');
  });

  it('accepts a line stored with spurious "+" (for both sides)', () => {
    let s = drill(OPENINGS.spuriousCheck, 'black', 'line');
    s = playOpponentMove(s);
    expect(sans(s)).toEqual(['e4']);
    s = play(s, 'e5');
    expect(sans(s)).toEqual(['e4', 'e5', 'Nf3']);
    expect(s.phase).toBe('complete');
  });

  it('accepts a book continuation stored without "+" in explore mode', () => {
    let s = drill(opening('philidor', ['e4', 'e5', 'Nf3', 'd6']), 'white', 'explore');
    s = play(s, 'e4');
    s = play(s, 'Nf3');
    expect(expectedMoves(s).map((m) => m.san)).toEqual(['Bb5+']);
    s = attemptMove(s, { from: 'f1', to: 'b5' });
    expect(s.lastResult).toMatchObject({ kind: 'correct', san: 'Bb5+' });
  });
});

describe('promotion', () => {
  const reachPromotion = () => {
    let s = drill(OPENINGS.lasker, 'black', 'line');
    s = playOpponentMove(s);
    for (const san of ['d5', 'e5', 'd4', 'Bb4+', 'dxe3', 'exf2+']) s = play(s, san);
    return s;
  };

  it('uses the book’s underpromotion when no piece is given', () => {
    const s = attemptMove(reachPromotion(), { from: 'f2', to: 'g1' });
    expect(s.lastResult).toEqual({ kind: 'correct', san: 'fxg1=N+' });
    expect(s.phase).toBe('complete');
  });

  it('an explicit different promotion piece is a wrong move', () => {
    const s = attemptMove(reachPromotion(), { from: 'f2', to: 'g1', promotion: 'q' });
    expect(s.lastResult).toEqual({ kind: 'wrong', san: 'fxg1=Q', reason: 'not-line-move' });
  });
});

describe('hints', () => {
  it('returns the expected move squares only on the trainee’s turn', () => {
    const s = drill(OPENINGS.giuoco, 'white', 'line');
    expect(expectedMoves(s)).toEqual([
      expect.objectContaining({ san: 'e4', from: 'e2', to: 'e4' }),
    ]);
    const afterMove = attemptMove(s, { from: 'e2', to: 'e4' });
    expect(expectedMoves(afterMove)).toEqual([]);
    expect(expectedMoves(drill(OPENINGS.giuoco, 'black', 'line'))).toEqual([]);
  });

  it('shows on request, counts hints, and resets after the move', () => {
    let s = drill(OPENINGS.giuoco, 'white', 'line');
    expect(isHintVisible(s)).toBe(false);
    s = requestHint(s);
    expect(isHintVisible(s)).toBe(true);
    expect(s.hintsUsed).toBe(1);
    expect(requestHint(s)).toBe(s); // already requested
    s = attemptMove(s, { from: 'e2', to: 'e4' });
    expect(s.hintRequested).toBe(false);
    expect(requestHint(s)).toBe(s); // opponent's turn
    s = playOpponentMove(s);
    expect(isHintVisible(s)).toBe(false);
    expect(s.hintsUsed).toBe(1);
  });

  it(`shows automatically after ${AUTO_HINT_AFTER} wrong tries (not counted as a hint used)`, () => {
    let s = drill(OPENINGS.giuoco, 'white', 'line');
    s = attemptMove(s, { from: 'd2', to: 'd4' });
    expect(isHintVisible(s)).toBe(false);
    s = attemptMove(s, { from: 'c2', to: 'c4' });
    expect(isHintVisible(s)).toBe(true);
    expect(s.mistakes).toBe(2);
    s = requestHint(s);
    expect(s.hintsUsed).toBe(0);
  });
});

describe('progress and helpers', () => {
  it('counts plies and trainee moves', () => {
    let s = drill(OPENINGS.giuoco, 'black', 'line');
    expect(getProgress(s)).toEqual({ ply: 0, linePlies: 6, inLine: true, traineeMoves: 0, traineeMovesInLine: 3 });
    s = playOpponentMove(s);
    s = play(s, 'e5');
    expect(getProgress(s)).toMatchObject({ ply: 3, traineeMoves: 1 });
    expect(getProgress(drill(OPENINGS.ruy, 'white', 'line')).traineeMovesInLine).toBe(3);
    expect(getProgress(drill(OPENINGS.ruy, 'black', 'line')).traineeMovesInLine).toBe(2);
  });

  it('restart resets everything but keeps the config', () => {
    let s = drill(OPENINGS.giuoco, 'white', 'line');
    s = attemptMove(s, { from: 'd2', to: 'd4' });
    s = play(s, 'e4');
    const r = restartDrill(s);
    expect(r.history).toEqual([]);
    expect(r.mistakes).toBe(0);
    expect(r.lastResult).toBeNull();
    expect(r.config).toBe(s.config);
    expect(r.phase).toBe('trainee');
  });

  it('lists legal targets for the trainee’s pieces only', () => {
    const s = drill(OPENINGS.giuoco, 'white', 'line');
    expect(legalTargets(s, 'g1').map((t) => t.square).sort()).toEqual(['f3', 'h3']);
    expect(legalTargets(s, 'e7')).toEqual([]);
    expect(isTraineePiece(s, 'e2')).toBe(true);
    expect(isTraineePiece(s, 'e7')).toBe(false);
    expect(isTraineePiece(s, 'e4')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Phase 2: explore drills driven by PositionStats

const RULES: DrillRules = { minShare: 0.05, minGames: 20, maxPlies: 30 };

type Row = [san: string, games: number, results?: [white: number, draws: number, black: number]];

/** Hand-built stats for the current position: games per move, share = games / total (total defaults to the sum). */
function statsAt(
  state: DrillState,
  rows: Row[],
  opts: { source?: PositionStats['source']; total?: number } = {},
): PositionStats {
  const moves: MoveStat[] = rows.map(([san, games, results]) => {
    const m = new Chess(state.fen).move(san);
    const [white, draws, black] = results ?? [games, 0, 0];
    return { uci: m.lan, san: m.san, games, white, draws, black, share: 0 };
  });
  const total = opts.total ?? moves.reduce((sum, m) => sum + m.games, 0);
  for (const m of moves) m.share = total > 0 ? m.games / total : 0;
  return { source: opts.source ?? 'masters', total, white: total, draws: 0, black: 0, moves };
}

/** 1.e4 c5 drilled in explore mode, stopped just past the line (White to move; the book only knows 2.Nf3). */
function pastSicilian(color: Color, rules: DrillRules = RULES, rng?: Rng): DrillState {
  let s = drill(OPENINGS.sicilian, color, 'explore', rng, rules);
  if (color === 'white') return play(s, 'e4');
  s = playOpponentMove(s);
  return attemptMove(s, sq(s, 'c5'));
}

/** Giuoco Piano for White, just past the line: out of book. */
function pastGiuoco(rules: DrillRules = RULES): DrillState {
  let s = drill(OPENINGS.giuoco, 'white', 'explore', undefined, rules);
  for (const san of ['e4', 'Nf3', 'Bc4']) s = play(s, san);
  return s;
}

describe('explore mode with game statistics', () => {
  it('needs stats only past the line of an explore drill, until it completes', () => {
    expect(needsStats(drill(OPENINGS.sicilian, 'white', 'line', undefined, RULES))).toBe(false);
    const start = drill(OPENINGS.sicilian, 'white', 'explore', undefined, RULES);
    expect(needsStats(start)).toBe(false);
    const past = play(start, 'e4');
    expect(past.phase).toBe('trainee');
    expect(needsStats(past)).toBe(true);
    const done = finishIfEnd(pastGiuoco(), statsAt(pastGiuoco(), []));
    expect(done.phase).toBe('complete');
    expect(needsStats(done)).toBe(false);
  });

  it('candidates are the stats moves with share >= minShare, most played first', () => {
    const s = pastSicilian('white');
    const st = statsAt(s, [['Nc3', 500], ['c3', 200], ['Nf3', 150], ['d4', 100], ['f4', 30], ['g3', 20]]);
    expect(candidateMoves(s, st).map((c) => [c.san, c.weight])).toEqual([['Nc3', 500], ['c3', 200], ['Nf3', 150], ['d4', 100]]);
    expect(expectedMoves(s, st).map((c) => c.san)).toEqual(['Nc3', 'c3', 'Nf3', 'd4']);
    expect(expectedMoves(s, st)[1].stat).toBe(st.moves[1]);

    // A higher bar: only 2.Nc3 is popular enough; 2.Nf3 is still expected because it is a book move.
    const strict = pastSicilian('white', { ...RULES, minShare: 0.25 });
    expect(candidateMoves(strict, st).map((c) => c.san)).toEqual(['Nc3']);
    expect(expectedMoves(strict, st).map((c) => [c.san, c.stat?.share])).toEqual([['Nc3', 0.5], ['Nf3', 0.15]]);
  });

  it('judges the trainee against the stats: rare and unplayed moves are wrong for different reasons', () => {
    const s = pastSicilian('white');
    const st = statsAt(s, [['Nc3', 500], ['c3', 200], ['Nf3', 150], ['d4', 100], ['f4', 30], ['g3', 20]]);

    const ok = attemptMove(s, sq(s, 'c3'), st);
    expect(ok.lastResult).toEqual({ kind: 'correct', san: 'c3', stat: st.moves[1], source: 'masters' });
    expect(lastMove(ok)).toEqual({ san: 'c3', from: 'c2', to: 'c3', by: 'trainee', wrongTries: 0, stat: st.moves[1], source: 'masters' });
    expect(ok.phase).toBe('opponent');
    expect(needsStats(ok)).toBe(true);

    const rare = attemptMove(s, sq(s, 'f4'), st);
    expect(rare.lastResult).toEqual({ kind: 'wrong', san: 'f4', reason: 'rare', stat: st.moves[4], source: 'masters' });
    expect(rare.lastResult?.stat?.share).toBeCloseTo(0.03);
    expect(rare.fen).toBe(s.fen);
    expect(rare.mistakes).toBe(1);

    const absent = attemptMove(rare, sq(s, 'h3'), st);
    expect(absent.lastResult).toEqual({ kind: 'wrong', san: 'h3', reason: 'not-played', source: 'masters' });
    expect(absent.mistakes).toBe(2);
    expect(isHintVisible(absent)).toBe(true);

    expect(attemptMove(s, { from: 'e4', to: 'e6' }, st)).toBe(s); // illegal: still a no-op
  });

  it('accepts a named-book continuation even below minShare', () => {
    const s = pastSicilian('white');
    const st = statsAt(s, [['Nc3', 900], ['c3', 80], ['Nf3', 20]]); // 2.Nf3: 2% of games, but in the book
    const r = attemptMove(s, sq(s, 'Nf3'), st);
    expect(r.lastResult).toMatchObject({ kind: 'correct', san: 'Nf3', source: 'masters', stat: { san: 'Nf3', share: 0.02 } });
    // ...and also when the stats don't have it at all.
    const without = statsAt(s, [['Nc3', 900], ['c3', 100]]);
    expect(attemptMove(s, sq(s, 'Nf3'), without).lastResult).toEqual({ kind: 'correct', san: 'Nf3', source: 'masters' });
    // It is not in the pool the opponent picks from, though, while popular moves exist.
    expect(candidateMoves(s, st).map((c) => c.san)).toEqual(['Nc3', 'c3']);
  });

  it('the opponent picks among the candidates weighted by games, never a rare move', () => {
    const at = (r: number) => pastSicilian('black', RULES, () => r);
    const s = at(0);
    expect(s.phase).toBe('opponent');
    const st = statsAt(s, [['Nf3', 600], ['Nc3', 300], ['c3', 100], ['f4', 30]]); // f4 below 5%
    const pick = (r: number) => lastMove(playOpponentMove(at(r), st))!.san;
    expect(pick(0)).toBe('Nf3'); // [0, 600)
    expect(pick(0.599)).toBe('Nf3');
    expect(pick(0.601)).toBe('Nc3'); // [600, 900)
    expect(pick(0.899)).toBe('Nc3');
    expect(pick(0.901)).toBe('c3'); // [900, 1000)
    expect(pick(0.9999999)).toBe('c3');

    const seeded = pastSicilian('black', RULES, seededRng(42));
    const counts: Record<string, number> = {};
    const n = 3000;
    for (let i = 0; i < n; i++) {
      const san = lastMove(playOpponentMove(seeded, st))!.san;
      counts[san] = (counts[san] ?? 0) + 1;
    }
    expect(counts.f4).toBeUndefined();
    expect(counts.Nf3 / n).toBeCloseTo(0.6, 1);
    expect(counts.Nc3 / n).toBeCloseTo(0.3, 1);
    expect(counts.c3 / n).toBeCloseTo(0.1, 1);

    const after = playOpponentMove(at(0.7), st);
    expect(lastMove(after)).toEqual({ san: 'Nc3', from: 'b1', to: 'c3', by: 'opponent', wrongTries: 0, stat: st.moves[1], source: 'masters' });
    expect(after.phase).toBe('trainee');
    expect(after.lastResult).toEqual(s.lastResult); // still the trainee's last attempt (1...c5)
  }, 30_000);

  it('the opponent falls back to the book when no stats move reaches minShare', () => {
    const s = pastSicilian('black');
    const st = statsAt(s, [['a3', 10], ['h3', 10]], { total: 1000 }); // 1% each
    expect(candidateMoves(s, st).map((c) => c.san)).toEqual(['Nf3']);
    expect(finishIfEnd(s, st)).toBe(s);
    const after = playOpponentMove(s, st);
    expect(lastMove(after)).toEqual({ san: 'Nf3', from: 'g1', to: 'f3', by: 'opponent', wrongTries: 0, source: 'masters' });
  });

  it('ends at the end of theory: no candidates and no book continuation', () => {
    const s = pastGiuoco();
    expect(s.phase).toBe('trainee');
    const none = statsAt(s, [], { total: 0 });
    const allRare = statsAt(s, [['c3', 40], ['d3', 30]], { total: 5000 });
    for (const st of [none, allRare]) {
      const done = finishIfEnd(s, st);
      expect(done.phase).toBe('complete');
      expect(done.endReason).toEqual({ kind: 'end-of-theory', text: 'End of theory' });
      expect(expectedMoves(s, st)).toEqual([]);
      expect(candidateMoves(s, st)).toEqual([]);
    }
    // A move attempt on an end position completes the drill instead of judging the move.
    const viaMove = attemptMove(s, sq(s, 'c3'), allRare);
    expect(viaMove.phase).toBe('complete');
    expect(viaMove.history).toHaveLength(s.history.length);
    expect(viaMove.mistakes).toBe(0);
  });

  it('ends when the position has fewer than minGames games, unless the book continues', () => {
    const s = pastGiuoco();
    const few = statsAt(s, [['c3', 10], ['d3', 9]]);
    expect(finishIfEnd(s, few).endReason).toEqual({ kind: 'few-games', text: 'Few games past this point' });
    expect(finishIfEnd(s, statsAt(s, [['c3', 11], ['d3', 9]]))).toBe(s); // exactly minGames: go on

    const sic = pastSicilian('white');
    const sicFew = statsAt(sic, [['c3', 3]]);
    expect(finishIfEnd(sic, sicFew)).toBe(sic); // 2.Nf3 is in the book
    expect(expectedMoves(sic, sicFew).map((c) => c.san)).toEqual(['c3', 'Nf3']);
  });

  it('the opponent completes the drill instead of moving when the stats say it is the end', () => {
    let s = drill(OPENINGS.giuoco, 'black', 'explore', undefined, RULES);
    s = playOpponentMove(s);
    s = play(s, 'e5');
    s = play(s, 'Nc6');
    s = attemptMove(s, sq(s, 'Bc5')); // end of the line; White (opponent) to move, out of book
    expect(s.phase).toBe('opponent');
    const ended = playOpponentMove(s, statsAt(s, [['c3', 5]]));
    expect(ended.phase).toBe('complete');
    expect(ended.endReason?.kind).toBe('few-games');
    expect(ended.history).toHaveLength(6);
  });

  it('stops after maxPlies plies in total, without needing stats', () => {
    let s = pastSicilian('white', { ...RULES, maxPlies: 3 });
    const st = statsAt(s, [['Nf3', 600], ['Nc3', 400]]);
    s = attemptMove(s, sq(s, 'Nc3'), st);
    expect(s.history).toHaveLength(3);
    expect(s.phase).toBe('complete');
    expect(s.endReason).toEqual({ kind: 'move-limit', text: 'Move limit reached' });
    expect(needsStats(s)).toBe(false);
    expect(playOpponentMove(s, st)).toBe(s);

    // A line longer than maxPlies is still played to its end, then the drill stops.
    let t = drill(OPENINGS.fourMoves, 'white', 'explore', undefined, { ...RULES, maxPlies: 2 });
    t = play(t, 'e4');
    expect(t.phase).toBe('trainee');
    t = play(t, 'Nf3');
    expect(sans(t)).toEqual(OPENINGS.fourMoves.moves);
    expect(t.endReason?.kind).toBe('move-limit');
  });

  it('book stats: every book move counts; minShare and minGames are ignored', () => {
    const rules = { minShare: 0.5, minGames: 100, maxPlies: 30 };
    const s = pastSicilian('black', rules, () => 0.7);
    const book = statsAt(s, [['Nf3', 3], ['Nc3', 1], ['c3', 1]], { source: 'book' }); // 60% / 20% / 20%, 5 "games"
    expect(finishIfEnd(s, book)).toBe(s);
    expect(candidateMoves(s, book).map((c) => [c.san, c.weight])).toEqual([['Nf3', 3], ['Nc3', 1], ['c3', 1]]);
    expect(lastMove(playOpponentMove(s, book))).toMatchObject({ san: 'Nc3', source: 'book', stat: book.moves[1] }); // [3, 4) of 5

    // The same numbers from a real source: only 2.Nf3 reaches 50%, and 5 games would be too few without the book.
    const masters = { ...book, source: 'masters' as const };
    expect(candidateMoves(s, masters).map((c) => c.san)).toEqual(['Nf3']);
    expect(finishIfEnd(s, masters)).toBe(s);

    // Trainee side with book stats: a move outside them is "not played".
    const w = pastSicilian('white', rules);
    const wBook = statsAt(w, [['Nf3', 1]], { source: 'book' });
    expect(attemptMove(w, sq(w, 'c3'), wBook).lastResult).toEqual({ kind: 'wrong', san: 'c3', reason: 'not-played', source: 'book' });
  });

  it('matches stats moves by SAN or by UCI, including king-takes-rook castling', () => {
    let s = drill(OPENINGS.twoKnights, 'white', 'explore', undefined, RULES);
    for (const san of ['e4', 'Nf3', 'Bc4']) s = play(s, san);
    const stat = (uci: string, san: string, games: number): MoveStat => ({ uci, san, games, white: 0, draws: 0, black: 0, share: games / 1000 });
    const st: PositionStats = {
      source: 'lichess',
      total: 1000,
      white: 400,
      draws: 200,
      black: 400,
      moves: [stat('e1h1', '', 500), stat('f3g5', 'Ng5', 400), stat('zz', 'Qh8', 100)], // last one: garbage, ignored
    };
    expect(expectedMoves(s, st).map((c) => c.san)).toEqual(['O-O', 'Ng5']);
    expect(attemptMove(s, { from: 'e1', to: 'g1' }, st).lastResult).toMatchObject({ kind: 'correct', san: 'O-O', source: 'lichess' });
  });

  it('checkmate ends an explore drill (no stats needed)', () => {
    let s = drill(OPENINGS.foolsMate, 'black', 'explore', undefined, RULES);
    s = playOpponentMove(s);
    s = play(s, 'e5');
    s = attemptMove(s, sq(s, 'Qh4'));
    expect(s.phase).toBe('complete');
    expect(s.endReason).toEqual({ kind: 'game-over', text: 'Checkmate' });
    expect(needsStats(s)).toBe(false);
  });

  it('line mode and the line part of explore drills ignore stats', () => {
    for (const mode of ['line', 'explore'] as const) {
      const s = drill(OPENINGS.sicilian, 'white', mode, undefined, RULES);
      const st = statsAt(s, [['d4', 900], ['e4', 100]]);
      expect(expectedMoves(s, st).map((c) => c.san)).toEqual(['e4']);
      expect(attemptMove(s, sq(s, 'd4'), st).lastResult).toEqual({ kind: 'wrong', san: 'd4', reason: 'not-line-move' });
      const ok = attemptMove(s, sq(s, 'e4'), st);
      expect(ok.lastResult).toEqual({ kind: 'correct', san: 'e4' });
      expect(lastMove(ok)).toEqual({ san: 'e4', from: 'e2', to: 'e4', by: 'trainee', wrongTries: 0 });
      expect(finishIfEnd(s, statsAt(s, []))).toBe(s);
    }
  });
});

describe('settings snapshot', () => {
  it('takes the rules from the explorer settings at creation and restart only', () => {
    settingsMock.patch = { minShare: 0.05, minGames: 20, maxPlies: 30 };
    let s = drill(OPENINGS.sicilian, 'white', 'explore');
    expect(s.rules).toEqual({ minShare: 0.05, minGames: 20, maxPlies: 30 });
    s = play(s, 'e4');

    // Settings change mid-drill: this drill keeps its rules.
    settingsMock.patch = { minShare: 0.25, minGames: 2000, maxPlies: 4 };
    const st = statsAt(s, [['Nc3', 500], ['c3', 200], ['Nf3', 150], ['d4', 100], ['f4', 50]]);
    expect(s.rules.minShare).toBe(0.05);
    expect(attemptMove(s, sq(s, 'd4'), st).lastResult?.kind).toBe('correct'); // 10% >= 5%

    // A restart (or a new drill) takes a fresh snapshot.
    const r = restartDrill(s);
    expect(r.rules).toEqual({ minShare: 0.25, minGames: 2000, maxPlies: 4 });
    expect(drill(OPENINGS.sicilian, 'white', 'explore').rules).toEqual(r.rules);
    const t = play(r, 'e4');
    expect(attemptMove(t, sq(t, 'd4'), st).lastResult).toMatchObject({ kind: 'wrong', reason: 'rare' });
    expect(finishIfEnd(t, st)).toBe(t); // 1000 < 2000 games, but 2.Nf3 is in the book
  });

  it('sanitises the rules', () => {
    expect(drillRulesFrom({ minShare: 2, minGames: -5, maxPlies: Number.NaN })).toEqual({ minShare: 1, minGames: 0, maxPlies: MAX_DRILL_PLIES });
    expect(drillRulesFrom({ minShare: 0.1, minGames: 50, maxPlies: 12.7 })).toEqual({ minShare: 0.1, minGames: 50, maxPlies: 12 });
    expect(drillRulesFrom({ minShare: 0, minGames: 0, maxPlies: 1e9 }).maxPlies).toBe(MAX_DRILL_PLIES);
  });
});
