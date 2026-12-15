import { describe, expect, it } from 'vitest';
import { RATING_BANDS, SPEEDS } from '../../types';
import {
  compactSourceLabel,
  formatCompact,
  formatShare,
  formatTotal,
  isLastSelected,
  movePrefix,
  ratingBandLabel,
  ratingsLabel,
  resultPercents,
  speedLabel,
  speedsLabel,
  statsSourceLabel,
  toggleChip,
  uciSquares,
} from './format';

describe('formatCompact', () => {
  it('keeps small counts whole', () => {
    expect(formatCompact(0)).toBe('0');
    expect(formatCompact(7)).toBe('7');
    expect(formatCompact(812)).toBe('812');
    expect(formatCompact(999)).toBe('999');
  });
  it('uses two significant digits by default', () => {
    expect(formatCompact(1000)).toBe('1k');
    expect(formatCompact(1234)).toBe('1.2k');
    expect(formatCompact(4_520)).toBe('4.5k');
    expect(formatCompact(45_123)).toBe('45k');
    expect(formatCompact(450_600)).toBe('451k');
    expect(formatCompact(1_234_567)).toBe('1.2M');
    expect(formatCompact(12_345_678)).toBe('12M');
  });
  it('rolls over to the next unit when rounding reaches 1000', () => {
    expect(formatCompact(999_600)).toBe('1M');
    expect(formatCompact(9_960)).toBe('10k');
  });
  it('takes more digits for totals', () => {
    expect(formatCompact(1_370_000, 3)).toBe('1.37M');
    expect(formatCompact(45_123, 3)).toBe('45.1k');
    expect(formatCompact(2_000_000, 3)).toBe('2M');
  });
  it('treats junk as zero', () => {
    expect(formatCompact(Number.NaN)).toBe('0');
    expect(formatCompact(-5)).toBe('0');
  });
});

describe('formatShare and totals', () => {
  it('formats shares', () => {
    expect(formatShare(0.38)).toBe('38%');
    expect(formatShare(0.1)).toBe('10%');
    expect(formatShare(0.0996)).toBe('10%');
    expect(formatShare(0.045)).toBe('4.5%');
    expect(formatShare(0.05)).toBe('5%');
    expect(formatShare(0.004)).toBe('0.4%');
    expect(formatShare(0.0004)).toBe('<0.1%');
    expect(formatShare(0)).toBe('0%');
    expect(formatShare(1)).toBe('100%');
  });
  it('names the unit by source', () => {
    expect(formatTotal(1_370_000, 'masters')).toBe('1.37M games');
    expect(formatTotal(1, 'lichess')).toBe('1 game');
    expect(formatTotal(12, 'book')).toBe('12 lines');
    expect(formatTotal(1, 'book')).toBe('1 line');
  });
});

describe('resultPercents', () => {
  it('adds up to 100', () => {
    expect(resultPercents(1, 1, 1)).toEqual([34, 33, 33]);
    expect(resultPercents(40, 30, 30)).toEqual([40, 30, 30]);
    const [w, d, b] = resultPercents(123, 456, 789);
    expect(w + d + b).toBe(100);
  });
  it('is all zero without games', () => {
    expect(resultPercents(0, 0, 0)).toEqual([0, 0, 0]);
  });
});

describe('moves', () => {
  it('numbers the move played from a position', () => {
    expect(movePrefix(0)).toBe('1.');
    expect(movePrefix(1)).toBe('1…');
    expect(movePrefix(4)).toBe('3.');
    expect(movePrefix(5)).toBe('3…');
  });
  it('reads squares from UCI', () => {
    expect(uciSquares('e2e4')).toEqual({ from: 'e2', to: 'e4' });
    expect(uciSquares('e7e8q')).toEqual({ from: 'e7', to: 'e8' });
    expect(uciSquares('e1g1')).toEqual({ from: 'e1', to: 'g1' });
    expect(uciSquares('')).toBeUndefined();
    expect(uciSquares('z9e4')).toBeUndefined();
  });
});

describe('rating labels', () => {
  it('labels single bands', () => {
    expect(ratingBandLabel(0)).toBe('<1000');
    expect(ratingBandLabel(1600)).toBe('1600');
    expect(ratingBandLabel(2500)).toBe('2500+');
  });
  it('joins consecutive bands into ranges', () => {
    expect(ratingsLabel([1600, 1800, 2000])).toBe('1600–2000');
    expect(ratingsLabel([2000, 1600, 1800])).toBe('1600–2000');
    expect(ratingsLabel([1600])).toBe('1600');
    expect(ratingsLabel([0])).toBe('<1000');
    expect(ratingsLabel([2500])).toBe('2500+');
    expect(ratingsLabel([2000, 2200, 2500])).toBe('2000+');
    expect(ratingsLabel([0, 1000, 1200])).toBe('0–1200');
  });
  it('lists separate runs', () => {
    expect(ratingsLabel([0, 1600, 1800, 2500])).toBe('<1000, 1600–1800, 2500+');
  });
  it('says so when every band is on', () => {
    expect(ratingsLabel(RATING_BANDS)).toBe('all ratings');
  });
});

describe('speed labels', () => {
  it('labels chips', () => {
    expect(SPEEDS.map(speedLabel)).toEqual(['UltraBullet', 'Bullet', 'Blitz', 'Rapid', 'Classical', 'Correspondence']);
  });
  it('lists speeds in canonical order, lower case', () => {
    expect(speedsLabel(['rapid', 'blitz'])).toBe('blitz, rapid');
    expect(speedsLabel(SPEEDS)).toBe('all speeds');
  });
});

describe('source labels', () => {
  const filters = { ratings: [1600, 1800, 2000] as const, speeds: ['blitz', 'rapid'] as const };
  it('labels stats by where they came from', () => {
    const f = { ratings: [...filters.ratings], speeds: [...filters.speeds] };
    expect(statsSourceLabel('masters', f)).toBe('Masters');
    expect(statsSourceLabel('book', f)).toBe('Book');
    expect(statsSourceLabel('lichess', f)).toBe('Lichess · 1600–2000 · blitz, rapid');
  });
  it('keeps the header button short', () => {
    expect(compactSourceLabel({ source: 'masters', ratings: [1600] })).toBe('Masters');
    expect(compactSourceLabel({ source: 'lichess', ratings: [1600, 1800, 2000] })).toBe('Lichess · 1600–2000');
  });
});

describe('toggleChip', () => {
  const order = ['a', 'b', 'c', 'd'];
  it('turns values on in canonical order', () => {
    expect(toggleChip(['c'], 'a', order)).toEqual(['a', 'c']);
    expect(toggleChip(['d', 'b'], 'c', order)).toEqual(['b', 'c', 'd']);
  });
  it('turns values off', () => {
    expect(toggleChip(['a', 'c'], 'a', order)).toEqual(['c']);
  });
  it('never empties the selection', () => {
    expect(toggleChip(['b'], 'b', order)).toEqual(['b']);
    expect(isLastSelected(['b'], 'b')).toBe(true);
    expect(isLastSelected(['a', 'b'], 'b')).toBe(false);
    expect(isLastSelected(['a'], 'b')).toBe(false);
  });
});
