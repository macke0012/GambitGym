import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Chess } from 'chess.js';
import type { OpeningIndex } from '../../types';
import { toEpd } from '../../lib/chess-utils';
import { addMoveToRepertoire, createRepertoire } from '../../lib/repertoire';
import { extractRepertoireLines } from '../../lib/repertoire-builder';
import RepertoireTrainer from './RepertoireTrainer';

const emptyIndex: OpeningIndex = {
  openings: [],
  byId: new Map(),
  byEpd: new Map(),
  search: () => [],
  continuations: () => [],
  nameFor: () => undefined,
};

function epdAfter(moves: string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return toEpd(c.fen());
}

describe('RepertoireTrainer smoke test', () => {
  it('renders variation progress, board, and variation list', () => {
    let rep = createRepertoire('Sicilian White', 'white');
    rep = addMoveToRepertoire(rep, epdAfter([]), 'e4')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4']), 'c5')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'c5']), 'Nf3')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'c5', 'Nf3']), 'd6')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'c5', 'Nf3', 'd6']), 'd4')!.repertoire;

    const lines = extractRepertoireLines(rep, emptyIndex);
    const html = renderToString(
      <RepertoireTrainer index={emptyIndex} repertoire={rep} lines={lines} onExit={() => {}} />,
    );

    expect(html).toContain('Sicilian White');
    expect(html).toContain('variations mastered');
    expect(html).toContain('Hint (H)');
    expect(html).toContain('Restart line (R)');
    expect(html).toContain('Variations (');
  });
});
