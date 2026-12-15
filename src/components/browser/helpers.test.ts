import { describe, expect, it } from 'vitest';
import type { Opening, OpeningIndex } from '../../types';
import { playMoves, toEpd } from '../../lib/chess-utils';
import {
  buildPreviewLine,
  defaultColorFor,
  formatEcoRange,
  formatLineMoves,
  groupByFamily,
  moveLabel,
  moveSquares,
  openingAfterMove,
  parsePrefs,
  playFrom,
  pickContinuationTarget,
  pickRootLine,
  resolveQuickPicks,
} from './helpers';

let seq = 0;
function op(eco: string, name: string, moves: string): Opening {
  const [family, variation] = name.split(/: (.*)/s);
  return {
    id: `${eco}-${++seq}`,
    eco,
    name,
    family,
    variation: variation || undefined,
    moves: moves.split(' ').filter(Boolean),
    epd: '',
  };
}

const italian = op('C50', 'Italian Game', 'e4 e5 Nf3 Nc6 Bc4');
const giuoco = op('C50', 'Italian Game: Giuoco Piano', 'e4 e5 Nf3 Nc6 Bc4 Bc5');
const twoKnights = op('C55', 'Italian Game: Two Knights Defense', 'e4 e5 Nf3 Nc6 Bc4 Nf6');
const evans = op('C51', 'Italian Game: Evans Gambit', 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4');
const french = op('C00', 'French Defense', 'e4 e6');
const french2 = op('C00', 'French Defense', 'e4 e6 d4 d5');
const sicilian = op('B20', 'Sicilian Defense', 'e4 c5');
const najdorf = op('B90', 'Sicilian Defense: Najdorf Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6');
const qpgA = op('A40', "Queen's Pawn Game", 'd4');
const qpgD = op('D00', "Queen's Pawn Game: Mason Attack", 'd4 d5 Bf4');
const qpgLondon = op('D02', "Queen's Pawn Game: London System", 'd4 d5 Nf3 Nf6 Bf4');
const ALL = [italian, giuoco, twoKnights, evans, french, french2, sicilian, najdorf, qpgA, qpgD, qpgLondon];

function fakeIndex(openings: Opening[], searchLimitOverride?: number): Pick<OpeningIndex, 'search' | 'openings'> {
  return {
    openings,
    search(query, limit = 50) {
      const q = query.toLowerCase();
      return openings.filter((o) => o.name.toLowerCase().includes(q)).slice(0, searchLimitOverride ?? limit);
    },
  };
}

describe('groupByFamily', () => {
  const groups = groupByFamily(ALL);

  it('groups by volume and family, families in ECO order', () => {
    expect(groups.C.map((g) => g.family)).toEqual(['French Defense', 'Italian Game']);
    expect(groups.B.map((g) => g.family)).toEqual(['Sicilian Defense']);
    expect(groups.E).toEqual([]);
  });

  it('puts root lines first, then by move count', () => {
    const group = groups.C.find((g) => g.family === 'Italian Game')!;
    expect(group.openings.map((o) => o.name)).toEqual([
      'Italian Game',
      'Italian Game: Giuoco Piano',
      'Italian Game: Two Knights Defense',
      'Italian Game: Evans Gambit',
    ]);
    expect([group.ecoMin, group.ecoMax]).toEqual(['C50', 'C55']);
  });

  it('lists a family spanning two volumes in both, with only that volume’s lines', () => {
    expect(groups.A.find((g) => g.family === "Queen's Pawn Game")?.openings).toEqual([qpgA]);
    expect(groups.D.find((g) => g.family === "Queen's Pawn Game")?.openings).toEqual([qpgD, qpgLondon]);
  });
});

describe('defaultColorFor', () => {
  it('plays Black for defences and counter-gambits', () => {
    expect(defaultColorFor(sicilian)).toBe('black');
    expect(defaultColorFor({ name: 'Scandinavian Defence' })).toBe('black');
    expect(defaultColorFor({ name: "Queen's Gambit Declined: Albin Countergambit" })).toBe('black');
  });
  it('plays White otherwise', () => {
    expect(defaultColorFor(italian)).toBe('white');
    expect(defaultColorFor(qpgLondon)).toBe('white');
  });
});

describe('quick picks', () => {
  it('prefers the shortest exact name match', () => {
    expect(pickRootLine([french2, french], 'French Defense')).toBe(french);
  });
  it('falls back to a family, then a variation, match', () => {
    expect(pickRootLine([najdorf], 'Sicilian Defense')).toBe(najdorf);
    expect(pickRootLine([qpgLondon], 'London System')).toBe(qpgLondon);
    expect(pickRootLine([italian], 'Ruy Lopez')).toBeUndefined();
  });
  it('resolves labels via search, drops the missing ones', () => {
    const picks = resolveQuickPicks(fakeIndex(ALL), ['Italian Game', 'Ruy Lopez', 'London System']);
    expect(picks).toEqual([
      { label: 'Italian Game', opening: italian },
      { label: 'London System', opening: qpgLondon },
    ]);
  });
  it('still finds the root when search ranks it past the limit', () => {
    const picks = resolveQuickPicks(fakeIndex([najdorf, sicilian], 1), ['Sicilian Defense']);
    expect(picks[0].opening).toBe(sicilian);
  });
});

describe('pickContinuationTarget', () => {
  it('prefers the line that extends the current one', () => {
    const transposed = op('C50', 'Italian Game: Giuoco Piano', 'e4 e5 Bc4 Bc5 Nf3 Nc6');
    expect(pickContinuationTarget([transposed, giuoco], italian.moves, 'Bc5')).toBe(giuoco);
  });
  it('falls back to the shortest, or undefined', () => {
    const long = op('C50', 'X', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6');
    const short = op('C50', 'Y', 'e4 e5 Bc4 Bc5 Nf3 Nc6');
    expect(pickContinuationTarget([long, short], ['d4'], 'd5')).toBe(short);
    expect(pickContinuationTarget(undefined, [], 'e4')).toBeUndefined();
    expect(pickContinuationTarget([], [], 'e4')).toBeUndefined();
  });
});

describe('parsePrefs', () => {
  const has = (id: string) => id === 'known';
  it('keeps valid values', () => {
    expect(parsePrefs('{"id":"known","color":"black","mode":"explore"}', has)).toEqual({
      id: 'known',
      color: 'black',
      mode: 'explore',
    });
  });
  it('drops unknown ids and malformed values', () => {
    expect(parsePrefs('{"id":"gone","color":"red","mode":1}', has)).toEqual({});
    expect(parsePrefs('not json', has)).toEqual({});
    expect(parsePrefs('null', has)).toEqual({});
    expect(parsePrefs(null, has)).toEqual({});
  });
});

describe('preview line', () => {
  it('records each position and move squares', () => {
    const line = buildPreviewLine(['e4', 'e5', 'Nf3']);
    expect(line.fens).toHaveLength(4);
    expect(line.moves.map((m) => `${m.from}${m.to}`)).toEqual(['e2e4', 'e7e5', 'g1f3']);
    expect(line.fens[3].split(' ')[1]).toBe('b');
  });
  it('stops at an illegal move', () => {
    const line = buildPreviewLine(['e4', 'Ke2', 'e5', 'Qh5']);
    expect(line.moves.map((m) => m.san)).toEqual(['e4']);
  });
  it('finds move squares from a position', () => {
    const fen = buildPreviewLine(['e4']).fens[1];
    expect(moveSquares(fen, 'c5')).toEqual({ from: 'c7', to: 'c5' });
    expect(moveSquares(fen, 'e4')).toBeUndefined();
  });
});

describe('labels', () => {
  it('numbers moves', () => {
    expect(moveLabel(0, 'e4')).toBe('1. e4');
    expect(moveLabel(1, 'c5')).toBe('1… c5');
    expect(moveLabel(10, 'Be2')).toBe('6. Be2');
  });
  it('formats ECO ranges', () => {
    expect(formatEcoRange('C50', 'C50')).toBe('C50');
    expect(formatEcoRange('B20', 'B99')).toBe('B20–B99');
  });
});

describe('moves from the shown position', () => {
  const withEpd = (o: Opening): Opening => ({ ...o, epd: toEpd(playMoves(o.moves).fen()) });
  const books = [italian, giuoco, twoKnights].map(withEpd);
  const byEpd = new Map<string, Opening[]>();
  for (const o of books) byEpd.set(o.epd, [...(byEpd.get(o.epd) ?? []), o]);
  const italianFen = playMoves(italian.moves).fen();

  it('plays a move and normalises its SAN', () => {
    expect(playFrom(italianFen, 'Bc5')).toEqual({ san: 'Bc5', epd: books[1].epd });
    expect(playFrom(italianFen, 'Bf8c5')?.san).toBe('Bc5');
    expect(playFrom(italianFen, 'Ke2')).toBeUndefined();
  });

  it('finds the named opening a move leads to', () => {
    expect(openingAfterMove({ byEpd }, italianFen, italian.moves, 'Bc5')?.id).toBe(books[1].id);
    expect(openingAfterMove({ byEpd }, italianFen, italian.moves, 'Nf6')?.id).toBe(books[2].id);
    expect(openingAfterMove({ byEpd }, italianFen, italian.moves, 'h6')).toBeUndefined();
    expect(openingAfterMove({ byEpd }, italianFen, italian.moves, 'Qxh7')).toBeUndefined();
  });
});

describe('formatLineMoves', () => {
  const french = ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6', 'e5', 'Nfd7', 'f4', 'c5'];

  it('numbers the moves from where the line leaves the opening', () => {
    expect(formatLineMoves(french, 6)).toBe('4.e5 Nfd7 5.f4 c5');
  });

  it('marks a line that starts with a Black move', () => {
    expect(formatLineMoves(french, 7)).toBe('4…Nfd7 5.f4 c5');
  });

  it('is empty when nothing follows the opening', () => {
    expect(formatLineMoves(french, french.length)).toBe('');
  });
});
