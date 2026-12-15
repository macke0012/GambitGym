import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { Opening, OpeningIndex } from '../../types';
import EvalBar from './EvalBar';
import EnginePlayView from './EnginePlayView';

const ITALIAN_GAME: Opening = {
  id: 'C50-italian-game',
  eco: 'C50',
  name: 'Italian Game',
  family: 'Italian Game',
  moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'],
  epd: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq -',
};

const mockIndex: OpeningIndex = {
  openings: [ITALIAN_GAME],
  byId: new Map([[ITALIAN_GAME.id, ITALIAN_GAME]]),
  byEpd: new Map([[ITALIAN_GAME.epd, [ITALIAN_GAME]]]),
  search: () => [ITALIAN_GAME],
  continuations: () => [],
  nameFor: (moves) => (moves.length >= 5 ? ITALIAN_GAME : undefined),
};

describe('EvalBar smoke test', () => {
  it('renders formatted eval and flips orientation class for black', () => {
    const whiteHtml = renderToString(
      <EvalBar
        eval={{ cp: 140, mate: null, depth: 12, bestMoveUci: 'e2e4', pvUci: ['e2e4'] }}
        orientation="white"
      />,
    );
    expect(whiteHtml).toContain('+1.4');
    expect(whiteHtml).toContain('is-white');

    const blackHtml = renderToString(
      <EvalBar
        eval={{ cp: null, mate: -2, depth: 12, bestMoveUci: 'e7e5', pvUci: ['e7e5'] }}
        orientation="black"
        analyzing
      />,
    );
    expect(blackHtml).toContain('-M2');
    expect(blackHtml).toContain('is-black');
    expect(blackHtml).toContain('is-analyzing');
  });
});

describe('EnginePlayView smoke test', () => {
  it('renders Play vs Stockfish controls, skill levels, opening name, and EvalBar during SSR', () => {
    const html = renderToString(
      <EnginePlayView
        index={mockIndex}
        initialMoves={['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']}
        initialColor="white"
        initialMode="play"
        onExit={() => {}}
      />,
    );

    expect(html).toContain('Play vs Stockfish');
    expect(html).toContain('Punish the Mistake');
    expect(html).toContain('Italian Game');
    expect(html).toContain('C50');
    expect(html).toContain('1 (Beginner)');
    expect(html).toContain('20 (Max)');
    expect(html).toContain('Flip');
    expect(html).toContain('Undo');
    expect(html).toContain('Reset');
    expect(html).toContain('Back');
    expect(html).toContain('Engine evaluation');
  });

  it('renders Punish the Mistake mode cleanly during SSR without spawning a Worker', () => {
    const workerSpy = vi.fn();
    vi.stubGlobal('Worker', workerSpy);
    try {
      const html = renderToString(
        <EnginePlayView
          index={mockIndex}
          initialColor="black"
          initialMode="punish"
        />,
      );

      expect(workerSpy).not.toHaveBeenCalled();
      expect(html).toContain('Punish the Mistake');
      expect(html).toContain('Starting position');
      expect(html).toContain('You: Black');
      expect(html).toContain('Skill 20');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
