import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import type { PositionStats } from '../types';
import { START_EPD, START_FEN, toEpd } from './chess-utils';
import {
  addMoveToRepertoire,
  autoAddOpponentReplies,
  countRepertoireStats,
  createRepertoire,
  findRepertoireGaps,
  removeMoveFromRepertoire,
  setPositionNote,
  turnOfEpd,
} from './repertoire';

function epdAfter(moves: string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return toEpd(c.fen());
}

describe('repertoire core', () => {
  it('detects turn from EPD', () => {
    expect(turnOfEpd(START_EPD)).toBe('white');
    expect(turnOfEpd(epdAfter(['e4']))).toBe('black');
  });

  it('adds and deduplicates moves', () => {
    let rep = createRepertoire('My White', 'white');
    const r1 = addMoveToRepertoire(rep, START_FEN, 'e4');
    expect(r1).not.toBeNull();
    expect(r1!.added).toBe(true);
    expect(r1!.move.uci).toBe('e2e4');
    rep = r1!.repertoire;

    const r2 = addMoveToRepertoire(rep, START_FEN, 'e4');
    expect(r2!.added).toBe(false);
    expect(r2!.repertoire).toBe(rep);

    const illegal = addMoveToRepertoire(rep, START_FEN, 'e5');
    expect(illegal).toBeNull();
  });

  it('removes moves and cleans empty nodes without notes', () => {
    let rep = createRepertoire('My White', 'white');
    rep = addMoveToRepertoire(rep, START_FEN, 'e4')!.repertoire;
    rep = setPositionNote(rep, START_EPD, 'Main weapon');
    rep = removeMoveFromRepertoire(rep, START_EPD, 'e4');
    // Note keeps the node alive
    expect(rep.nodes[START_EPD]?.note).toBe('Main weapon');
    expect(rep.nodes[START_EPD]?.moves).toHaveLength(0);

    // Clearing note removes the empty node
    rep = setPositionNote(rep, START_EPD, '');
    expect(rep.nodes[START_EPD]).toBeUndefined();
  });

  it('auto-adds popular opponent replies only on opponent turn', () => {
    let rep = createRepertoire('My White', 'white');
    rep = addMoveToRepertoire(rep, START_FEN, 'e4')!.repertoire;

    const afterE4 = epdAfter(['e4']);
    const stats: PositionStats = {
      source: 'masters',
      total: 1000,
      white: 400,
      draws: 300,
      black: 300,
      moves: [
        { uci: 'c7c5', san: 'c5', games: 450, white: 180, draws: 130, black: 140, share: 0.45 },
        { uci: 'e7e5', san: 'e5', games: 300, white: 120, draws: 90, black: 90, share: 0.3 },
        { uci: 'e7e6', san: 'e6', games: 150, white: 60, draws: 45, black: 45, share: 0.15 },
        { uci: 'g7g6', san: 'g6', games: 20, white: 10, draws: 5, black: 5, share: 0.02 },
      ],
    };

    // On White's turn, no-op
    const onWhiteTurn = autoAddOpponentReplies(rep, START_EPD, stats, { minShare: 0.1 });
    expect(onWhiteTurn.added).toHaveLength(0);

    // On Black's turn, adds c5, e5, e6 (all >= 0.10), skips g6 (0.02)
    const onBlackTurn = autoAddOpponentReplies(rep, afterE4, stats, { minShare: 0.1 });
    expect(onBlackTurn.added.map((m) => m.san)).toEqual(['c5', 'e5', 'e6']);
    expect(onBlackTurn.added.every((m) => m.auto === true)).toBe(true);
  });

  it('finds gaps where it is the user turn and no move is chosen', () => {
    let rep = createRepertoire('My White', 'white');
    rep = addMoveToRepertoire(rep, START_FEN, 'e4')!.repertoire;
    const afterE4 = epdAfter(['e4']);
    rep = addMoveToRepertoire(rep, afterE4, 'c5', { auto: true })!.repertoire;
    rep = addMoveToRepertoire(rep, afterE4, 'e5', { auto: true })!.repertoire;

    // Answer c5 with Nf3, leave e5 unanswered
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'c5']), 'Nf3')!.repertoire;

    const gaps = findRepertoireGaps(rep);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].moves).toEqual(['e4', 'e5']);
    expect(gaps[0].epd).toBe(epdAfter(['e4', 'e5']));
  });

  it('handles transpositions in gap finder without infinite loops', () => {
    let rep = createRepertoire('My White', 'white');
    // 1. d4 Nf6 2. c4  and  1. c4 Nf6 2. d4 transpose
    rep = addMoveToRepertoire(rep, START_FEN, 'd4')!.repertoire;
    rep = addMoveToRepertoire(rep, START_FEN, 'c4')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['d4']), 'Nf6', { auto: true })!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['c4']), 'Nf6', { auto: true })!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['d4', 'Nf6']), 'c4')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['c4', 'Nf6']), 'd4')!.repertoire;

    const gaps = findRepertoireGaps(rep);
    // Opponent's turn at d4 Nf6 c4, so 0 user-turn gaps
    expect(gaps).toHaveLength(0);

    const counts = countRepertoireStats(rep);
    expect(counts.userMoves).toBe(4);
    expect(counts.opponentMoves).toBe(2);
  });
});
