import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { Repertoire } from '../../types';
import { START_EPD } from '../../lib/chess-utils';
import { addMoveToRepertoire, createRepertoire, setPositionNote } from '../../lib/repertoire';
import MoveTree from './MoveTree';

function buildSampleRepertoire(): { rep: Repertoire; epdAfterE4: string; epdAfterE5: string } {
  let rep = createRepertoire('Italian White', 'white');
  const m1 = addMoveToRepertoire(rep, START_EPD, 'e4')!;
  rep = m1.repertoire;
  const epdAfterE4 = m1.move.resultEpd;

  const m2 = addMoveToRepertoire(rep, epdAfterE4, 'e5')!;
  rep = m2.repertoire;
  const epdAfterE5 = m2.move.resultEpd;

  // Add a second Black reply (1... c5) with no White response -> triggers '?' gap badge
  const m2b = addMoveToRepertoire(rep, epdAfterE4, 'c5')!;
  rep = m2b.repertoire;

  const m3 = addMoveToRepertoire(rep, epdAfterE5, 'Nf3')!;
  rep = m3.repertoire;

  rep = setPositionNote(rep, epdAfterE5, 'Main classical reply');
  return { rep, epdAfterE4, epdAfterE5 };
}

describe('MoveTree smoke test', () => {
  it('renders empty state when repertoire has 0 moves from START_EPD', () => {
    const emptyRep = createRepertoire('Empty', 'white');
    const html = renderToString(
      <MoveTree repertoire={emptyRep} currentMoves={[]} onSelectPath={() => {}} />,
    );
    expect(html).toContain('No moves in this repertoire yet');
  });

  it('renders move numbers, branches, collapse toggle, gap badge, note indicator, and current highlight', () => {
    const { rep } = buildSampleRepertoire();
    const html = renderToString(
      <MoveTree repertoire={rep} currentMoves={['e4', 'e5']} onSelectPath={() => {}} />,
    );

    expect(html).toContain('1.');
    expect(html).toContain('e4');
    expect(html).toContain('1…');
    expect(html).toContain('e5');
    expect(html).toContain('c5');
    expect(html).toContain('2.');
    expect(html).toContain('Nf3');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('title="Unanswered position"');
    expect(html).toContain('aria-label="Position note"');
    expect(html).toContain('rep-tree-move current');
    expect(html).toContain('aria-current="true"');
  });

  it('handles cycles in repertoire.nodes without looping', () => {
    const base = createRepertoire('Cycle Test', 'white');
    const first = addMoveToRepertoire(base, START_EPD, 'e4')!;
    const cycleRep: Repertoire = {
      ...first.repertoire,
      nodes: {
        ...first.repertoire.nodes,
        [first.move.resultEpd]: {
          moves: [
            {
              san: 'e5',
              uci: 'e7e5',
              resultEpd: START_EPD,
              addedAt: Date.now(),
            },
          ],
        },
      },
    };

    const html = renderToString(
      <MoveTree repertoire={cycleRep} currentMoves={[]} onSelectPath={() => {}} />,
    );
    expect(html).toContain('e4');
    expect(html).not.toContain('e5');
  });
});
