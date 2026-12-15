// Pure formatting and selection helpers for the explorer UI (no React, so they are easy to test).
import { RATING_BANDS, SPEEDS } from '../../types';
import type { ExplorerSettings, PositionStats, RatingBand, Speed } from '../../types';

// ---------------------------------------------------------------------------
// Numbers

const UNITS: readonly [number, string][] = [
  [1e3, 'k'],
  [1e6, 'M'],
  [1e9, 'B'],
];

/**
 * Compact count with `digits` significant digits once it passes 1000: 812, 4.5k, 45k, 1.2M (digits 2);
 * 1.37M, 45.1k (digits 3). Trailing zeros are dropped ("1M", not "1.0M").
 */
export function formatCompact(n: number, digits = 2): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1000) return String(Math.round(n));
  for (const [size, suffix] of UNITS) {
    const value = n / size;
    const decimals = value >= 100 ? 0 : value >= 10 ? Math.max(0, digits - 2) : Math.max(0, digits - 1);
    const rounded = Number(value.toFixed(decimals));
    if (rounded < 1000 || suffix === 'B') return `${rounded}${suffix}`;
  }
  return String(n); // unreachable
}

/** A share (0..1) as a percentage: "38%", "4.5%", "0.4%", "<0.1%". */
export function formatShare(share: number): string {
  if (!Number.isFinite(share) || share <= 0) return '0%';
  const pct = share * 100;
  if (pct < 0.1) return '<0.1%';
  if (pct >= 9.95) return `${Math.round(pct)}%`;
  return `${Number(pct.toFixed(1))}%`;
}

/** "1.37M games", "1 game"; for book stats the count is named lines: "12 lines". */
export function formatTotal(total: number, source: PositionStats['source']): string {
  const unit = source === 'book' ? 'line' : 'game';
  return `${formatCompact(total, 3)} ${unit}${total === 1 ? '' : 's'}`;
}

/** White / draw / black as whole percentages that add up to 100 (largest remainder). All zero for no games. */
export function resultPercents(white: number, draws: number, black: number): [number, number, number] {
  const total = white + draws + black;
  if (!(total > 0)) return [0, 0, 0];
  const exact = [white, draws, black].map((n) => (n / total) * 100);
  const floors = exact.map(Math.floor);
  let missing = 100 - floors.reduce((a, b) => a + b, 0);
  const byRemainder = [0, 1, 2].sort((a, b) => exact[b] - floors[b] - (exact[a] - floors[a]) || a - b);
  for (const i of byRemainder) {
    if (missing <= 0) break;
    floors[i] += 1;
    missing -= 1;
  }
  return floors as [number, number, number];
}

// ---------------------------------------------------------------------------
// Moves

/** Move-number prefix for the move played from a position reached after `ply` plies: "3." or "3…". */
export function movePrefix(ply: number): string {
  const number = Math.floor(ply / 2) + 1;
  return ply % 2 === 0 ? `${number}.` : `${number}…`;
}

/** From/to squares of a UCI move ("e2e4", "e7e8q"). */
export function uciSquares(uci: string): { from: string; to: string } | undefined {
  const m = /^([a-h][1-8])([a-h][1-8])[qrbn]?$/.exec(uci);
  return m ? { from: m[1], to: m[2] } : undefined;
}

// ---------------------------------------------------------------------------
// Explorer settings labels

/** Rating band chip label: 0 → "<1000", 2500 → "2500+", else the number. */
export function ratingBandLabel(band: RatingBand): string {
  if (band === 0) return '<1000';
  if (band === 2500) return '2500+';
  return String(band);
}

/**
 * Selected rating bands in short form. Bands are labelled by where they start, as on Lichess:
 * [1600, 1800, 2000] → "1600–2000"; runs reaching the top band end in "+" ("2000+"); gaps give several
 * runs ("<1000, 1600–1800"); every band → "all ratings".
 */
export function ratingsLabel(ratings: readonly RatingBand[]): string {
  const selected = RATING_BANDS.map((band) => ratings.includes(band));
  if (selected.every(Boolean)) return 'all ratings';
  const runs: string[] = [];
  for (let i = 0; i < RATING_BANDS.length; i++) {
    if (!selected[i]) continue;
    let j = i;
    while (j + 1 < RATING_BANDS.length && selected[j + 1]) j++;
    const first = RATING_BANDS[i];
    const last = RATING_BANDS[j];
    if (i === j) runs.push(ratingBandLabel(first));
    else if (last === 2500) runs.push(`${first}+`);
    else runs.push(`${first}–${last}`);
    i = j;
  }
  return runs.join(', ');
}

const SPEED_LABELS: Record<Speed, string> = {
  ultraBullet: 'UltraBullet',
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
  correspondence: 'Correspondence',
};

/** Speed chip label: "UltraBullet", "Blitz", … */
export function speedLabel(speed: Speed): string {
  return SPEED_LABELS[speed];
}

/** Selected speeds in lower case, in canonical order: "blitz, rapid"; every speed → "all speeds". */
export function speedsLabel(speeds: readonly Speed[]): string {
  const selected = SPEEDS.filter((s) => speeds.includes(s));
  if (selected.length === SPEEDS.length) return 'all speeds';
  return selected.map((s) => SPEED_LABELS[s].toLowerCase()).join(', ');
}

type Filters = Pick<ExplorerSettings, 'ratings' | 'speeds'>;

/** Full label for where a set of statistics came from: "Masters", "Lichess · 1600–2000 · blitz, rapid", "Book". */
export function statsSourceLabel(source: PositionStats['source'], filters: Filters): string {
  if (source === 'masters') return 'Masters';
  if (source === 'book') return 'Book';
  return `Lichess · ${ratingsLabel(filters.ratings)} · ${speedsLabel(filters.speeds)}`;
}

/** Short label for the header button: "Masters" or "Lichess · 1600–2000". */
export function compactSourceLabel(settings: Pick<ExplorerSettings, 'source' | 'ratings'>): string {
  return settings.source === 'masters' ? 'Masters' : `Lichess · ${ratingsLabel(settings.ratings)}`;
}

// ---------------------------------------------------------------------------
// Multi-select chips

/** True when `value` is the only one selected, so it can't be turned off. */
export function isLastSelected<T>(selected: readonly T[], value: T): boolean {
  return selected.length === 1 && selected[0] === value;
}

/**
 * Toggle `value` in a multi-select, keeping the canonical `order`. Never leaves the selection empty:
 * turning off the last selected value returns `selected` unchanged.
 */
export function toggleChip<T>(selected: readonly T[], value: T, order: readonly T[]): T[] {
  const on = selected.includes(value);
  if (on && isLastSelected(selected, value)) return [...selected];
  return order.filter((v) => (v === value ? !on : selected.includes(v)));
}

// ---------------------------------------------------------------------------
// Drill thresholds offered in the menu

export const MIN_SHARE_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0.01, label: '1%' },
  { value: 0.02, label: '2%' },
  { value: 0.05, label: '5%' },
  { value: 0.1, label: '10%' },
];

export const MIN_GAMES_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 10, label: '10' },
  { value: 20, label: '20' },
  { value: 50, label: '50' },
  { value: 100, label: '100' },
];
