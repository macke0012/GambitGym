import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import type { ExplorerSettings, OpeningIndex, PositionStats } from '../types';
import { toEpd } from './chess-utils';
import { createRepertoire, addMoveToRepertoire } from './repertoire';
import { buildRepertoireFromStats, extractRepertoireLines, type StatsFetcher } from './repertoire-builder';

const dummyIndex: OpeningIndex = {
  openings: [],
  byId: new Map(),
  byEpd: new Map(),
  search: () => [],
  continuations: () => [],
  nameFor: () => undefined,
};

const defaultSettings: ExplorerSettings = {
  source: 'masters',
  ratings: [1600, 1800, 2000],
  speeds: ['blitz', 'rapid'],
  minShare: 0.05,
  minGames: 10,
  maxPlies: 20,
};

function epdAfter(moves: string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return toEpd(c.fen());
}

function makeStats(moves: Array<{ san: string; games: number; share: number }>): PositionStats {
  const total = moves.reduce((acc, m) => acc + m.games, 0) || 100;
  return {
    source: 'masters',
    total,
    white: Math.round(total * 0.4),
    draws: Math.round(total * 0.3),
    black: Math.round(total * 0.3),
    moves: moves.map((m) => ({
      uci: m.san, // test fetcher only uses san
      san: m.san,
      games: m.games,
      white: Math.round(m.games * 0.4),
      draws: Math.round(m.games * 0.3),
      black: Math.round(m.games * 0.3),
      share: m.share,
    })),
  };
}

describe('repertoire-builder', () => {
  it('crawls player statistics to build multiple deep variations from a 2-move opening', async () => {
    const table = new Map<string, PositionStats>([
      [
        epdAfter(['e4', 'c5']),
        makeStats([
          { san: 'Nf3', games: 800, share: 0.8 },
          { san: 'Nc3', games: 150, share: 0.15 },
        ]),
      ],
      [
        epdAfter(['e4', 'c5', 'Nf3']),
        makeStats([
          { san: 'd6', games: 400, share: 0.45 },
          { san: 'Nc6', games: 300, share: 0.35 },
          { san: 'a6', games: 20, share: 0.02 }, // below 0.08 minOpponentShare
        ]),
      ],
      [epdAfter(['e4', 'c5', 'Nf3', 'd6']), makeStats([{ san: 'd4', games: 350, share: 0.85 }])],
      [epdAfter(['e4', 'c5', 'Nf3', 'd6', 'd4']), makeStats([{ san: 'cxd4', games: 340, share: 0.95 }])],
      [epdAfter(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4']), makeStats([{ san: 'Nxd4', games: 330, share: 0.98 }])],
      [epdAfter(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4']), makeStats([{ san: 'Nf6', games: 300, share: 0.9 }])],
      [epdAfter(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6']), makeStats([{ san: 'Nc3', games: 280, share: 0.92 }])],
      [epdAfter(['e4', 'c5', 'Nf3', 'Nc6']), makeStats([{ san: 'd4', games: 250, share: 0.8 }])],
      [epdAfter(['e4', 'c5', 'Nf3', 'Nc6', 'd4']), makeStats([{ san: 'cxd4', games: 240, share: 0.96 }])],
      [epdAfter(['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4']), makeStats([{ san: 'Nxd4', games: 235, share: 0.98 }])],
    ]);

    const fetchStats: StatsFetcher = async (fen) => {
      return table.get(toEpd(fen)) ?? makeStats([]);
    };

    const rep = createRepertoire('Sicilian White', 'white');
    const res = await buildRepertoireFromStats(rep, {
      index: dummyIndex,
      settings: defaultSettings,
      seedMoves: ['e4', 'c5'],
      targetPlies: 10,
      minOpponentShare: 0.08,
      maxOpponentBranches: 3,
      fetchStats,
    });

    // Built both d6 and Nc6 Sicilian branches deep past the 2-move seed!
    expect(res.lines).toHaveLength(2);
    expect(res.lines[0].moves).toEqual(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3']);
    expect(res.lines[1].moves).toEqual(['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4']);
    expect(res.lines[0].moves.length).toBeGreaterThanOrEqual(7);
  });

  it('extracts distinct lines and respects user moves', () => {
    let rep = createRepertoire('My Black', 'black');
    rep = addMoveToRepertoire(rep, epdAfter([]), 'e4')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4']), 'e5')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'e5']), 'Nf3')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'e5']), 'Bc4')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'e5', 'Nf3']), 'Nc6')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'e5', 'Bc4']), 'Nf6')!.repertoire;

    const lines = extractRepertoireLines(rep, dummyIndex);
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => l.moves)).toEqual([
      ['e4', 'e5', 'Nf3', 'Nc6'],
      ['e4', 'e5', 'Bc4', 'Nf6'],
    ]);
  });

  it('extends lines all the way to 18+ plies and finishes on a user move', async () => {
    // Dynamic fetcher that plays legal first/second moves up to deep positions
    const fetchStats: StatsFetcher = async (fen) => {
      const c = new Chess(fen);
      const legal = c.moves();
      if (legal.length === 0) return makeStats([]);
      // Branch once on Black's first move, then extend deeply
      if (c.history().length === 0 && legal.length >= 2) {
        return makeStats([
          { san: legal[0], games: 600, share: 0.6 },
          { san: legal[1], games: 400, share: 0.4 },
        ]);
      }
      return makeStats([{ san: legal[0], games: 500, share: 0.8 }]);
    };

    const rep = createRepertoire('Deep White', 'white');
    const res = await buildRepertoireFromStats(rep, {
      index: dummyIndex,
      settings: defaultSettings,
      seedMoves: ['e4'],
      targetPlies: 18,
      fetchStats,
    });

    expect(res.lines.length).toBeGreaterThanOrEqual(1);
    for (const line of res.lines) {
      expect(line.moves.length).toBeGreaterThanOrEqual(18);
      // Odd ply count means White (the user) played the final move of the line
      expect(line.moves.length % 2).toBe(1);
    }
  });
});
