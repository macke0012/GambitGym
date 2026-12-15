import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Chess } from 'chess.js';
import type { Repertoire, SrsCardRecord } from '../types';
import { START_EPD, START_FEN, toEpd } from './chess-utils';
import { addMoveToRepertoire, createRepertoire, removeMoveFromRepertoire } from './repertoire';
import {
  getDueCards,
  getHeatmapDays,
  getStreakDays,
  loadReviewLog,
  loadSrsCards,
  mergeReviewLogs,
  mergeSrsCards,
  previewIntervals,
  reviewSrsCard,
  saveReviewLog,
  saveSrsCards,
  SRS_CARDS_KEY,
  SRS_LOG_KEY,
  subscribeSrs,
  syncCardsFromRepertoires,
} from './srs';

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

function epdAfter(moves: string[]): string {
  const chess = new Chess();
  for (const m of moves) chess.move(m);
  return toEpd(chess.fen());
}

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('srs storage helpers', () => {
  it('returns empty maps when storage is empty or corrupt', () => {
    expect(loadSrsCards()).toEqual({});
    expect(loadReviewLog()).toEqual({});

    localStorage.setItem(SRS_CARDS_KEY, '{not-json');
    localStorage.setItem(SRS_LOG_KEY, '["not-an-object"]');
    expect(loadSrsCards()).toEqual({});
    expect(loadReviewLog()).toEqual({});

    localStorage.setItem(
      SRS_CARDS_KEY,
      JSON.stringify({
        bad: { id: 'bad' },
      }),
    );
    localStorage.setItem(
      SRS_LOG_KEY,
      JSON.stringify({
        '2026-12-15': 3,
        invalid: -2,
        nan: 'oops',
      }),
    );
    expect(loadSrsCards()).toEqual({});
    expect(loadReviewLog()).toEqual({ '2026-12-15': 3 });
  });

  it('handles undefined localStorage gracefully', () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', undefined);
    expect(loadSrsCards()).toEqual({});
    expect(loadReviewLog()).toEqual({});
    expect(() => saveSrsCards({})).not.toThrow();
    expect(() => saveReviewLog({})).not.toThrow();
  });
});

describe('subscribeSrs', () => {
  it('notifies subscribers on saveSrsCards and saveReviewLog until unsubscribed', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSrs(listener);

    saveSrsCards({});
    expect(listener).toHaveBeenCalledTimes(1);

    saveReviewLog({ '2026-12-15': 2 });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(loadReviewLog()).toEqual({ '2026-12-15': 2 });

    unsubscribe();
    saveSrsCards({});
    saveReviewLog({ '2026-12-15': 3 });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('does not notify when localStorage is unavailable or throws', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSrs(listener);

    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', undefined);
    saveSrsCards({});
    saveReviewLog({});
    expect(listener).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    });
    saveSrsCards({});
    saveReviewLog({});
    expect(listener).not.toHaveBeenCalled();

    unsubscribe();
  });
});

describe('mergeSrsCards', () => {
  function makeCard(
    id: string,
    overrides: Partial<SrsCardRecord> = {},
  ): SrsCardRecord {
    return {
      id,
      repertoireId: 'rep-1',
      repertoireName: 'White',
      color: 'white',
      epd: START_EPD,
      san: 'e4',
      setupMoves: [],
      due: 1000,
      stability: 1,
      difficulty: 5,
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      state: 0,
      ...overrides,
    };
  }

  it('unions disjoint keys and resolves conflicts by reps, lastReview, then stability', () => {
    const localOnly = makeCard('local-only', { reps: 1 });
    const remoteOnly = makeCard('remote-only', { reps: 2 });

    // Higher reps wins regardless of side
    const moreRepsLocal = makeCard('more-reps-local', { reps: 4, lastReview: 100, stability: 2 });
    const moreRepsLocalOther = makeCard('more-reps-local', { reps: 2, lastReview: 500, stability: 9 });

    const moreRepsRemote = makeCard('more-reps-remote', { reps: 1, lastReview: 500, stability: 9 });
    const moreRepsRemoteWinner = makeCard('more-reps-remote', { reps: 3, lastReview: 100, stability: 1 });

    // Equal reps: later lastReview wins (defined beats undefined)
    const eqRepsLocalOld = makeCard('eq-reps-last-review', { reps: 2, lastReview: 200, stability: 10 });
    const eqRepsRemoteNew = makeCard('eq-reps-last-review', { reps: 2, lastReview: 400, stability: 3 });

    const eqRepsNoLast = makeCard('eq-reps-undef-last', { reps: 1, stability: 5 });
    const eqRepsWithLast = makeCard('eq-reps-undef-last', { reps: 1, lastReview: 100, stability: 1 });

    // Equal reps & lastReview: higher stability wins
    const eqLastLowStab = makeCard('eq-last-stability', { reps: 2, lastReview: 300, stability: 4.5 });
    const eqLastHighStab = makeCard('eq-last-stability', { reps: 2, lastReview: 300, stability: 8.2 });

    // Exact tie on reps, lastReview, stability keeps local record
    const tieLocal = makeCard('tie', { reps: 2, lastReview: 300, stability: 5, repertoireName: 'Local' });
    const tieRemote = makeCard('tie', { reps: 2, lastReview: 300, stability: 5, repertoireName: 'Remote' });

    const local: Record<string, SrsCardRecord> = {
      'local-only': localOnly,
      'more-reps-local': moreRepsLocal,
      'more-reps-remote': moreRepsRemote,
      'eq-reps-last-review': eqRepsLocalOld,
      'eq-reps-undef-last': eqRepsNoLast,
      'eq-last-stability': eqLastLowStab,
      tie: tieLocal,
    };

    const remote: Record<string, SrsCardRecord> = {
      'remote-only': remoteOnly,
      'more-reps-local': moreRepsLocalOther,
      'more-reps-remote': moreRepsRemoteWinner,
      'eq-reps-last-review': eqRepsRemoteNew,
      'eq-reps-undef-last': eqRepsWithLast,
      'eq-last-stability': eqLastHighStab,
      tie: tieRemote,
    };

    const merged = mergeSrsCards(local, remote);

    expect(Object.keys(merged).sort()).toEqual([
      'eq-last-stability',
      'eq-reps-last-review',
      'eq-reps-undef-last',
      'local-only',
      'more-reps-local',
      'more-reps-remote',
      'remote-only',
      'tie',
    ]);
    expect(merged['local-only']).toEqual(localOnly);
    expect(merged['remote-only']).toEqual(remoteOnly);
    expect(merged['more-reps-local']).toEqual(moreRepsLocal);
    expect(merged['more-reps-remote']).toEqual(moreRepsRemoteWinner);
    expect(merged['eq-reps-last-review']).toEqual(eqRepsRemoteNew);
    expect(merged['eq-reps-undef-last']).toEqual(eqRepsWithLast);
    expect(merged['eq-last-stability']).toEqual(eqLastHighStab);
    expect(merged.tie).toEqual(tieLocal);
  });
});

describe('mergeReviewLogs', () => {
  it('unions date keys and takes the max review count per date', () => {
    const local = {
      '2026-12-10': 4,
      '2026-12-11': 2,
      '2026-12-12': 7,
    };
    const remote = {
      '2026-12-11': 5,
      '2026-12-12': 3,
      '2026-12-13': 9,
    };

    expect(mergeReviewLogs(local, remote)).toEqual({
      '2026-12-10': 4,
      '2026-12-11': 5,
      '2026-12-12': 7,
      '2026-12-13': 9,
    });
    expect(local).toEqual({
      '2026-12-10': 4,
      '2026-12-11': 2,
      '2026-12-12': 7,
    });
    expect(remote).toEqual({
      '2026-12-11': 5,
      '2026-12-12': 3,
      '2026-12-13': 9,
    });
  });
});

describe('syncCardsFromRepertoires', () => {
  it('creates cards only for the repertoire owner turn from reachable nodes', () => {
    let whiteRep = createRepertoire('White e4', 'white');
    whiteRep = addMoveToRepertoire(whiteRep, START_FEN, 'e4')!.repertoire;
    const afterE4 = epdAfter(['e4']);
    whiteRep = addMoveToRepertoire(whiteRep, afterE4, 'e5', { auto: true })!.repertoire;
    whiteRep = addMoveToRepertoire(whiteRep, epdAfter(['e4', 'e5']), 'Nf3')!.repertoire;

    // Add an unreachable orphan node that should NOT create a card
    const orphanEpd = epdAfter(['d4', 'd5']);
    whiteRep = addMoveToRepertoire(whiteRep, orphanEpd, 'c4')!.repertoire;

    let blackRep = createRepertoire('Black Sicilian', 'black');
    blackRep = addMoveToRepertoire(blackRep, START_FEN, 'e4', { auto: true })!.repertoire;
    blackRep = addMoveToRepertoire(blackRep, afterE4, 'c5')!.repertoire;

    const now = new Date('2026-12-15T10:00:00Z').getTime();
    const synced = syncCardsFromRepertoires([whiteRep, blackRep], now);

    const whiteCard1 = `${whiteRep.id}:${START_EPD}:e4`;
    const whiteCard2 = `${whiteRep.id}:${epdAfter(['e4', 'e5'])}:Nf3`;
    const blackCard1 = `${blackRep.id}:${afterE4}:c5`;

    expect(Object.keys(synced).sort()).toEqual([blackCard1, whiteCard1, whiteCard2].sort());
    expect(synced[whiteCard1]).toMatchObject({
      repertoireId: whiteRep.id,
      repertoireName: 'White e4',
      color: 'white',
      epd: START_EPD,
      san: 'e4',
      setupMoves: [],
      due: now,
      reps: 0,
      lapses: 0,
      state: 0,
    });
    expect(synced[whiteCard2].setupMoves).toEqual(['e4', 'e5']);
    expect(synced[blackCard1].setupMoves).toEqual(['e4']);
    expect(synced[blackCard1].color).toBe('black');
    expect(loadSrsCards()).toEqual(synced);
  });

  it('handles transpositions without loops, preserves FSRS state, and drops deleted cards', () => {
    let rep: Repertoire = createRepertoire('English/d4', 'white');
    rep = addMoveToRepertoire(rep, START_FEN, 'd4')!.repertoire;
    rep = addMoveToRepertoire(rep, START_FEN, 'c4')!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['d4']), 'Nf6', { auto: true })!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['c4']), 'Nf6', { auto: true })!.repertoire;
    rep = addMoveToRepertoire(rep, epdAfter(['d4', 'Nf6']), 'c4')!.repertoire;

    const t0 = new Date('2026-12-10T09:00:00Z');
    const synced1 = syncCardsFromRepertoires([rep], t0.getTime());
    const d4Id = `${rep.id}:${START_EPD}:d4`;
    const c4Id = `${rep.id}:${START_EPD}:c4`;
    expect(Object.keys(synced1)).toHaveLength(3);

    // Review d4 so it gets real FSRS state
    const reviewed = reviewSrsCard(d4Id, 4, t0);
    expect(reviewed).not.toBeNull();
    expect(reviewed!.reps).toBe(1);
    expect(reviewed!.due).toBeGreaterThan(t0.getTime());

    // Rename repertoire and remove c4
    let updatedRep: Repertoire = { ...rep, name: 'Renamed Rep' };
    updatedRep = removeMoveFromRepertoire(updatedRep, START_EPD, 'c4');

    const synced2 = syncCardsFromRepertoires([updatedRep], t0.getTime() + 1000);
    // d4 preserved with updated name and intact FSRS fields
    expect(synced2[d4Id].repertoireName).toBe('Renamed Rep');
    expect(synced2[d4Id].reps).toBe(1);
    expect(synced2[d4Id].due).toBe(reviewed!.due);
    expect(synced2[d4Id].stability).toBe(reviewed!.stability);
    // Removed move & its now-unreachable branch are dropped
    expect(synced2[c4Id]).toBeUndefined();
    expect(synced2[`${rep.id}:${epdAfter(['c4', 'Nf6'])}:c4`]).toBeUndefined();
  });
});

describe('getDueCards', () => {
  it('filters cards due at or before now and sorts by due ascending', () => {
    const base: Omit<SrsCardRecord, 'id' | 'due' | 'san'> = {
      repertoireId: 'rep-1',
      repertoireName: 'White',
      color: 'white',
      epd: START_EPD,
      setupMoves: [],
      stability: 0,
      difficulty: 0,
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      state: 0,
    };

    const cards: Record<string, SrsCardRecord> = {
      a: { ...base, id: 'a', san: 'e4', due: 300 },
      b: { ...base, id: 'b', san: 'd4', due: 100 },
      c: { ...base, id: 'c', san: 'c4', due: 200 },
      d: { ...base, id: 'd', san: 'Nf3', due: 301 },
    };

    const due = getDueCards(cards, 300);
    expect(due.map((c) => c.id)).toEqual(['b', 'c', 'a']);
  });
});

describe('previewIntervals and reviewSrsCard', () => {
  function setupSingleCard(): string {
    let rep = createRepertoire('White', 'white');
    rep = addMoveToRepertoire(rep, START_FEN, 'e4')!.repertoire;
    const cards = syncCardsFromRepertoires([rep], new Date(2026, 11, 15, 9, 0, 0).getTime());
    return Object.keys(cards)[0];
  }

  it('previews intervals for grades 1..4 on new and reviewed cards', () => {
    const cardId = setupSingleCard();
    const card = loadSrsCards()[cardId];
    const now = new Date(2026, 11, 15, 9, 0, 0);

    const newPreviews = previewIntervals(card, now);
    expect(newPreviews[1]).toBe('1m');
    expect(newPreviews[2]).toBe('6m');
    expect(newPreviews[3]).toBe('10m');
    expect(newPreviews[4]).toMatch(/^\d+d$/);

    // Graduate to Review via Easy, then preview later when due
    const reviewed = reviewSrsCard(cardId, 4, now)!;
    const later = new Date(reviewed.due);
    const reviewPreviews = previewIntervals(reviewed, later);
    expect(reviewPreviews[1]).toMatch(/m$/);
    expect(reviewPreviews[3]).toMatch(/(d|mo)$/);
    expect(reviewPreviews[4]).toMatch(/(d|mo|y)$/);
  });

  it('returns null for missing cardId without writing review log', () => {
    expect(reviewSrsCard('missing-id', 3, new Date(2026, 11, 15, 9, 0, 0))).toBeNull();
    expect(loadReviewLog()).toEqual({});
  });

  it('updates card schedule, graduates after learning steps, and increments local daily log', () => {
    const cardId = setupSingleCard();
    const t1 = new Date(2026, 11, 15, 9, 0, 0);

    // 1st Good: enters learning step 1 (+10m)
    const afterFirstGood = reviewSrsCard(cardId, 3, t1)!;
    expect(afterFirstGood.reps).toBe(1);
    expect(afterFirstGood.state).toBe(1);
    expect(afterFirstGood.due).toBe(t1.getTime() + 10 * 60_000);
    expect(loadReviewLog()).toEqual({ '2026-12-15': 1 });

    // 2nd Good at +10m: graduates to Review (days)
    const t2 = new Date(afterFirstGood.due);
    const afterSecondGood = reviewSrsCard(cardId, 3, t2)!;
    expect(afterSecondGood.reps).toBe(2);
    expect(afterSecondGood.state).toBe(2);
    expect(afterSecondGood.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(afterSecondGood.due).toBeGreaterThan(t2.getTime() + 23 * 3600_000);
    expect(loadReviewLog()).toEqual({ '2026-12-15': 2 });

    // Lapse with Again later on another day
    const t3 = new Date(2026, 11, 17, 14, 30, 0);
    const afterLapse = reviewSrsCard(cardId, 1, t3)!;
    expect(afterLapse.lapses).toBe(1);
    expect(afterLapse.state).toBe(3); // Relearning
    expect(afterLapse.elapsedDays).toBe(2);
    expect(loadReviewLog()).toEqual({
      '2026-12-15': 2,
      '2026-12-17': 1,
    });
  });

  it('formats multi-month and multi-year intervals cleanly', () => {
    const cardId = setupSingleCard();
    const t0 = new Date(2026, 0, 1, 9, 0, 0);
    let rec = reviewSrsCard(cardId, 4, t0)!;
    for (let i = 0; i < 4; i++) {
      rec = reviewSrsCard(cardId, 4, new Date(rec.due))!;
    }
    const previews = previewIntervals(rec, new Date(rec.due));
    expect(previews[4]).toMatch(/(mo|y)$/);
  });
});

describe('getHeatmapDays and getStreakDays', () => {
  it('builds 84 chronological days by default with intensity levels 0..4', () => {
    const today = new Date(2026, 11, 15, 18, 0, 0);
    const log: Record<string, number> = {
      '2026-12-15': 25,
      '2026-12-14': 12,
      '2026-12-13': 6,
      '2026-12-12': 2,
    };

    const days = getHeatmapDays(log, undefined, today);
    expect(days).toHaveLength(84);
    expect(days[83]).toEqual({ date: '2026-12-15', count: 25, level: 4 });
    expect(days[82]).toEqual({ date: '2026-12-14', count: 12, level: 3 });
    expect(days[81]).toEqual({ date: '2026-12-13', count: 6, level: 2 });
    expect(days[80]).toEqual({ date: '2026-12-12', count: 2, level: 1 });
    expect(days[79]).toEqual({ date: '2026-12-11', count: 0, level: 0 });
    expect(days[0].date).toBe('2026-09-23');
  });

  it('supports custom week counts', () => {
    const today = new Date(2026, 11, 15);
    const days = getHeatmapDays({}, 2, today);
    expect(days).toHaveLength(14);
    expect(days[0].date).toBe('2026-12-02');
    expect(days[13].date).toBe('2026-12-15');
  });

  it('computes consecutive streak days ending today or yesterday', () => {
    const today = new Date(2026, 11, 15, 8, 0, 0);

    expect(getStreakDays({}, today)).toBe(0);
    expect(getStreakDays({ '2026-12-13': 4 }, today)).toBe(0);

    // Active streak from yesterday before today's session
    expect(
      getStreakDays(
        {
          '2026-12-14': 5,
          '2026-12-13': 2,
          '2026-12-11': 10,
        },
        today,
      ),
    ).toBe(2);

    // Includes today once reviewed and stops at gap
    expect(
      getStreakDays(
        {
          '2026-12-15': 1,
          '2026-12-14': 5,
          '2026-12-13': 2,
          '2026-12-11': 10,
        },
        today,
      ),
    ).toBe(3);
  });
});
