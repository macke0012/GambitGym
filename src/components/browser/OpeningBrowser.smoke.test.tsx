// Server-render smoke test (no DOM needed): the browser renders its empty and selected states.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { Continuation, Opening, OpeningIndex, PositionStats } from '../../types';
import { playMoves, toEpd } from '../../lib/chess-utils';
import OpeningBrowser from '../OpeningBrowser';
import { PREFS_KEY } from './helpers';

// Explorer statistics without the network: whatever the test puts in `explorer.stats`.
const explorer = vi.hoisted(() => ({
  stats: null as PositionStats | null,
  loading: false,
  fens: [] as (string | null)[],
}));
vi.mock('../../lib/explorer', () => ({
  usePositionStats: (fen: string | null) => {
    explorer.fens.push(fen);
    return { stats: explorer.stats, loading: explorer.loading };
  },
}));
vi.mock('../../lib/settings', () => ({
  useExplorerSettings: () => [
    { source: 'masters', ratings: [1600, 1800, 2000], speeds: ['blitz', 'rapid'], minShare: 0.05, minGames: 20, maxPlies: 30 },
    () => {},
  ],
}));

const italianStats: PositionStats = {
  source: 'masters',
  total: 120_000,
  white: 48_000,
  draws: 36_000,
  black: 36_000,
  moves: [
    { uci: 'f8c5', san: 'Bc5', games: 70_000, white: 28_000, draws: 21_000, black: 21_000, share: 0.58, opening: { eco: 'C50', name: 'Italian Game: Giuoco Piano' } },
    { uci: 'g8f6', san: 'Nf6', games: 45_000, white: 18_000, draws: 13_500, black: 13_500, share: 0.375 },
    { uci: 'h7h6', san: 'h6', games: 5_000, white: 2_000, draws: 1_500, black: 1_500, share: 0.042 },
  ],
};

function op(id: string, eco: string, name: string, moves: string[]): Opening {
  const [family, variation] = name.split(/: (.*)/s);
  return { id, eco, name, family, variation: variation || undefined, moves, epd: toEpd(playMoves(moves).fen()) };
}

const openings = [
  op('c50', 'C50', 'Italian Game', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']),
  op('c50-gp', 'C50', 'Italian Game: Giuoco Piano', ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']),
  op('b20', 'B20', 'Sicilian Defense', ['e4', 'c5']),
];

const index: OpeningIndex = {
  openings,
  byId: new Map(openings.map((o) => [o.id, o])),
  byEpd: new Map(openings.map((o) => [o.epd, [o]])),
  search: (q, limit = 50) => openings.filter((o) => o.name.toLowerCase().includes(q.toLowerCase())).slice(0, limit),
  continuations: (epd): Continuation[] =>
    epd === openings[0].epd ? [{ san: 'Bc5', resultEpd: openings[1].epd, weight: 3 }, { san: 'h6', resultEpd: 'x', weight: 1 }] : [],
  nameFor: () => undefined,
};

function stubStorage(value: string | null) {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key === PREFS_KEY ? value : null),
    setItem: () => {},
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  explorer.stats = null;
  explorer.loading = false;
  explorer.fens = [];
});

describe('OpeningBrowser (SSR smoke)', () => {
  it('shows the welcome and the quick picks when nothing is selected', () => {
    stubStorage(null);
    const html = renderToString(<OpeningBrowser index={index} onTrain={() => {}} />);
    expect(html).toContain('Learn your openings');
    expect(html).toContain('Italian Game');
    expect(html).toContain('Sicilian Defense');
    expect(html).not.toContain('Start training');
  });

  it('restores the stored selection with its colour, explorer moves and train controls', () => {
    stubStorage(JSON.stringify({ id: 'c50', color: 'black', mode: 'explore' }));
    explorer.stats = italianStats;
    const html = renderToString(<OpeningBrowser index={index} onTrain={() => {}} />);
    expect(html).toContain('Start training');
    expect(html).toMatch(/aria-pressed="true"[^>]*><span class="ob-swatch is-black"/);
    expect(html).toMatch(/class="ob-mode" aria-pressed="true"[^>]*><span class="ob-mode-title">Explore</);
    expect(html).toContain('moves people actually play');
    expect(html).not.toContain('Book continuations');

    // Stats for the position shown on the board (the final one), with move numbers.
    expect(explorer.fens).toContain(playMoves(openings[0].moves).fen());
    expect(html).toContain('Masters');
    expect(html).toContain('120k games');
    expect(html).toMatch(/3…<\/span> (<!-- -->)?Bc5/);
    expect(html).toContain('Italian Game: Giuoco Piano');
    expect(html).toContain('70k');
    expect(html).toContain('58%');
  });

  it('makes only moves into a named opening clickable', () => {
    stubStorage(JSON.stringify({ id: 'c50' }));
    explorer.stats = italianStats;
    const html = renderToString(<OpeningBrowser index={index} onTrain={() => {}} />);
    const rows = html.match(/<button type="button" class="exs-row[^"]*"[^>]*>/g) ?? [];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('is-pickable');
    expect(rows[0]).toContain('title="Open C50 Italian Game: Giuoco Piano"');
    expect(rows[1]).not.toContain('is-pickable');
    expect(rows[1]).toContain('aria-disabled="true"');
    expect(rows[2]).not.toContain('is-pickable');
  });

  it('shows a loading skeleton until the first stats arrive', () => {
    stubStorage(JSON.stringify({ id: 'c50' }));
    explorer.loading = true;
    const html = renderToString(<OpeningBrowser index={index} onTrain={() => {}} />);
    expect(html).toContain('aria-busy="true"');
    expect(html.match(/class="exs-skel-row"/g)).toHaveLength(6);
  });

  it('ignores a stored id that is no longer in the index', () => {
    stubStorage(JSON.stringify({ id: 'gone', color: 'black' }));
    const html = renderToString(<OpeningBrowser index={index} onTrain={() => {}} />);
    expect(html).toContain('Learn your openings');
  });
});
