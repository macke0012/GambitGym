import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadStudyProgress,
  mergeStudyProgress,
  recordVariationResult,
  resetRepertoireProgress,
} from './study-progress';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('study-progress', () => {
  it('records clean and missed variation runs and resets cleanly', () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    recordVariationResult('rep-1', 'e4 c5', true);
    recordVariationResult('rep-1', 'e4 e5', false);

    const p = loadStudyProgress()['rep-1'];
    expect(p.masteredLineIds).toEqual(['e4 c5']);
    expect(p.cleanRuns).toBe(1);
    expect(p.totalRuns).toBe(2);

    resetRepertoireProgress('rep-1');
    expect(loadStudyProgress()['rep-1']).toBeUndefined();
  });

  it('merges study progress across devices without losing mastered lines', () => {
    const merged = mergeStudyProgress(
      {
        'rep-1': { masteredLineIds: ['line-a'], cleanRuns: 2, totalRuns: 3, lastPracticedAt: 100 },
      },
      {
        'rep-1': { masteredLineIds: ['line-b'], cleanRuns: 1, totalRuns: 2, lastPracticedAt: 200 },
        'rep-2': { masteredLineIds: ['line-c'], cleanRuns: 1, totalRuns: 1, lastPracticedAt: 150 },
      },
    );
    expect(merged['rep-1'].masteredLineIds).toEqual(['line-a', 'line-b']);
    expect(merged['rep-1'].cleanRuns).toBe(2);
    expect(merged['rep-1'].lastPracticedAt).toBe(200);
    expect(merged['rep-2'].masteredLineIds).toEqual(['line-c']);
  });
});
