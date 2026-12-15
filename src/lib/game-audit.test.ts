import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import type { Color, Repertoire } from '../types';
import { START_EPD, START_FEN, toEpd } from './chess-utils';
import { auditGameAgainstRepertoires, auditGamesSummary } from './game-audit';
import type { RecentGame } from './recent-games';
import { addMoveToRepertoire, createRepertoire, setPositionNote } from './repertoire';

function epdAfter(moves: string[]): string {
  const c = new Chess(START_FEN);
  for (const m of moves) c.move(m);
  return toEpd(c.fen());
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
  moves: string[],
  userColor: Color = 'white',
  id = 'game-1',
): RecentGame {
  return {
    id,
    platform: 'lichess',
    url: `https://lichess.org/${id}`,
    playedAt: 1_700_000_000_000,
    speed: 'rapid',
    rated: true,
    userColor,
    opponentName: 'Opponent',
    result: 'win',
    moves,
  };
}

describe('auditGameAgainstRepertoires', () => {
  it('returns no-repertoire when no matching color or non-empty repertoire exists', () => {
    const game = makeGame(['e4', 'e5', 'Nf3'], 'white');
    const blackRep = buildRepertoire('Black Sicilian', 'black', [['e4', 'c5']]);
    const emptyWhiteRep = createRepertoire('Empty White', 'white');

    expect(auditGameAgainstRepertoires(game, [])).toEqual({
      status: 'no-repertoire',
      inPrepPlies: 0,
    });
    expect(auditGameAgainstRepertoires(game, [blackRep, emptyWhiteRep])).toEqual({
      status: 'no-repertoire',
      inPrepPlies: 0,
    });
  });

  it('returns on-book when repertoire reaches a leaf node', () => {
    const whiteRep = buildRepertoire('Italian', 'white', [['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']]);
    const game = makeGame(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6'], 'white');

    const result = auditGameAgainstRepertoires(game, [whiteRep]);
    expect(result).toEqual({
      status: 'on-book',
      repertoireId: whiteRep.id,
      repertoireName: 'Italian',
      inPrepPlies: 5,
    });
  });

  it('treats a node with only a note (moves.length === 0) as a leaf', () => {
    let whiteRep = buildRepertoire('Italian', 'white', [['e4', 'e5', 'Nf3']]);
    whiteRep = setPositionNote(whiteRep, epdAfter(['e4', 'e5', 'Nf3']), 'Main tabiya');
    const game = makeGame(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], 'white');

    const result = auditGameAgainstRepertoires(game, [whiteRep]);
    expect(result).toEqual({
      status: 'on-book',
      repertoireId: whiteRep.id,
      repertoireName: 'Italian',
      inPrepPlies: 3,
    });
  });

  it('returns on-book when game ends while still inside repertoire', () => {
    const whiteRep = buildRepertoire('Italian', 'white', [['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']]);
    const game = makeGame(['e4', 'e5', 'Nf3'], 'white');

    expect(auditGameAgainstRepertoires(game, [whiteRep])).toEqual({
      status: 'on-book',
      repertoireId: whiteRep.id,
      repertoireName: 'Italian',
      inPrepPlies: 3,
    });
  });

  it('handles an empty move list as on-book with 0 plies', () => {
    const whiteRep = buildRepertoire('White e4', 'white', [['e4']]);
    const game = makeGame([], 'white');

    expect(auditGameAgainstRepertoires(game, [whiteRep])).toEqual({
      status: 'on-book',
      repertoireId: whiteRep.id,
      repertoireName: 'White e4',
      inPrepPlies: 0,
    });
  });

  it('detects user-deviated on White ply 0 and later plies', () => {
    const whiteRep = buildRepertoire('Main e4', 'white', [['e4', 'e5', 'Nf3', 'Nc6']]);

    const rootDeviation = auditGameAgainstRepertoires(makeGame(['d4', 'd5'], 'white'), [whiteRep]);
    expect(rootDeviation).toEqual({
      status: 'user-deviated',
      repertoireId: whiteRep.id,
      repertoireName: 'Main e4',
      inPrepPlies: 0,
      deviation: {
        ply: 0,
        movesBefore: [],
        epdBefore: START_EPD,
        playedSan: 'd4',
        expectedSans: ['e4'],
        by: 'user',
      },
    });

    const ply2Deviation = auditGameAgainstRepertoires(
      makeGame(['e4', 'e5', 'Bc4', 'Nc6'], 'white'),
      [whiteRep],
    );
    expect(ply2Deviation).toEqual({
      status: 'user-deviated',
      repertoireId: whiteRep.id,
      repertoireName: 'Main e4',
      inPrepPlies: 2,
      deviation: {
        ply: 2,
        movesBefore: ['e4', 'e5'],
        epdBefore: epdAfter(['e4', 'e5']),
        playedSan: 'Bc4',
        expectedSans: ['Nf3'],
        by: 'user',
      },
    });
  });

  it('detects user-deviated and opponent-novelty accurately for Black', () => {
    const blackRep = buildRepertoire('Black e5', 'black', [['e4', 'e5', 'Nf3', 'Nc6']]);

    // White plays 1. d4 -> opponent novelty at ply 0
    const oppRoot = auditGameAgainstRepertoires(makeGame(['d4', 'd5'], 'black'), [blackRep]);
    expect(oppRoot).toEqual({
      status: 'opponent-novelty',
      repertoireId: blackRep.id,
      repertoireName: 'Black e5',
      inPrepPlies: 0,
      deviation: {
        ply: 0,
        movesBefore: [],
        epdBefore: START_EPD,
        playedSan: 'd4',
        expectedSans: ['e4'],
        by: 'opponent',
      },
    });

    // Black plays 1... c5 instead of 1... e5 -> user deviated at ply 1
    const userPly1 = auditGameAgainstRepertoires(makeGame(['e4', 'c5', 'Nf3'], 'black'), [blackRep]);
    expect(userPly1).toEqual({
      status: 'user-deviated',
      repertoireId: blackRep.id,
      repertoireName: 'Black e5',
      inPrepPlies: 1,
      deviation: {
        ply: 1,
        movesBefore: ['e4'],
        epdBefore: epdAfter(['e4']),
        playedSan: 'c5',
        expectedSans: ['e5'],
        by: 'user',
      },
    });

    // White plays 2. f4 (King's Gambit) instead of 2. Nf3 -> opponent novelty at ply 2
    const oppPly2 = auditGameAgainstRepertoires(makeGame(['e4', 'e5', 'f4', 'exf4'], 'black'), [blackRep]);
    expect(oppPly2).toEqual({
      status: 'opponent-novelty',
      repertoireId: blackRep.id,
      repertoireName: 'Black e5',
      inPrepPlies: 2,
      deviation: {
        ply: 2,
        movesBefore: ['e4', 'e5'],
        epdBefore: epdAfter(['e4', 'e5']),
        playedSan: 'f4',
        expectedSans: ['Nf3'],
        by: 'opponent',
      },
    });
  });

  it('lists all expected SAN moves when multiple repertoire branches exist', () => {
    const whiteRep = buildRepertoire('1. e4', 'white', [
      ['e4', 'e5', 'Nf3'],
      ['e4', 'c5', 'Nf3'],
    ]);
    const game = makeGame(['e4', 'd5', 'exd5'], 'white');

    const result = auditGameAgainstRepertoires(game, [whiteRep]);
    expect(result.status).toBe('opponent-novelty');
    expect(result.inPrepPlies).toBe(1);
    expect(result.deviation?.expectedSans).toEqual(['e5', 'c5']);
    expect(result.deviation?.playedSan).toBe('d5');
  });

  it('selects the matching repertoire with the deepest inPrepPlies', () => {
    const italianRep = buildRepertoire('Italian', 'white', [['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']]);
    const ruyRep = buildRepertoire('Ruy Lopez', 'white', [
      ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'],
    ]);
    const d4Rep = buildRepertoire('Queens Gambit', 'white', [['d4', 'd5', 'c4', 'e6']]);

    // Ruy Lopez game: Italian deviates at ply 4 (Bb5 vs Bc4), Ruy Lopez goes to ply 7 (7th ply is Nf6 -> 8th ply O-O is leaf)
    const ruyGame = makeGame(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'b5'], 'white');
    const res1 = auditGameAgainstRepertoires(ruyGame, [d4Rep, italianRep, ruyRep]);
    expect(res1.repertoireId).toBe(ruyRep.id);
    expect(res1.status).toBe('opponent-novelty');
    expect(res1.inPrepPlies).toBe(7);
    expect(res1.deviation?.playedSan).toBe('b5');
    expect(res1.deviation?.expectedSans).toEqual(['Nf6']);

    // Queen's Gambit game: d4Rep matches 4 plies (leaf), others deviate at ply 0
    const qgGame = makeGame(['d4', 'd5', 'c4', 'e6', 'Nc3'], 'white');
    const res2 = auditGameAgainstRepertoires(qgGame, [italianRep, ruyRep, d4Rep]);
    expect(res2.repertoireId).toBe(d4Rep.id);
    expect(res2.status).toBe('on-book');
    expect(res2.inPrepPlies).toBe(4);
  });

  it('recognizes transpositions via EPD matching', () => {
    // Repertoire entered via 1. d4 Nf6 2. c4 e6 3. Nf3 d5 (plus 1. c4 e6 2. Nf3 Nf6 3. d4)
    // Note: the reply d5 is only added along the first move order, yet EPD merges the position!
    const blackRep = buildRepertoire('QGD Transpose', 'black', [
      ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'd5'],
      ['c4', 'e6', 'Nf3', 'Nf6', 'd4'],
    ]);

    const transposedGame = makeGame(['c4', 'e6', 'Nf3', 'Nf6', 'd4', 'd5', 'Nc3'], 'black');
    const result = auditGameAgainstRepertoires(transposedGame, [blackRep]);
    expect(result).toEqual({
      status: 'on-book',
      repertoireId: blackRep.id,
      repertoireName: 'QGD Transpose',
      inPrepPlies: 6,
    });
  });

  it('matches SAN even if check symbol is omitted in game moves', () => {
    const whiteRep = buildRepertoire('Check test', 'white', [['e4', 'e5', 'Qh5', 'g6', 'Qxe5+']]);
    const game = makeGame(['e4', 'e5', 'Qh5', 'g6', 'Qxe5', 'Qe7'], 'white');

    const result = auditGameAgainstRepertoires(game, [whiteRep]);
    expect(result).toEqual({
      status: 'on-book',
      repertoireId: whiteRep.id,
      repertoireName: 'Check test',
      inPrepPlies: 5,
    });
  });
});

describe('auditGamesSummary', () => {
  it('counts all four audit outcomes accurately', () => {
    const whiteRep = buildRepertoire('White e4', 'white', [['e4', 'e5', 'Nf3', 'Nc6']]);
    // No black repertoire -> black games yield no-repertoire

    const games: RecentGame[] = [
      makeGame(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], 'white', 'g1'), // on-book
      makeGame(['e4', 'e5', 'Bc4'], 'white', 'g2'), // user-deviated
      makeGame(['e4', 'c5', 'Nf3'], 'white', 'g3'), // opponent-novelty
      makeGame(['d4', 'd5'], 'white', 'g4'), // user-deviated
      makeGame(['e4', 'e5'], 'black', 'g5'), // no-repertoire
      makeGame(['d4', 'Nf6'], 'black', 'g6'), // no-repertoire
    ];

    expect(auditGamesSummary(games, [whiteRep])).toEqual({
      onBook: 1,
      userDeviated: 2,
      opponentNovelty: 1,
      noRepertoire: 2,
    });
  });

  it('returns zeroes for an empty game list', () => {
    const whiteRep = buildRepertoire('White e4', 'white', [['e4']]);
    expect(auditGamesSummary([], [whiteRep])).toEqual({
      onBook: 0,
      userDeviated: 0,
      opponentNovelty: 0,
      noRepertoire: 0,
    });
  });
});
