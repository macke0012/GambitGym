// Server-render smoke test (no DOM needed) for the stats table's states.
import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { MoveStat, PositionStats } from '../../types';
import ExplorerStats from './ExplorerStats';

vi.mock('../../lib/settings', () => ({
  useExplorerSettings: () => [
    { source: 'lichess', ratings: [1600, 1800, 2000], speeds: ['blitz', 'rapid'], minShare: 0.05, minGames: 20, maxPlies: 30 },
    () => {},
  ],
}));

const SANS = ['e4', 'd4', 'Nf3', 'c4', 'g3', 'b3', 'f4', 'Nc3', 'b4', 'e3', 'd3', 'a3'];
const UCIS = ['e2e4', 'd2d4', 'g1f3', 'c2c4', 'g2g3', 'b2b3', 'f2f4', 'b1c3', 'b2b4', 'e2e3', 'd2d3', 'a2a3'];

function move(i: number, extra: Partial<MoveStat> = {}): MoveStat {
  const games = 1_000_000 / (i + 1);
  return {
    uci: UCIS[i],
    san: SANS[i],
    games,
    white: games * 0.4,
    draws: games * 0.3,
    black: games * 0.3,
    share: 0.5 / (i + 1),
    ...extra,
  };
}

const start: PositionStats = {
  source: 'lichess',
  notice: 'Rate limited by Lichess; numbers may be a minute old',
  total: 1_370_000,
  white: 548_000,
  draws: 411_000,
  black: 411_000,
  moves: SANS.map((_, i) => move(i, i === 0 ? { opening: { eco: 'B00', name: "King's Pawn Game" } } : {})),
};

const rows = (html: string) => html.match(/class="exs-row[^"]*"/g) ?? [];

describe('ExplorerStats (SSR smoke)', () => {
  it('shows skeleton rows before any stats', () => {
    const html = renderToString(<ExplorerStats stats={null} loading={false} ply={0} />);
    expect(html).toContain('aria-busy="true"');
    expect(html.match(/class="exs-skel-row"/g)).toHaveLength(6);
    expect(html).toContain('Lichess · 1600–2000 · blitz, rapid');
  });

  it('shows the source, total, notice and the top 8 moves', () => {
    const html = renderToString(<ExplorerStats stats={start} loading={false} ply={0} />);
    expect(html).toContain('Lichess · 1600–2000 · blitz, rapid');
    expect(html).toContain('1.37M games');
    expect(html).toContain('Rate limited by Lichess');
    expect(rows(html)).toHaveLength(8);
    expect(html).toContain('Show all 12');
    expect(html).toMatch(/1\.<\/span> (<!-- -->)?e4/);
    expect(html).toContain('1M'); // e4's games
    expect(html).toContain('500k'); // d4's games
    expect(html).toContain('50%'); // e4's share
    expect(html).toContain("King&#x27;s Pawn Game");
    // Results bar: 40 / 30 / 30, all wide enough to print their number.
    expect(html).toMatch(/class="exs-seg is-w" style="flex-basis:40%">40</);
    expect(html).toMatch(/class="exs-seg is-b" style="flex-basis:30%">30</);
  });

  it('numbers Black moves with an ellipsis', () => {
    const html = renderToString(<ExplorerStats stats={start} loading={false} ply={5} />);
    expect(html).toMatch(/3…<\/span> (<!-- -->)?e4/);
  });

  it('says when a database has no games', () => {
    const empty: PositionStats = { source: 'masters', total: 0, white: 0, draws: 0, black: 0, moves: [] };
    const html = renderToString(<ExplorerStats stats={empty} loading={false} ply={30} />);
    expect(html).toContain('No games in this database');
    expect(html).toContain('Masters');
    expect(rows(html)).toHaveLength(0);
  });

  it('hides the results bar for book stats', () => {
    const book: PositionStats = {
      source: 'book',
      total: 12,
      white: 0,
      draws: 0,
      black: 0,
      moves: [
        { uci: 'f8c5', san: 'Bc5', games: 9, white: 0, draws: 0, black: 0, share: 0.75, opening: { eco: 'C50', name: 'Giuoco Piano' } },
        { uci: 'g8f6', san: 'Nf6', games: 3, white: 0, draws: 0, black: 0, share: 0.25 },
      ],
    };
    const html = renderToString(<ExplorerStats stats={book} loading={false} ply={5} />);
    expect(html).toContain('Book');
    expect(html).toContain('12 lines');
    expect(html).not.toContain('exs-bar');
    expect(html).toContain('Giuoco Piano');
  });

  it('marks only pickable rows as clickable', () => {
    const html = renderToString(
      <ExplorerStats
        stats={start}
        loading={false}
        ply={0}
        onPick={() => {}}
        pickHint={(m) => (m.san === 'e4' ? 'Open B00 King’s Pawn Game' : undefined)}
      />,
    );
    const r = rows(html);
    expect(r[0]).toContain('is-pickable');
    expect(r.slice(1).some((row) => row.includes('is-pickable'))).toBe(false);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(7);
  });

  it('dims nothing and stays a skeleton while the first request is in flight', () => {
    const html = renderToString(<ExplorerStats stats={start} loading ply={0} />);
    expect(html).not.toContain('is-stale');
    expect(html).toContain('exs-skel-row');
  });
});
