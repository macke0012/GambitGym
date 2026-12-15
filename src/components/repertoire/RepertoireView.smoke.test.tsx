import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { OpeningIndex } from '../../types';
import RepertoireView from './RepertoireView';

vi.mock('../../lib/explorer', () => ({
  usePositionStats: () => ({ stats: null, loading: true }),
}));

vi.mock('../../lib/settings', () => ({
  useExplorerSettings: () => [
    { source: 'masters', ratings: [1600, 1800, 2000], speeds: ['blitz', 'rapid'], minShare: 0.05, minGames: 20, maxPlies: 30 },
    () => {},
  ],
}));

const emptyIndex: OpeningIndex = {
  openings: [],
  byId: new Map(),
  byEpd: new Map(),
  search: () => [],
  continuations: () => [],
  nameFor: () => undefined,
};

describe('RepertoireView smoke test', () => {
  it('renders repertoire toolbar, board, note box, and tabs', () => {
    const html = renderToString(<RepertoireView index={emptyIndex} />);
    expect(html).toContain('White Repertoire');
    expect(html).toContain('Import / Export PGN');
    expect(html).toContain('Position note');
    expect(html).toMatch(/Gaps \(.*1.*\)/);
    expect(html).toContain('Auto-add popular replies');
  });
});
