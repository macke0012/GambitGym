import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import type { Color, Repertoire } from '../types';
import { START_EPD, START_FEN, toEpd } from './chess-utils';
import { buildPrepReport } from './prep-report';
import type { RecentGame } from './recent-games';
import { addMoveToRepertoire, createRepertoire } from './repertoire';

function epdAfter(moves: string[]): string {
  const chess = new Chess(START_FEN);
  for (const m of moves) chess.move(m);
  return toEpd(chess.fen());
}

function buildRepertoire(name: string, color: Color, lines: string[][]): Repertoire {
  let rep = createRepertoire(name, color);
  for (const line of lines) {
    const chess = new Chess(START_FEN);
    for (const san of line) {
      const res = addMoveToRepertoire(rep, chess.fen(), san);
      if (!res) throw new Error(`Illegal move "${san}" in test repertoire line`);
      rep = res.repertoire;
      chess.move(san);
    }
  }
  return rep;
}

function makeGame(
  id: string,
  moves: string[],
  opts: { userColor?: Color; result?: RecentGame['result'] } = {},
): RecentGame {
  return {
    id,
    platform: 'lichess',
    url: `https://lichess.org/${id}`,
    playedAt: 1_700_000_000_000,
    speed: 'rapid',
    rated: true,
    userColor: opts.userColor ?? 'white',
    opponentName: 'Opponent',
    result: opts.result ?? 'win',
    moves,
  };
}

describe('buildPrepReport', () => {
  it('returns an empty report when given no games', () => {
    const whiteRep = buildRepertoire('White e4', 'white', [['e4', 'e5', 'Nf3']]);

    expect(buildPrepReport([], [whiteRep])).toEqual({
      totalGames: 0,
      summary: {
        onBook: 0,
        userDeviated: 0,
        opponentNovelty: 0,
        noRepertoire: 0,
      },
      missingReplies: [],
      userDeviations: [],
    });
  });

  it('tallies summary counts across all audit statuses', () => {
    const whiteRep = buildRepertoire('White e4', 'white', [['e4', 'e5', 'Nf3', 'Nc6']]);
    const emptyBlackRep = createRepertoire('Empty Black', 'black');

    const games: RecentGame[] = [
      // on-book (reaches leaf)
      makeGame('g1', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'], { userColor: 'white', result: 'win' }),
      // on-book (short game within book)
      makeGame('g2', ['e4', 'e5'], { userColor: 'white', result: 'draw' }),
      // user-deviated (White plays d4 at ply 0)
      makeGame('g3', ['d4', 'd5'], { userColor: 'white', result: 'loss' }),
      // opponent-novelty (Black plays c5 at ply 1)
      makeGame('g4', ['e4', 'c5'], { userColor: 'white', result: 'loss' }),
      // no-repertoire (Black game with only empty Black rep)
      makeGame('g5', ['e4', 'e5'], { userColor: 'black', result: 'win' }),
    ];

    const report = buildPrepReport(games, [whiteRep, emptyBlackRep]);

    expect(report.totalGames).toBe(5);
    expect(report.summary).toEqual({
      onBook: 2,
      userDeviated: 1,
      opponentNovelty: 1,
      noRepertoire: 1,
    });
    expect(report.missingReplies).toHaveLength(1);
    expect(report.userDeviations).toHaveLength(1);
  });

  it('aggregates opponent novelties into missingReplies with W/L/D and sample metadata', () => {
    const whiteRep = buildRepertoire('White e4', 'white', [
      ['e4', 'e5', 'Nf3', 'Nc6'],
      ['e4', 'e6', 'd4', 'd5'],
    ]);

    const expectedEpd = epdAfter(['e4']);
    const expectedKey = `${whiteRep.id}|${expectedEpd}|c5`;

    const games: RecentGame[] = [
      makeGame('sic-1', ['e4', 'c5', 'Nf3'], { result: 'win' }),
      makeGame('sic-2', ['e4', 'c5', 'd4'], { result: 'loss' }),
      makeGame('sic-3', ['e4', 'c5', 'c3'], { result: 'draw' }),
      makeGame('sic-4', ['e4', 'c5', 'Nc3'], { result: 'loss' }),
    ];

    const report = buildPrepReport(games, [whiteRep]);

    expect(report.summary.opponentNovelty).toBe(4);
    expect(report.missingReplies).toEqual([
      {
        key: expectedKey,
        repertoireId: whiteRep.id,
        repertoireName: 'White e4',
        epdBefore: expectedEpd,
        movesBefore: ['e4'],
        playedSan: 'c5',
        expectedSans: ['e5', 'e6'],
        count: 4,
        wins: 1,
        losses: 2,
        draws: 1,
        sampleGameId: 'sic-1',
        samplePly: 1,
      },
    ]);
  });

  it('aggregates user deviations with count, losses, and sample metadata across colors', () => {
    const blackRep = buildRepertoire('Black Sicilian', 'black', [
      ['e4', 'c5', 'Nf3', 'd6'],
      ['e4', 'c5', 'Nf3', 'Nc6'],
    ]);

    const epd = epdAfter(['e4', 'c5', 'Nf3']);
    const games: RecentGame[] = [
      makeGame('b1', ['e4', 'c5', 'Nf3', 'e6'], { userColor: 'black', result: 'loss' }),
      makeGame('b2', ['e4', 'c5', 'Nf3', 'e6'], { userColor: 'black', result: 'win' }),
      makeGame('b3', ['e4', 'c5', 'Nf3', 'e6'], { userColor: 'black', result: 'draw' }),
      makeGame('b4', ['e4', 'c5', 'Nf3', 'a6'], { userColor: 'black', result: 'loss' }),
    ];

    const report = buildPrepReport(games, [blackRep]);

    expect(report.summary.userDeviated).toBe(4);
    expect(report.userDeviations).toEqual([
      {
        key: `${blackRep.id}|${epd}|e6`,
        repertoireId: blackRep.id,
        repertoireName: 'Black Sicilian',
        movesBefore: ['e4', 'c5', 'Nf3'],
        playedSan: 'e6',
        expectedSans: ['d6', 'Nc6'],
        count: 3,
        losses: 1,
        sampleGameId: 'b1',
        samplePly: 3,
      },
      {
        key: `${blackRep.id}|${epd}|a6`,
        repertoireId: blackRep.id,
        repertoireName: 'Black Sicilian',
        movesBefore: ['e4', 'c5', 'Nf3'],
        playedSan: 'a6',
        expectedSans: ['d6', 'Nc6'],
        count: 1,
        losses: 1,
        sampleGameId: 'b4',
        samplePly: 3,
      },
    ]);
  });

  it('sorts missingReplies and userDeviations by count descending, then losses descending', () => {
    const whiteRep = buildRepertoire('1. e4', 'white', [['e4', 'e5', 'Nf3', 'Nc6']]);

    const games: RecentGame[] = [
      // Missing reply A: count=2, losses=0
      makeGame('m-a1', ['e4', 'c5'], { result: 'win' }),
      makeGame('m-a2', ['e4', 'c5'], { result: 'draw' }),
      // Missing reply B: count=2, losses=2 (should rank ahead of A on losses tie-breaker)
      makeGame('m-b1', ['e4', 'c6'], { result: 'loss' }),
      makeGame('m-b2', ['e4', 'c6'], { result: 'loss' }),
      // Missing reply C: count=3, losses=0 (should rank first on count)
      makeGame('m-c1', ['e4', 'e6'], { result: 'win' }),
      makeGame('m-c2', ['e4', 'e6'], { result: 'win' }),
      makeGame('m-c3', ['e4', 'e6'], { result: 'draw' }),
      // Missing reply D: count=1, losses=1 (should rank last)
      makeGame('m-d1', ['e4', 'd5'], { result: 'loss' }),

      // User deviation X: count=2, losses=0
      makeGame('u-x1', ['c4', 'e5'], { result: 'win' }),
      makeGame('u-x2', ['c4', 'e5'], { result: 'draw' }),
      // User deviation Y: count=2, losses=2 (ranks ahead of X)
      makeGame('u-y1', ['d4', 'd5'], { result: 'loss' }),
      makeGame('u-y2', ['d4', 'd5'], { result: 'loss' }),
      // User deviation Z: count=3, losses=1 (ranks first)
      makeGame('u-z1', ['Nf3', 'd5'], { result: 'win' }),
      makeGame('u-z2', ['Nf3', 'd5'], { result: 'loss' }),
      makeGame('u-z3', ['Nf3', 'd5'], { result: 'draw' }),
    ];

    const report = buildPrepReport(games, [whiteRep]);

    expect(report.missingReplies.map((r) => ({ san: r.playedSan, count: r.count, losses: r.losses }))).toEqual([
      { san: 'e6', count: 3, losses: 0 },
      { san: 'c6', count: 2, losses: 2 },
      { san: 'c5', count: 2, losses: 0 },
      { san: 'd5', count: 1, losses: 1 },
    ]);

    expect(report.userDeviations.map((d) => ({ san: d.playedSan, count: d.count, losses: d.losses }))).toEqual([
      { san: 'Nf3', count: 3, losses: 1 },
      { san: 'd4', count: 2, losses: 2 },
      { san: 'c4', count: 2, losses: 0 },
    ]);
    expect(report.userDeviations[1].movesBefore).toEqual([]);
    expect(report.userDeviations[1].samplePly).toBe(0);
    expect(report.userDeviations[1].key).toBe(`${whiteRep.id}|${START_EPD}|d4`);
  });

  it('merges transposed games reaching the same epdBefore under one key', () => {
    const whiteRep = buildRepertoire('English/Reti', 'white', [
      ['c4', 'd5', 'Nf3', 'e6'],
      ['Nf3', 'd5', 'c4', 'e6'],
    ]);

    const transposedEpd = epdAfter(['c4', 'd5', 'Nf3']);
    const games: RecentGame[] = [
      makeGame('t1', ['c4', 'd5', 'Nf3', 'c6'], { result: 'loss' }),
      makeGame('t2', ['Nf3', 'd5', 'c4', 'c6'], { result: 'win' }),
    ];

    const report = buildPrepReport(games, [whiteRep]);

    expect(report.missingReplies).toHaveLength(1);
    expect(report.missingReplies[0]).toEqual({
      key: `${whiteRep.id}|${transposedEpd}|c6`,
      repertoireId: whiteRep.id,
      repertoireName: 'English/Reti',
      epdBefore: transposedEpd,
      movesBefore: ['c4', 'd5', 'Nf3'],
      playedSan: 'c6',
      expectedSans: ['e6'],
      count: 2,
      wins: 1,
      losses: 1,
      draws: 0,
      sampleGameId: 't1',
      samplePly: 3,
    });
  });

  it('keeps deviations scoped per repertoireId when multiple repertoires exist', () => {
    const e4Rep = buildRepertoire('1. e4', 'white', [['e4', 'e5', 'Nf3']]);
    const d4Rep = buildRepertoire('1. d4', 'white', [['d4', 'd5', 'c4']]);

    const games: RecentGame[] = [
      makeGame('g-e4', ['e4', 'c5'], { result: 'loss' }),
      makeGame('g-d4', ['d4', 'Nf6'], { result: 'win' }),
    ];

    const report = buildPrepReport(games, [e4Rep, d4Rep]);

    expect(report.summary.opponentNovelty).toBe(2);
    expect(report.missingReplies).toHaveLength(2);
    const byRep = new Map(report.missingReplies.map((r) => [r.repertoireId, r]));
    expect(byRep.get(e4Rep.id)?.playedSan).toBe('c5');
    expect(byRep.get(e4Rep.id)?.repertoireName).toBe('1. e4');
    expect(byRep.get(d4Rep.id)?.playedSan).toBe('Nf6');
    expect(byRep.get(d4Rep.id)?.repertoireName).toBe('1. d4');
  });
});
