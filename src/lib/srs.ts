// FSRS spaced repetition scheduling, card syncing, and review log helpers.
import { createEmptyCard, fsrs, Rating, type Card, type Grade } from 'ts-fsrs';
import type { Repertoire, SrsCardRecord } from '../types';
import { START_EPD } from './chess-utils';
import { turnOfEpd } from './repertoire';

export const SRS_CARDS_KEY = 'opening-trainer:srs-cards:v1';
export const SRS_LOG_KEY = 'opening-trainer:srs-log:v1';

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

const listeners = new Set<() => void>();

function notifySrsChange(): void {
  for (const fn of listeners) fn();
}

/** Subscribe to FSRS card and review log persistence changes. */
export function subscribeSrs(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const scheduler = fsrs();

const GRADE_MAP: Record<1 | 2 | 3 | 4, Grade> = {
  1: Rating.Again,
  2: Rating.Hard,
  3: Rating.Good,
  4: Rating.Easy,
};

function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidSrsCardRecord(value: unknown): value is SrsCardRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Partial<SrsCardRecord>;
  return (
    typeof r.id === 'string' &&
    typeof r.repertoireId === 'string' &&
    typeof r.repertoireName === 'string' &&
    (r.color === 'white' || r.color === 'black') &&
    typeof r.epd === 'string' &&
    typeof r.san === 'string' &&
    Array.isArray(r.setupMoves) &&
    r.setupMoves.every((m) => typeof m === 'string') &&
    isFiniteNumber(r.due) &&
    isFiniteNumber(r.stability) &&
    isFiniteNumber(r.difficulty) &&
    isFiniteNumber(r.elapsedDays) &&
    isFiniteNumber(r.scheduledDays) &&
    isFiniteNumber(r.reps) &&
    isFiniteNumber(r.lapses) &&
    isFiniteNumber(r.state) &&
    (r.lastReview === undefined || isFiniteNumber(r.lastReview))
  );
}

/** Load persisted FSRS cards from localStorage (returns {} on missing/corrupt data). */
export function loadSrsCards(): Record<string, SrsCardRecord> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(SRS_CARDS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, SrsCardRecord> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (isValidSrsCardRecord(value)) {
        out[key] = value;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Persist FSRS cards to localStorage. */
export function saveSrsCards(cards: Record<string, SrsCardRecord>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SRS_CARDS_KEY, JSON.stringify(cards));
    notifySrsChange();
  } catch {
    // Best effort: ignore quota or private-mode errors.
  }
}

/** Load daily review counts keyed by YYYY-MM-DD local date. */
export function loadReviewLog(): Record<string, number> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(SRS_LOG_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [date, count] of Object.entries(parsed)) {
      if (isFiniteNumber(count) && count >= 0) {
        out[date] = count;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Persist daily review counts to localStorage. */
export function saveReviewLog(log: Record<string, number>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SRS_LOG_KEY, JSON.stringify(log));
    notifySrsChange();
  } catch {
    // Best effort: ignore quota or private-mode errors.
  }
}

function pickNewerSrsCard(localCard: SrsCardRecord, remoteCard: SrsCardRecord): SrsCardRecord {
  if (remoteCard.reps !== localCard.reps) {
    return remoteCard.reps > localCard.reps ? remoteCard : localCard;
  }
  const localLast = localCard.lastReview ?? -Infinity;
  const remoteLast = remoteCard.lastReview ?? -Infinity;
  if (remoteLast !== localLast) {
    return remoteLast > localLast ? remoteCard : localCard;
  }
  if (remoteCard.stability !== localCard.stability) {
    return remoteCard.stability > localCard.stability ? remoteCard : localCard;
  }
  return localCard;
}

/**
 * Merge local and remote FSRS card maps, taking the union of keys and resolving conflicts by
 * highest `reps`, then latest `lastReview`, then highest `stability`.
 */
export function mergeSrsCards(
  local: Record<string, SrsCardRecord>,
  remote: Record<string, SrsCardRecord>,
): Record<string, SrsCardRecord> {
  const merged: Record<string, SrsCardRecord> = {};
  const keys = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const id of keys) {
    const localCard = local[id];
    const remoteCard = remote[id];
    if (!localCard) {
      merged[id] = remoteCard;
    } else if (!remoteCard) {
      merged[id] = localCard;
    } else {
      merged[id] = pickNewerSrsCard(localCard, remoteCard);
    }
  }
  return merged;
}

/** Merge local and remote daily review logs by taking the max review count per date key. */
export function mergeReviewLogs(
  local: Record<string, number>,
  remote: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = {};
  const keys = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const date of keys) {
    merged[date] = Math.max(local[date] ?? 0, remote[date] ?? 0);
  }
  return merged;
}

function toFsrsCard(record: SrsCardRecord): Card {
  // Infer FSRS learning step 1 when a Learning card was scheduled >= 9m after its last review (e.g. Good's 10m step).
  const learningSteps =
    record.state === 1 &&
    record.lastReview !== undefined &&
    record.due - record.lastReview >= 9 * MS_PER_MINUTE
      ? 1
      : 0;

  return {
    due: new Date(record.due),
    stability: record.stability,
    difficulty: record.difficulty,
    scheduled_days: record.scheduledDays,
    learning_steps: learningSteps,
    reps: record.reps,
    lapses: record.lapses,
    state: record.state as Card['state'],
    last_review: record.lastReview !== undefined ? new Date(record.lastReview) : undefined,
  };
}

function fromFsrsCard(prev: SrsCardRecord, card: Card, reviewDate: Date): SrsCardRecord {
  const elapsedDays =
    prev.lastReview !== undefined
      ? Math.max(0, Math.floor((reviewDate.getTime() - prev.lastReview) / MS_PER_DAY))
      : 0;

  return {
    ...prev,
    due: card.due.getTime(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays,
    scheduledDays: card.scheduled_days,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    lastReview: card.last_review ? card.last_review.getTime() : reviewDate.getTime(),
  };
}

function formatInterval(from: Date, to: Date): string {
  const diffMs = Math.max(0, to.getTime() - from.getTime());
  const minutes = Math.round(diffMs / MS_PER_MINUTE);
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${minutes}m`;

  const hours = Math.round(diffMs / MS_PER_HOUR);
  if (hours < 24) return `${hours}h`;

  const days = Math.round(diffMs / MS_PER_DAY);
  if (days < 30) return `${days}d`;

  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo`;

  const years = Number((days / 365).toFixed(1));
  return `${years}y`;
}

/**
 * Walk reachable nodes from START_EPD for every repertoire, creating/preserving an SrsCardRecord
 * for each `(repertoireId, epd, move.san)` on the repertoire owner's turn, dropping removed cards,
 * and persisting the synced map.
 */
export function syncCardsFromRepertoires(
  repertoires: Repertoire[],
  now: number = Date.now(),
): Record<string, SrsCardRecord> {
  const existing = loadSrsCards();
  const synced: Record<string, SrsCardRecord> = {};
  const initialDate = new Date(now);

  for (const rep of repertoires) {
    const visited = new Set<string>([START_EPD]);
    const queue: Array<{ epd: string; moves: string[] }> = [{ epd: START_EPD, moves: [] }];
    let head = 0;

    while (head < queue.length) {
      const { epd, moves } = queue[head++];
      const node = rep.nodes[epd];
      if (!node) continue;

      const isUserTurn = turnOfEpd(epd) === rep.color;
      for (const move of node.moves) {
        if (isUserTurn) {
          const id = `${rep.id}:${epd}:${move.san}`;
          const prev = existing[id];
          if (prev) {
            synced[id] = {
              ...prev,
              repertoireId: rep.id,
              repertoireName: rep.name,
              color: rep.color,
              epd,
              san: move.san,
              setupMoves: moves,
            };
          } else {
            const empty = createEmptyCard(initialDate);
            synced[id] = {
              id,
              repertoireId: rep.id,
              repertoireName: rep.name,
              color: rep.color,
              epd,
              san: move.san,
              setupMoves: moves,
              due: empty.due.getTime(),
              stability: empty.stability,
              difficulty: empty.difficulty,
              elapsedDays: 0,
              scheduledDays: empty.scheduled_days,
              reps: empty.reps,
              lapses: empty.lapses,
              state: empty.state,
            };
          }
        }

        if (!visited.has(move.resultEpd)) {
          visited.add(move.resultEpd);
          queue.push({ epd: move.resultEpd, moves: [...moves, move.san] });
        }
      }
    }
  }

  saveSrsCards(synced);
  return synced;
}

/** Return all cards due at or before `now`, sorted by `due` ascending. */
export function getDueCards(
  cards: Record<string, SrsCardRecord>,
  now: number = Date.now(),
): SrsCardRecord[] {
  return Object.values(cards)
    .filter((card) => card.due <= now)
    .sort((a, b) => a.due - b.due || a.id.localeCompare(b.id));
}

/** Preview human-readable next intervals for grades 1 (Again) through 4 (Easy). */
export function previewIntervals(
  record: SrsCardRecord,
  now: Date = new Date(),
): Record<1 | 2 | 3 | 4, string> {
  const card = toFsrsCard(record);
  return {
    1: formatInterval(now, scheduler.next(card, now, GRADE_MAP[1]).card.due),
    2: formatInterval(now, scheduler.next(card, now, GRADE_MAP[2]).card.due),
    3: formatInterval(now, scheduler.next(card, now, GRADE_MAP[3]).card.due),
    4: formatInterval(now, scheduler.next(card, now, GRADE_MAP[4]).card.due),
  };
}

/** Apply an FSRS review grade to a stored card, persist updated cards & daily review count, and return it. */
export function reviewSrsCard(
  cardId: string,
  grade: 1 | 2 | 3 | 4,
  now: Date = new Date(),
): SrsCardRecord | null {
  const cards = loadSrsCards();
  const existing = cards[cardId];
  if (!existing) return null;

  const { card: nextCard } = scheduler.next(toFsrsCard(existing), now, GRADE_MAP[grade]);
  const updated = fromFsrsCard(existing, nextCard, now);

  saveSrsCards({ ...cards, [cardId]: updated });

  const dateKey = toLocalDateKey(now);
  const log = loadReviewLog();
  saveReviewLog({ ...log, [dateKey]: (log[dateKey] ?? 0) + 1 });

  return updated;
}

function countToLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count < 5) return 1;
  if (count < 10) return 2;
  if (count < 20) return 3;
  return 4;
}

/** Build chronological heatmap cells for the past `weeks` weeks (default 12 weeks = 84 days) ending on `today`. */
export function getHeatmapDays(
  log: Record<string, number>,
  weeks: number = 12,
  today: Date = new Date(),
): Array<{ date: string; count: number; level: 0 | 1 | 2 | 3 | 4 }> {
  const totalDays = Math.max(0, Math.floor(weeks)) * 7;
  const days: Array<{ date: string; count: number; level: 0 | 1 | 2 | 3 | 4 }> = [];

  for (let offset = totalDays - 1; offset >= 0; offset--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    const date = toLocalDateKey(d);
    const rawCount = log[date];
    const count = isFiniteNumber(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
    days.push({ date, count, level: countToLevel(count) });
  }

  return days;
}

/** Count consecutive local days with at least one review up to `today` (or yesterday if `today` has none yet). */
export function getStreakDays(log: Record<string, number>, today: Date = new Date()): number {
  const todayKey = toLocalDateKey(today);
  let offset = (log[todayKey] ?? 0) > 0 ? 0 : 1;
  let streak = 0;

  while (true) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    const key = toLocalDateKey(d);
    const count = log[key];
    if (isFiniteNumber(count) && count > 0) {
      streak++;
      offset++;
    } else {
      break;
    }
  }

  return streak;
}
