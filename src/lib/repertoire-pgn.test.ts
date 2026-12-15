import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { START_EPD, START_FEN, toEpd } from './chess-utils';
import { addMoveToRepertoire, createRepertoire, setPositionNote } from './repertoire';
import { exportRepertoirePgn, importPgnIntoRepertoire } from './repertoire-pgn';

function epdAfter(moves: string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return toEpd(c.fen());
}

describe('repertoire PGN import/export', () => {
  it('exports and re-imports variations and position notes', () => {
    let rep = createRepertoire('1. e4 Repertoire', 'white');
    rep = addMoveToRepertoire(rep, START_FEN, 'e4')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4']), 'e5')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4']), 'c5')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'e5']), 'Nf3')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['e4', 'c5']), 'Nf3')!.repertoire;
    rep = setPositionNote(rep, epdAfter(['e4', 'c5', 'Nf3']), 'Open Sicilian');

    const pgn = exportRepertoirePgn(rep);
    expect(pgn).toContain('[Event "1. e4 Repertoire"]');
    expect(pgn).toContain('1. e4 e5 (1... c5 2. Nf3 {Open Sicilian}) 2. Nf3');

    const fresh = createRepertoire('Imported', 'white');
    const { repertoire: imported, result } = importPgnIntoRepertoire(fresh, pgn);
    expect(result.errors).toEqual([]);
    expect(result.addedMoves).toBe(5);
    expect(result.addedNotes).toBe(1);
    expect(imported.nodes[START_EPD]?.moves.map((m) => m.san)).toEqual(['e4']);
    expect(imported.nodes[epdAfter(['e4'])]?.moves.map((m) => m.san)).toEqual(['e5', 'c5']);
    expect(imported.nodes[epdAfter(['e4', 'c5', 'Nf3'])]?.note).toBe('Open Sicilian');
  });

  it('imports PGN with NAGs, annotations, and nested variations', () => {
    const pgn = `
[Event "Sicilian"]
1. e4! c5 2. Nf3 d6 (2... Nc6 3. d4 cxd4 4. Nxd4) 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 {Najdorf!} *
`;
    const rep = createRepertoire('White', 'white');
    const { repertoire, result } = importPgnIntoRepertoire(rep, pgn);
    expect(result.errors).toEqual([]);
    expect(repertoire.nodes[epdAfter(['e4', 'c5', 'Nf3'])]?.moves.map((m) => m.san)).toEqual(['d6', 'Nc6']);
    expect(
      repertoire.nodes[epdAfter(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'])]?.note,
    ).toBe('Najdorf!');
  });
});
