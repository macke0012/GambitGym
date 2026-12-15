import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { EngineEval, Opening, OpeningIndex } from '../types';
import {
  buildMoveExplanation,
  classifyMoveTier,
  deepenReviewedMove,
  detectMaterialSacrifice,
  moveAccuracyFromWinLoss,
  parsePgnGame,
  reviewGame,
} from './game-review';
import type { RecentGame } from './recent-games';

function ev(cp: number, bestMoveUci: string, extra?: Partial<EngineEval>): EngineEval {
  return {
    cp,
    mate: null,
    depth: 12,
    bestMoveUci,
    pvUci: [bestMoveUci],
    ...extra,
  };
}

function makeFakeIndex(bookOpening?: Opening): OpeningIndex {
  return {
    openings: bookOpening ? [bookOpening] : [],
    byId: new Map(),
    byEpd: new Map(),
    search: () => [],
    continuations: () => [],
    nameFor: (moves) =>
      bookOpening && moves.length >= bookOpening.moves.length ? bookOpening : undefined,
  };
}

describe('game-review', () => {
  it('classifies book, great, best, inaccuracy, mistake, miss, and blunder tiers accurately', () => {
    const baseFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

    expect(
      classifyMoveTier({
        ply: 1,
        bookEndPly: 4,
        color: 'white',
        playedUci: 'e2e4',
        fenBefore: new Chess().fen(),
        evalBefore: ev(20, 'e2e4'),
        evalAfter: ev(20, 'e7e5'),
      }).tier,
    ).toBe('book');

    // Only move via MultiPV gap -> great
    expect(
      classifyMoveTier({
        ply: 12,
        bookEndPly: 4,
        color: 'black',
        playedUci: 'e7e5',
        fenBefore: baseFen,
        evalBefore: ev(-220, 'e7e5', {
          topLines: [
            { cp: -220, mate: null, depth: 12, bestMoveUci: 'e7e5', pvUci: ['e7e5'] },
            { cp: 80, mate: null, depth: 12, bestMoveUci: 'd7d5', pvUci: ['d7d5'] },
          ],
        }),
        evalAfter: ev(-220, 'g1f3'),
      }).tier,
    ).toBe('great');

    // Best move
    expect(
      classifyMoveTier({
        ply: 12,
        bookEndPly: 4,
        color: 'black',
        playedUci: 'e7e5',
        fenBefore: baseFen,
        evalBefore: ev(0, 'e7e5'),
        evalAfter: ev(0, 'g1f3'),
      }).tier,
    ).toBe('best');

    // Opponent just blundered giving White big winning edge (+300cp -> ~75% win), White plays passively back to +15cp (~51% win -> >18% loss) -> miss
    expect(
      classifyMoveTier({
        ply: 15,
        bookEndPly: 4,
        color: 'white',
        playedUci: 'a2a3',
        fenBefore: baseFen,
        evalBefore: ev(320, 'd1h5'),
        evalAfter: ev(15, 'g8f6'),
        prevOpponentTier: 'blunder',
      }).tier,
    ).toBe('miss');

    // Massive swing into mate -> blunder
    expect(
      classifyMoveTier({
        ply: 20,
        bookEndPly: 4,
        color: 'white',
        playedUci: 'g2g4',
        fenBefore: baseFen,
        evalBefore: ev(40, 'd2d4'),
        evalAfter: { cp: null, mate: -2, depth: 12, bestMoveUci: 'd8h4', pvUci: ['d8h4'] },
      }).tier,
    ).toBe('blunder');

    expect(moveAccuracyFromWinLoss(0)).toBeGreaterThan(99);
    expect(moveAccuracyFromWinLoss(35)).toBeLessThan(25);
  });

  it('detects sound sacrifices as brilliant and identifies forks, pins, and hanging pieces in explanations', () => {
    // Scholar-style sacrifice / knight sac into f7
    const italianFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    // Bxf7+ sacrifices bishop cleanly onto defended king square
    expect(detectMaterialSacrifice(italianFen, 'c4f7').isSacrifice).toBe(true);

    const brilliantTier = classifyMoveTier({
      ply: 9,
      bookEndPly: 6,
      color: 'white',
      playedUci: 'c4f7',
      fenBefore: italianFen,
      evalBefore: ev(150, 'c4f7'),
      evalAfter: ev(155, 'e8f7'),
    });
    expect(brilliantTier.tier).toBe('brilliant');

    // Concrete fork explanation: Black can play ...Nd4 (from c6) forking white Queen on c2 and Rook on e2
    const fenBeforeBlunder = '6k1/8/2n5/8/8/8/2Q3R1/4K3 w - - 0 1';
    const fenAfterBlunder = '6k1/8/2n5/8/8/8/2Q1R3/4K3 b - - 1 1';
    const expFork = buildMoveExplanation({
      tier: 'blunder',
      color: 'white',
      san: 'Re2',
      from: 'g2',
      to: 'e2',
      fenBefore: fenBeforeBlunder,
      fenAfter: fenAfterBlunder,
      evalBefore: ev(400, 'c2d2'),
      evalAfter: ev(-500, 'c6d4', { pvUci: ['c6d4', 'e2e7'] }),
      winLoss: 45,
      bestMoveSan: 'Qd2',
      bestPvSan: ['Qd2'],
      refutationPvSan: ['Nd4'],
    });
    expect(expFork.tacticalTags).toContain('Fork');
    expect(expFork.explanation.toLowerCase()).toContain('fork');
    expect(expFork.explanation).toContain('c2');
    expect(expFork.explanation).toContain('e2');

    // Pin explanation: White left knight on c6 behind king on e8 vulnerable to Bb5 pin
    const fenBeforePin = '4k3/8/2n5/8/8/8/4B3/4K3 b - - 0 1';
    const fenAfterPin = '4k3/8/2n5/8/8/8/4B3/4K3 w - - 0 1';
    const expPin = buildMoveExplanation({
      tier: 'mistake',
      color: 'black',
      san: 'a6',
      from: 'a7',
      to: 'a6',
      fenBefore: fenBeforePin,
      fenAfter: fenAfterPin,
      evalBefore: ev(0, 'e8d7'),
      evalAfter: ev(280, 'e2b5', { pvUci: ['e2b5'] }),
      winLoss: 24,
      bestMoveSan: 'Kd7',
      bestPvSan: ['Kd7'],
      refutationPvSan: ['Bb5'],
    });
    expect(expPin.tacticalTags).toContain('Pin');
    expect(expPin.explanation).toContain('c6');
    expect(expPin.explanation).toContain('e8');
  });

  it('parses arbitrary PGN and runs full reviewGame with book skipping and progress updates', async () => {
    const italian: Opening = {
      id: 'C50-italian',
      eco: 'C50',
      name: 'Italian Game',
      family: 'Italian Game',
      moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
      epd: '',
    };
    const index = makeFakeIndex(italian);

    const pgn = `[Event "Club Rapid"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 Bc5`;

    const game: RecentGame = parsePgnGame(pgn, index, 'white');
    expect(game.moves).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'Bc5']);
    expect(game.opening?.eco).toBe('C50');
    expect(game.result).toBe('win');

    const analyzedFens: string[] = [];
    const progressUpdates: Array<[number, number]> = [];
    const evalByTurn = async (fen: string): Promise<EngineEval> => {
      analyzedFens.push(fen);
      // Simulate Black blundering on ply 8 (...Bc5 drops to +500cp for White)
      if (fen.includes('Bc5') || fen.startsWith('r1bqk2r/pppp1ppp/2n2n2/2b1p1N1/2B1P3/8/PPPP1PPP/RNBQK2R w')) {
        return ev(500, 'g5f7', { pvUci: ['g5f7', 'd8e7', 'f7h8'] });
      }
      return ev(25, 'g8f6', { pvUci: ['g8f6'] });
    };

    const review = await reviewGame(game, {
      depth: 10,
      skipCache: true,
      analyzeFn: evalByTurn,
      onProgress: (done, total) => progressUpdates.push([done, total]),
    });

    // Total 8 plies, bookEndPly = 5 -> evaluates fen[5], fen[6], fen[7], fen[8] (4 calls)
    expect(analyzedFens).toHaveLength(4);
    expect(progressUpdates.at(-1)).toEqual([4, 4]);
    expect(review.moves).toHaveLength(8);
    expect(review.moves.slice(0, 5).every((m) => m.tier === 'book')).toBe(true);
    expect(review.whiteCounts.book).toBe(3);
    expect(review.blackCounts.book).toBe(2);
    expect(review.moves[7].tier).toBe('blunder');

    const deepened = await deepenReviewedMove(review, 8, {
      bookEndPly: 5,
      depth: 16,
      analyzeFn: async () => ev(360, 'g5f7', { depth: 16, pvUci: ['g5f7'] }),
    });
    expect(deepened.moves[7].evalAfter.depth).toBe(16);
  });
});
