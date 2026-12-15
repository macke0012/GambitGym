// Pure helpers for the opening browser (kept free of React so they are easy to test).
import { Chess } from 'chess.js';
import type { Color, DrillMode, Opening, OpeningIndex } from '../../types';
import { toEpd } from '../../lib/chess-utils';

export type Volume = 'A' | 'B' | 'C' | 'D' | 'E';

export const VOLUMES: readonly { letter: Volume; label: string; title: string }[] = [
  { letter: 'A', label: 'Flank', title: 'A: flank and irregular openings, plus 1.d4 without 1…d5 (English, Réti, Dutch, Benoni…)' },
  { letter: 'B', label: 'Semi-open', title: 'B: 1.e4 without 1…e5 or 1…e6 (Sicilian, Caro-Kann, Pirc, Scandinavian…)' },
  { letter: 'C', label: 'Open & French', title: 'C: open games after 1.e4 e5, and the French Defense' },
  { letter: 'D', label: 'Closed', title: "D: closed games after 1.d4 d5 (Queen's Gambit, Slav…), and the Grünfeld" },
  { letter: 'E', label: 'Indian', title: "E: Indian defenses after 1.d4 Nf6 2.c4 (King's Indian, Nimzo-Indian, Catalan…)" },
];

export function volumeOf(eco: string): Volume | undefined {
  const letter = eco.charAt(0).toUpperCase();
  return letter === 'A' || letter === 'B' || letter === 'C' || letter === 'D' || letter === 'E'
    ? letter
    : undefined;
}

/** One opening family within one ECO volume (a family spanning two volumes appears in both). */
export interface FamilyGroup {
  /** Unique key, `${volume}:${family}`. */
  key: string;
  volume: Volume;
  family: string;
  /** Root lines (no variation) first, then by move count, then by name. */
  openings: Opening[];
  ecoMin: string;
  ecoMax: string;
}

export function familyKey(volume: Volume, family: string): string {
  return `${volume}:${family}`;
}

/** Root lines first, then shorter lines first, then alphabetical. */
export function compareVariations(a: Opening, b: Opening): number {
  const rootA = a.variation ? 1 : 0;
  const rootB = b.variation ? 1 : 0;
  if (rootA !== rootB) return rootA - rootB;
  if (a.moves.length !== b.moves.length) return a.moves.length - b.moves.length;
  return a.name.localeCompare(b.name) || a.eco.localeCompare(b.eco);
}

/** Group openings by ECO volume and family. Families are ordered by their lowest ECO code, then name. */
export function groupByFamily(openings: readonly Opening[]): Record<Volume, FamilyGroup[]> {
  const byKey = new Map<string, FamilyGroup>();
  for (const opening of openings) {
    const volume = volumeOf(opening.eco);
    if (!volume) continue;
    const key = familyKey(volume, opening.family);
    let group = byKey.get(key);
    if (!group) {
      group = { key, volume, family: opening.family, openings: [], ecoMin: opening.eco, ecoMax: opening.eco };
      byKey.set(key, group);
    }
    group.openings.push(opening);
    if (opening.eco < group.ecoMin) group.ecoMin = opening.eco;
    if (opening.eco > group.ecoMax) group.ecoMax = opening.eco;
  }
  const result: Record<Volume, FamilyGroup[]> = { A: [], B: [], C: [], D: [], E: [] };
  for (const group of byKey.values()) {
    group.openings.sort(compareVariations);
    result[group.volume].push(group);
  }
  for (const list of Object.values(result)) {
    list.sort((a, b) => a.ecoMin.localeCompare(b.ecoMin) || a.family.localeCompare(b.family));
  }
  return result;
}

export function formatEcoRange(min: string, max: string): string {
  return min === max ? min : `${min}–${max}`;
}

/** Black for defences and counter-gambits/counterattacks, White otherwise. */
export function defaultColorFor(opening: Pick<Opening, 'name'>): Color {
  return /defen[cs]e|counter/i.test(opening.name) ? 'black' : 'white';
}

/** "1. e4", "1… c5" for the SAN at 0-based ply index `ply`. */
export function moveLabel(ply: number, san: string): string {
  const number = Math.floor(ply / 2) + 1;
  return ply % 2 === 0 ? `${number}. ${san}` : `${number}… ${san}`;
}

// ---------------------------------------------------------------------------
// Quick picks

export const QUICK_PICKS: readonly string[] = [
  'Italian Game',
  'Ruy Lopez',
  'Sicilian Defense',
  'French Defense',
  'Caro-Kann Defense',
  "Queen's Gambit Declined",
  'London System',
  "King's Indian Defense",
];

/**
 * Pick the root line for a label among candidate openings: an exact name match beats a
 * family match, which beats a variation match; within a tier the shortest line wins
 * (ties keep candidate order).
 */
export function pickRootLine(candidates: readonly Opening[], label: string): Opening | undefined {
  const target = label.toLowerCase();
  const tier = (o: Opening): number => {
    if (o.name.toLowerCase() === target) return 0;
    if (o.family.toLowerCase() === target) return 1;
    if (o.variation?.toLowerCase() === target) return 2;
    return -1;
  };
  let best: Opening | undefined;
  let bestTier = Infinity;
  for (const o of candidates) {
    const t = tier(o);
    if (t < 0) continue;
    if (t < bestTier || (t === bestTier && best && o.moves.length < best.moves.length)) {
      best = o;
      bestTier = t;
    }
  }
  return best;
}

/** Resolve each quick-pick label to its root line; labels that aren't found are dropped. */
export function resolveQuickPicks(
  index: Pick<OpeningIndex, 'search' | 'openings'>,
  labels: readonly string[] = QUICK_PICKS,
): { label: string; opening: Opening }[] {
  const picks: { label: string; opening: Opening }[] = [];
  for (const label of labels) {
    // Search first; if that doesn't surface the exact line (ranked past the limit, say), scan everything.
    const found = pickRootLine(index.search(label, 100), label);
    const opening =
      found && found.name.toLowerCase() === label.toLowerCase()
        ? found
        : (pickRootLine(index.openings, label) ?? found);
    if (opening && !picks.some((p) => p.opening.id === opening.id)) picks.push({ label, opening });
  }
  return picks;
}

// ---------------------------------------------------------------------------
// Continuations

/**
 * Of the named openings at a continuation's resulting position, prefer one that extends the
 * current line move by move, else the shortest (transpositions give several).
 */
export function pickContinuationTarget(
  candidates: readonly Opening[] | undefined,
  lineMoves: readonly string[],
  san: string,
): Opening | undefined {
  if (!candidates || candidates.length === 0) return undefined;
  const path = [...lineMoves, san];
  const extendsLine = (o: Opening) =>
    o.moves.length === path.length && path.every((m, i) => o.moves[i] === m);
  return (
    candidates.find(extendsLine) ??
    candidates.reduce((best, o) => (o.moves.length < best.moves.length ? o : best))
  );
}

// ---------------------------------------------------------------------------
// Persistence

export const PREFS_KEY = 'opening-trainer.browser.v1';

export interface BrowserPrefs {
  id?: string;
  color?: Color;
  mode?: DrillMode;
}

/** Parse stored prefs defensively; drops anything malformed and ids the index no longer has. */
export function parsePrefs(raw: string | null, hasId: (id: string) => boolean): BrowserPrefs {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof data !== 'object' || data === null) return {};
  const record = data as Record<string, unknown>;
  const prefs: BrowserPrefs = {};
  if (typeof record.id === 'string' && hasId(record.id)) prefs.id = record.id;
  if (record.color === 'white' || record.color === 'black') prefs.color = record.color;
  if (record.mode === 'line' || record.mode === 'explore') prefs.mode = record.mode;
  return prefs;
}

export function loadPrefs(hasId: (id: string) => boolean): BrowserPrefs {
  try {
    return parsePrefs(localStorage.getItem(PREFS_KEY), hasId);
  } catch {
    return {};
  }
}

export function savePrefs(prefs: BrowserPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Storage unavailable (private mode, quota): not worth bothering the user about.
  }
}

// ---------------------------------------------------------------------------
// Preview line

export interface PreviewLine {
  /** fens[i] is the position after i plies; fens[0] is the start position. */
  fens: string[];
  /** The moves that could be played (stops early if the data holds an illegal move). */
  moves: { san: string; from: string; to: string }[];
}

export function buildPreviewLine(moves: readonly string[]): PreviewLine {
  const game = new Chess();
  const line: PreviewLine = { fens: [game.fen()], moves: [] };
  for (const san of moves) {
    try {
      const move = game.move(san);
      line.moves.push({ san: move.san, from: move.from, to: move.to });
      line.fens.push(move.after);
    } catch {
      break;
    }
  }
  return line;
}

/** From/to squares of a SAN move from a position, or undefined if it isn't legal there. */
export function moveSquares(fen: string, san: string): { from: string; to: string } | undefined {
  try {
    const move = new Chess(fen).move(san);
    return { from: move.from, to: move.to };
  } catch {
    return undefined;
  }
}

/** A SAN move from a FEN, as chess.js writes it, and the position (EPD) it leads to; undefined if illegal there. */
export function playFrom(fen: string, san: string): { san: string; epd: string } | undefined {
  try {
    const move = new Chess(fen).move(san);
    return { san: move.san, epd: toEpd(move.after) };
  } catch {
    return undefined;
  }
}

/**
 * The named opening a move from the shown position leads to: one of the book's openings at the resulting
 * position, preferring the one that extends the line played so far (see pickContinuationTarget).
 */
export function openingAfterMove(
  index: Pick<OpeningIndex, 'byEpd'>,
  fen: string,
  lineMoves: readonly string[],
  san: string,
): Opening | undefined {
  const played = playFrom(fen, san);
  return played ? pickContinuationTarget(index.byEpd.get(played.epd), lineMoves, played.san) : undefined;
}

/** "4.e5 Nfd7 5.f4" from the ply where a repertoire line branches off its opening. */
export function formatLineMoves(moves: readonly string[], startPly: number): string {
  const parts: string[] = [];
  for (let ply = startPly; ply < moves.length; ply++) {
    const no = Math.floor(ply / 2) + 1;
    if (ply % 2 === 0) parts.push(`${no}.${moves[ply]}`);
    else parts.push(ply === startPly ? `${no}…${moves[ply]}` : moves[ply]);
  }
  return parts.join(' ');
}
