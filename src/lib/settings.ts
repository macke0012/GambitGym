// Explorer settings: persisted in localStorage, validated on every read, shared through a tiny store.
import { useSyncExternalStore } from 'react';
import { RATING_BANDS, SPEEDS } from '../types';
import type { ExplorerSettings, RatingBand, Speed } from '../types';

export const DEFAULT_EXPLORER_SETTINGS: ExplorerSettings = {
  source: 'masters',
  ratings: [1600, 1800, 2000],
  speeds: ['blitz', 'rapid', 'classical'],
  minShare: 0.05,
  minGames: 20,
  maxPlies: 30,
};

/** localStorage key of the persisted settings. */
export const EXPLORER_SETTINGS_KEY = 'opening-trainer.explorer.v1';

export const MIN_SHARE_MAX = 0.5;
export const MAX_PLIES_MIN = 4;
export const MAX_PLIES_MAX = 80;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Turn anything (parsed JSON, a merged patch) into valid settings. Unknown or invalid fields fall back to the
 * defaults; numbers out of range are clamped; `ratings`/`speeds` are deduplicated, put in canonical order and
 * never empty.
 */
export function validateExplorerSettings(raw: unknown): ExplorerSettings {
  const d = DEFAULT_EXPLORER_SETTINGS;
  const o = (raw !== null && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

  const source = o.source === 'masters' || o.source === 'lichess' ? o.source : d.source;

  const ratings: RatingBand[] = Array.isArray(o.ratings)
    ? RATING_BANDS.filter((r) => (o.ratings as unknown[]).includes(r))
    : [];
  const speeds: Speed[] = Array.isArray(o.speeds) ? SPEEDS.filter((s) => (o.speeds as unknown[]).includes(s)) : [];

  const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const minShare = num(o.minShare);
  const minGames = num(o.minGames);
  const maxPlies = num(o.maxPlies);

  return {
    source,
    ratings: ratings.length > 0 ? ratings : [...d.ratings],
    speeds: speeds.length > 0 ? speeds : [...d.speeds],
    minShare: minShare === undefined ? d.minShare : clamp(minShare, 0, MIN_SHARE_MAX),
    minGames: minGames === undefined ? d.minGames : Math.max(0, Math.round(minGames)),
    maxPlies: maxPlies === undefined ? d.maxPlies : clamp(Math.round(maxPlies), MAX_PLIES_MIN, MAX_PLIES_MAX),
  };
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // e.g. blocked by privacy settings
  }
}

function read(): ExplorerSettings {
  try {
    const text = storage()?.getItem(EXPLORER_SETTINGS_KEY);
    return validateExplorerSettings(text ? JSON.parse(text) : null);
  } catch {
    return validateExplorerSettings(null);
  }
}

function sameSettings(a: ExplorerSettings, b: ExplorerSettings): boolean {
  return (
    a.source === b.source &&
    a.minShare === b.minShare &&
    a.minGames === b.minGames &&
    a.maxPlies === b.maxPlies &&
    a.ratings.join() === b.ratings.join() &&
    a.speeds.join() === b.speeds.join()
  );
}

let current: ExplorerSettings | null = null; // loaded lazily; replaced (never mutated) on change
const listeners = new Set<() => void>();
let watchingOtherTabs = false;

function emit() {
  for (const l of [...listeners]) l();
}

function watchOtherTabs() {
  if (watchingOtherTabs || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  watchingOtherTabs = true;
  window.addEventListener('storage', (e) => {
    if (e.key !== EXPLORER_SETTINGS_KEY && e.key !== null) return;
    const next = read();
    if (current && sameSettings(current, next)) return;
    current = next;
    emit();
  });
}

/** Current settings (persisted in localStorage; invalid/missing fields fall back to the defaults). */
export function getExplorerSettings(): ExplorerSettings {
  if (!current) {
    current = read();
    watchOtherTabs();
  }
  return current;
}

/** Update settings; notifies subscribers (all useExplorerSettings hooks re-render). */
export function setExplorerSettings(patch: Partial<ExplorerSettings>): void {
  const prev = getExplorerSettings();
  const next = validateExplorerSettings({ ...prev, ...patch });
  if (sameSettings(prev, next)) return;
  current = next;
  try {
    storage()?.setItem(EXPLORER_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // quota / private mode: keep the in-memory value
  }
  emit();
}

/** Subscribe to changes; returns an unsubscribe function. */
export function subscribeExplorerSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook: [settings, update]. */
export function useExplorerSettings(): [ExplorerSettings, (patch: Partial<ExplorerSettings>) => void] {
  const settings = useSyncExternalStore(subscribeExplorerSettings, getExplorerSettings, getExplorerSettings);
  return [settings, setExplorerSettings];
}
