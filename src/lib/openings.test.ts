import { beforeAll, describe, expect, it } from 'vitest';
import type { OpeningIndex } from '../types';
import { START_EPD, playMoves, toEpd } from './chess-utils';
import { loadOpenings, normalizeText, parseMoveQuery, pgnToSan, sanKey } from './openings';

let index: OpeningIndex;

beforeAll(async () => {
  index = await loadOpenings();
});

const startsWith = (moves: string[], prefix: string[]) =>
  prefix.length <= moves.length && prefix.every((m, i) => sanKey(moves[i]) === sanKey(m));

describe('helpers', () => {
  it('parses PGN move text', () => {
    expect(pgnToSan('1. e4 e5 2. Nf3 Nc6 3. Bc4')).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    expect(pgnToSan('1.d4 Nf6 2.c4 2...e6')).toEqual(['d4', 'Nf6', 'c4', 'e6']);
  });
  it('compares SAN without check marks', () => {
    expect(sanKey('Qh4#')).toBe('Qh4');
    expect(sanKey('Bb4+')).toBe('Bb4');
    expect(sanKey('0-0-0')).toBe('O-O-O');
  });
  it('normalizes text', () => {
    expect(normalizeText("Grünfeld Defense: Kádas, King's")).toBe('grunfeld defense kadas kings');
  });
  it('recognises move queries', () => {
    expect(parseMoveQuery('e4 e5 nf3')).toEqual(['e4', 'e5', 'nf3']);
    expect(parseMoveQuery('1. e4 c5 2. Nf3')).toEqual(['e4', 'c5', 'Nf3']);
    expect(parseMoveQuery('najdorf')).toBeNull();
  });
});

describe('opening list', () => {
  it('loads once and caches', async () => {
    expect(await loadOpenings()).toBe(index);
    expect(index.openings.length).toBeGreaterThan(3000);
  });

  it('has the Italian Game with ECO C50', () => {
    const italian = index.openings.find((o) => o.name === 'Italian Game');
    expect(italian).toBeDefined();
    expect(italian!.eco).toBe('C50');
    expect(italian!.family).toBe('Italian Game');
    expect(italian!.variation).toBeUndefined();
    expect(italian!.moves).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    expect(index.byId.get(italian!.id)).toBe(italian);
    expect(index.byEpd.get(italian!.epd)).toContain(italian);
  });

  it('splits family and variation on the first colon', () => {
    const giuoco = index.openings.find((o) => o.name === 'Italian Game: Giuoco Piano')!;
    expect(giuoco.id).toBe('C50-italian-game-giuoco-piano');
    expect(giuoco.family).toBe('Italian Game');
    expect(giuoco.variation).toBe('Giuoco Piano');
  });

  it('is sorted by ECO then move count, with unique ids', () => {
    for (let i = 1; i < index.openings.length; i++) {
      const a = index.openings[i - 1];
      const b = index.openings[i];
      expect(a.eco < b.eco || (a.eco === b.eco && a.moves.length <= b.moves.length)).toBe(true);
    }
    expect(new Set(index.openings.map((o) => o.id)).size).toBe(index.openings.length);
    expect(index.byId.size).toBe(index.openings.length);
    // Duplicate names get numeric suffixes.
    expect(index.openings.some((o) => /-\d+$/.test(o.id) && o.id.startsWith(`${o.eco}-`))).toBe(true);
  });

  it('stores positions that match a chess.js replay of every line', () => {
    for (const o of index.openings) {
      expect(toEpd(playMoves(o.moves).fen()), o.name).toBe(o.epd);
    }
  }, 30_000);
});

describe('continuations', () => {
  it('lists the main first moves from the start position, most popular first', () => {
    const conts = index.continuations(START_EPD);
    const sans = conts.map((c) => c.san);
    expect(sans).toEqual(expect.arrayContaining(['e4', 'd4', 'c4', 'Nf3']));
    expect(['e4', 'd4']).toContain(sans[0]);
    for (let i = 1; i < conts.length; i++) expect(conts[i - 1].weight).toBeGreaterThanOrEqual(conts[i].weight);
    const e4 = conts.find((c) => c.san === 'e4')!;
    expect(e4.resultEpd).toBe(toEpd(playMoves(['e4']).fen()));
    expect(e4.weight).toBe(index.openings.filter((o) => o.moves[0] === 'e4').length);
  });

  it('accepts a full FEN and returns [] for unknown positions', () => {
    expect(index.continuations(playMoves([]).fen()).length).toBeGreaterThan(0);
    expect(index.continuations('8/8/8/8/8/8/8/8 w - -')).toEqual([]);
  });

  it('merges transpositions (1.d4 Nf6 2.c4 e6 = 1.d4 e6 2.c4 Nf6)', () => {
    const a = ['d4', 'Nf6', 'c4', 'e6'];
    const b = ['d4', 'e6', 'c4', 'Nf6'];
    const epd = toEpd(playMoves(a).fen());
    expect(toEpd(playMoves(b).fen())).toBe(epd);

    const viaA = index.openings.filter((o) => o.moves.length > 4 && startsWith(o.moves, a));
    const viaB = index.openings.filter((o) => o.moves.length > 4 && startsWith(o.moves, b));
    expect(viaA.length).toBeGreaterThan(0);
    expect(viaB.length).toBeGreaterThan(0);

    // Both move orders reach the same node, which carries the continuations of both.
    const afterA = index.continuations(index.continuations(toEpd(playMoves(a.slice(0, 3)).fen())).find((c) => c.san === 'e6')!.resultEpd);
    const afterB = index.continuations(index.continuations(toEpd(playMoves(b.slice(0, 3)).fen())).find((c) => c.san === 'Nf6')!.resultEpd);
    expect(afterA).toEqual(afterB);
    const conts = index.continuations(epd);
    expect(afterA).toEqual(conts);
    for (const o of [...viaA, ...viaB]) {
      expect(conts.map((c) => c.san)).toContain(o.moves[4]);
    }
    // Weights count lines from both move orders.
    for (const c of conts) {
      const n = [...viaA, ...viaB].filter((o) => o.moves[4] === c.san).length;
      expect(c.weight, c.san).toBe(n);
    }
  });
});

describe('nameFor', () => {
  it('names the Italian Game', () => {
    const o = index.nameFor(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']);
    expect(o?.family).toBe('Italian Game');
    expect(o?.name).toBe('Italian Game: Giuoco Piano');
  });

  it('returns the deepest named position and stops cleanly when out of book', () => {
    expect(index.nameFor([])).toBeUndefined();
    expect(index.nameFor(['Zz9'])).toBeUndefined();
    const italian = index.nameFor(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    expect(italian?.name).toBe('Italian Game');
    // An unknown move ends the walk; later moves are ignored even if they would be book elsewhere.
    expect(index.nameFor(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Kf8'])).toBe(italian);
    expect(index.nameFor(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Zz9', 'Bc5'])).toBe(italian);
    // In book but unnamed positions fall back to the last named one.
    const named = index.nameFor(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Qd2', 'Qd7', 'Kd1']);
    expect(named?.name.startsWith('Sicilian Defense: Najdorf Variation')).toBe(true);
  });

  it('tolerates check/mate suffixes either way', () => {
    const mate = index.nameFor(['f3', 'e5', 'g4', 'Qh4']);
    expect(mate?.name).toBe("Barnes Opening: Fool's Mate");
    expect(index.nameFor(['f3', 'e5', 'g4', 'Qh4#'])).toBe(mate);
    const greco = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd4', 'exd4', 'cxd4', 'Bb4', 'Nc3'];
    expect(index.nameFor(greco)?.moves.length).toBe(13);
  });

  it('names every opening by its own line', () => {
    for (const o of index.openings) expect(index.nameFor(o.moves)?.epd).toBe(o.epd);
  });
});

describe('search', () => {
  it('returns nothing for an empty query', () => {
    expect(index.search('')).toEqual([]);
    expect(index.search('   ')).toEqual([]);
  });

  it('finds the Najdorf', () => {
    const r = index.search('najdorf');
    expect(r[0].name).toBe('Sicilian Defense: Najdorf Variation');
    expect(r.every((o) => o.name.includes('Najdorf'))).toBe(true);
  });

  it('matches exact ECO codes', () => {
    const r = index.search('B90');
    expect(r.length).toBeGreaterThan(1);
    expect(r.every((o) => o.eco === 'B90')).toBe(true);
    expect(r[0].name).toBe('Sicilian Defense: Najdorf Variation');
  });

  it('matches move text from the start of a line', () => {
    const r = index.search('e4 c5');
    expect(r[0].name).toBe('Sicilian Defense');
    expect(r.every((o) => o.moves[0] === 'e4' && o.moves[1] === 'c5')).toBe(true);
    const ruy = index.search('1. e4 e5 2. nf3 nc6 3. bb5', 5);
    expect(ruy).toHaveLength(5);
    expect(ruy[0].name).toBe('Ruy Lopez');
  });

  it('is accent-insensitive', () => {
    expect(index.search('grunfeld')[0].name).toBe('Grünfeld Defense');
    expect(index.search('Grünfeld')[0].name).toBe('Grünfeld Defense');
  });

  it('ranks exact names first and respects the limit', () => {
    expect(index.search('sicilian defense')[0].name).toBe('Sicilian Defense');
    expect(index.search('italian', 3)).toHaveLength(3);
    expect(index.search('italian')[0].name).toBe('Italian Game');
    expect(index.search('kings gambit accepted')[0].name).toBe("King's Gambit Accepted");
    expect(index.search('sicilian').length).toBe(50);
  });
});
