import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Chess } from 'chess.js';
import type { Opening, OpeningIndex } from '../../types';
import { toEpd } from '../../lib/chess-utils';
import { addMoveToRepertoire, createRepertoire, saveRepertoires } from '../../lib/repertoire';
import ReviewView from './ReviewView';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
}

function epdAfter(moves: string[]): string {
  const chess = new Chess();
  for (const m of moves) chess.move(m);
  return toEpd(chess.fen());
}

const emptyIndex: OpeningIndex = {
  openings: [],
  byId: new Map(),
  byEpd: new Map(),
  search: () => [],
  continuations: () => [],
  nameFor: () => undefined,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ReviewView smoke test', () => {
  it('renders summary strip, caught-up card, and 12-week heatmap when no cards are due', () => {
    const html = renderToString(<ReviewView index={emptyIndex} onOpenRepertoire={() => {}} />);

    expect(html).toContain('Spaced Repetition Review');
    expect(html).toContain('How it works');
    expect(html).toContain('Due today');
    expect(html).toContain('Total cards');
    expect(html).toContain('Mastered');
    expect(html).toContain('Streak');
    expect(html).toMatch(/>0<\/span><span class="rv-stat-unit"> days</);
    expect(html).toContain('No review cards yet');
    expect(html).toContain('Open Repertoire');
    expect(html).toContain('Progress Heatmap');

    const cellMatches = html.match(/role="gridcell"/g) ?? [];
    expect(cellMatches).toHaveLength(84);
  });

  it('syncs cards from repertoires on init and renders active review card details', () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    let rep = createRepertoire('Italian White', 'white');
    rep = addMoveToRepertoire(rep, epdAfter([]), 'e4')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4']), 'e5')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'e5']), 'Nf3')!.repertoire;
    saveRepertoires([rep]);

    const italian: Opening = {
      id: 'C40-kings-knight',
      eco: 'C40',
      name: "King's Knight Opening",
      family: "King's Knight Opening",
      moves: ['e4', 'e5', 'Nf3'],
      epd: epdAfter(['e4', 'e5', 'Nf3']),
    };

    const indexWithNames: OpeningIndex = {
      ...emptyIndex,
      nameFor: (moves) => (moves.length === 0 ? undefined : italian),
    };

    const html = renderToString(<ReviewView index={indexWithNames} onOpenRepertoire={() => {}} />);

    expect(html).toContain('Italian White');
    expect(html).toContain('C40');
    expect(html).toContain("King&#x27;s Knight Opening");
    expect(html).toContain('1. e4 e5');
    expect(html).toContain('Play your move as White.');
    expect(html).toContain('2 due');
    expect(html).toContain('Hint (H)');
    expect(html).not.toContain('All caught up!');
  });
});
