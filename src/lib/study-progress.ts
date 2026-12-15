// Local persistence and merging for variation study progress.

export interface RepertoireProgress {
  /** Line IDs completed cleanly without mistakes. */
  masteredLineIds: string[];
  /** Total clean variation runs completed. */
  cleanRuns: number;
  /** Total variation runs completed (clean or with mistakes). */
  totalRuns: number;
  lastPracticedAt: number;
}

export type StudyProgressMap = Record<string, RepertoireProgress>;

export const STUDY_PROGRESS_KEY = 'opening-trainer:study-progress:v1';

const listeners = new Set<() => void>();

export function notifyProgressChange(): void {
  for (const fn of listeners) fn();
}

export function subscribeStudyProgress(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function loadStudyProgress(): StudyProgressMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(STUDY_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: StudyProgressMap = {};
    for (const [id, v] of Object.entries(parsed)) {
      if (!v || typeof v !== 'object') continue;
      const obj = v as Partial<RepertoireProgress>;
      out[id] = {
        masteredLineIds: Array.isArray(obj.masteredLineIds)
          ? obj.masteredLineIds.filter((s): s is string => typeof s === 'string')
          : [],
        cleanRuns: typeof obj.cleanRuns === 'number' && Number.isFinite(obj.cleanRuns) ? obj.cleanRuns : 0,
        totalRuns: typeof obj.totalRuns === 'number' && Number.isFinite(obj.totalRuns) ? obj.totalRuns : 0,
        lastPracticedAt:
          typeof obj.lastPracticedAt === 'number' && Number.isFinite(obj.lastPracticedAt) ? obj.lastPracticedAt : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveStudyProgress(map: StudyProgressMap): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STUDY_PROGRESS_KEY, JSON.stringify(map));
    notifyProgressChange();
  } catch {
    // ignore storage errors
  }
}

export function recordVariationResult(repertoireId: string, lineId: string, clean: boolean): StudyProgressMap {
  const all = loadStudyProgress();
  const prev = all[repertoireId] ?? {
    masteredLineIds: [],
    cleanRuns: 0,
    totalRuns: 0,
    lastPracticedAt: 0,
  };
  const masteredSet = new Set(prev.masteredLineIds);
  if (clean) masteredSet.add(lineId);

  const next: StudyProgressMap = {
    ...all,
    [repertoireId]: {
      masteredLineIds: [...masteredSet],
      cleanRuns: prev.cleanRuns + (clean ? 1 : 0),
      totalRuns: prev.totalRuns + 1,
      lastPracticedAt: Date.now(),
    },
  };
  saveStudyProgress(next);
  return next;
}

export function resetRepertoireProgress(repertoireId: string): StudyProgressMap {
  const all = loadStudyProgress();
  if (!(repertoireId in all)) return all;
  const next = { ...all };
  delete next[repertoireId];
  saveStudyProgress(next);
  return next;
}

/** Merge two StudyProgressMaps (for cloud sync), keeping the union of mastered lines. */
export function mergeStudyProgress(a: StudyProgressMap, b: StudyProgressMap): StudyProgressMap {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const merged: StudyProgressMap = {};
  for (const id of keys) {
    const pa = a[id];
    const pb = b[id];
    if (!pa) {
      merged[id] = pb;
    } else if (!pb) {
      merged[id] = pa;
    } else {
      merged[id] = {
        masteredLineIds: [...new Set([...pa.masteredLineIds, ...pb.masteredLineIds])],
        cleanRuns: Math.max(pa.cleanRuns, pb.cleanRuns),
        totalRuns: Math.max(pa.totalRuns, pb.totalRuns),
        lastPracticedAt: Math.max(pa.lastPracticedAt, pb.lastPracticedAt),
      };
    }
  }
  return merged;
}
