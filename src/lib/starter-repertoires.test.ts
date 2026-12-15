import { describe, expect, it } from 'vitest';
import { createRepertoire, countRepertoireStats, findRepertoireGaps } from './repertoire';
import { extractRepertoireLines } from './repertoire-builder';
import { importPgnIntoRepertoire } from './repertoire-pgn';
import {
  STARTER_TEMPLATES,
  instantiateStarterRepertoire,
} from './starter-repertoires';

describe('starter repertoires', () => {
  it('includes 4 distinct curated templates covering both colors', () => {
    expect(STARTER_TEMPLATES).toHaveLength(4);
    const ids = new Set(STARTER_TEMPLATES.map((t) => t.id));
    expect(ids.size).toBe(4);
    expect(STARTER_TEMPLATES.filter((t) => t.color === 'white')).toHaveLength(2);
    expect(STARTER_TEMPLATES.filter((t) => t.color === 'black')).toHaveLength(2);
  });

  it.each(STARTER_TEMPLATES)(
    '$id parses cleanly with >= 10 moves, >= 2 lines, and helpful notes',
    (tpl) => {
      const base = createRepertoire(tpl.name, tpl.color);
      const { repertoire, result } = importPgnIntoRepertoire(base, tpl.pgn);

      expect(result.errors).toEqual([]);
      expect(result.addedMoves).toBeGreaterThanOrEqual(10);
      expect(result.addedNotes).toBeGreaterThanOrEqual(1);

      const lines = extractRepertoireLines(repertoire);
      expect(lines.length).toBeGreaterThanOrEqual(2);

      const stats = countRepertoireStats(repertoire);
      expect(stats.userMoves + stats.opponentMoves).toBeGreaterThanOrEqual(10);
      expect(stats.notes).toBeGreaterThanOrEqual(1);
      expect(findRepertoireGaps(repertoire)).toEqual([]);
    },
  );

  it('instantiates a fresh Repertoire by templateId and returns null for unknown ids', () => {
    expect(instantiateStarterRepertoire('does-not-exist')).toBeNull();

    for (const tpl of STARTER_TEMPLATES) {
      const rep = instantiateStarterRepertoire(tpl.id);
      expect(rep).not.toBeNull();
      expect(rep!.name).toBe(tpl.name);
      expect(rep!.color).toBe(tpl.color);
      expect(extractRepertoireLines(rep!).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('contains every specified main line and variation across all 4 starter templates', () => {
    const expectedPrefixes: Record<string, string[][]> = {
      'e4-aggressive': [
        ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'],
        ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Na5', 'Bb5+', 'c6', 'dxc6', 'bxc6', 'Be2'],
        ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'],
        ['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4', 'Nxd4'],
      ],
      'london-system': [
        ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'c5', 'c3', 'Nc6', 'Nd2'],
        ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'e6', 'Nf3', 'Bd6', 'Bg3'],
        ['d4', 'Nf6', 'Bf4', 'g6', 'e3', 'Bg7', 'Nf3', 'O-O', 'Be2', 'd6'],
      ],
      'caro-kann': [
        ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5', 'Ng3', 'Bg6'],
        ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5'],
        ['e4', 'c6', 'd4', 'd5', 'exd5', 'cxd5', 'Bd3', 'Nc6', 'c3', 'Nf6'],
      ],
      'queens-gambit-declined': [
        ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O', 'Nf3', 'h6'],
        ['d4', 'd5', 'c4', 'e6', 'Nf3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O'],
      ],
    };

    for (const [id, prefixes] of Object.entries(expectedPrefixes)) {
      const rep = instantiateStarterRepertoire(id)!;
      const lines = extractRepertoireLines(rep).map((l) => l.moves);
      for (const prefix of prefixes) {
        const matched = lines.some(
          (line) => prefix.length <= line.length && prefix.every((m, idx) => line[idx] === m),
        );
        expect(matched, `Expected ${id} to contain ${prefix.join(' ')}`).toBe(true);
      }
    }
  });
});
