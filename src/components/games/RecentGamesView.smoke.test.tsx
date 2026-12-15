import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { OpeningIndex } from '../../types';
import RecentGamesView from './RecentGamesView';

vi.mock('../../lib/lichess-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/lichess-auth')>();
  return {
    ...actual,
    useLichessAuth: () => null,
  };
});

const emptyIndex: OpeningIndex = {
  openings: [],
  byId: new Map(),
  byEpd: new Map(),
  search: () => [],
  continuations: () => [],
  nameFor: () => undefined,
};

describe('RecentGamesView smoke test', () => {
  it('renders platform selector, username input, and load button', () => {
    const html = renderToString(
      <RecentGamesView index={emptyIndex} onTrain={() => {}} onRepVariations={() => {}} />,
    );
    expect(html).toContain('Lichess');
    expect(html).toContain('Chess.com');
    expect(html).toContain('Load last games');
    expect(html).toContain('Paste PGN');
    expect(html).toContain('Check your recent games');
  });
});
