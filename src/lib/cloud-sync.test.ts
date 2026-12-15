import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SrsCardRecord } from '../types';
import { createRepertoire, loadRepertoires, saveRepertoires, addMoveToRepertoire } from './repertoire';
import { START_EPD, START_FEN } from './chess-utils';
import { loadReviewLog, loadSrsCards, saveReviewLog, saveSrsCards } from './srs';
import { loadStudyProgress, recordVariationResult } from './study-progress';
import {
  completeCloudAuthFromUrl,
  exportLocalBackup,
  fetchEnabledOAuthProviders,
  importLocalBackup,
  loadCloudSession,
  mergeRepertoires,
  signInWithEmail,
  signOutCloud,
  signUpWithEmail,
  startOAuthSignIn,
  type CloudConfig,
} from './cloud-sync';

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

const TEST_CFG: CloudConfig = {
  url: 'https://example.supabase.co',
  anonKey: 'anon-key-123',
};

function makeSrsCard(id: string, overrides: Partial<SrsCardRecord> = {}): SrsCardRecord {
  return {
    id,
    repertoireId: 'rep-1',
    repertoireName: 'Test Repertoire',
    color: 'white',
    epd: START_EPD,
    san: 'e4',
    setupMoves: [],
    due: 1_700_000_000_000,
    stability: 2.5,
    difficulty: 5,
    elapsedDays: 0,
    scheduledDays: 1,
    reps: 1,
    lapses: 0,
    state: 2,
    lastReview: 1_699_900_000_000,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('cloud-sync', () => {
  it('exports and merges local JSON backups without losing data', () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    let localRep = createRepertoire('My Sicilian', 'white');
    localRep = addMoveToRepertoire(localRep, START_FEN, 'e4')!.repertoire;
    saveRepertoires([localRep]);
    recordVariationResult(localRep.id, 'line-1', true);

    const backupSharedOlder = makeSrsCard('card-shared', { reps: 1, lastReview: 1000 });
    const backupOnlyCard = makeSrsCard('card-backup-only', { san: 'd4', reps: 2 });
    saveSrsCards({
      [backupSharedOlder.id]: backupSharedOlder,
      [backupOnlyCard.id]: backupOnlyCard,
    });
    saveReviewLog({ '2026-01-01': 5, '2026-01-02': 2 });

    const exported = exportLocalBackup();
    expect(Object.keys(exported.srsCards ?? {})).toEqual(['card-shared', 'card-backup-only']);
    expect(exported.reviewLog).toEqual({ '2026-01-01': 5, '2026-01-02': 2 });
    const backupJson = JSON.stringify(exported);

    // Simulate a second browser with another repertoire, mastered line, newer card reps, and review log
    let otherRep = createRepertoire('My Caro-Kann', 'black');
    otherRep = addMoveToRepertoire(otherRep, START_FEN, 'e4')!.repertoire;
    saveRepertoires([otherRep]);
    recordVariationResult(localRep.id, 'line-2', true);

    const localSharedNewer = makeSrsCard('card-shared', { reps: 4, lastReview: 2000 });
    const localOnlyCard = makeSrsCard('card-local-only', { san: 'c4', reps: 1 });
    saveSrsCards({
      [localSharedNewer.id]: localSharedNewer,
      [localOnlyCard.id]: localOnlyCard,
    });
    saveReviewLog({ '2026-01-01': 3, '2026-01-03': 7 });

    const res = importLocalBackup(backupJson);
    expect(res.repertoiresCount).toBe(2);
    expect(res.masteredLinesCount).toBe(2);
    expect(loadRepertoires().map((r) => r.name)).toContain('My Sicilian');
    expect(loadStudyProgress()[localRep.id].masteredLineIds.sort()).toEqual(['line-1', 'line-2']);

    const mergedCards = loadSrsCards();
    expect(Object.keys(mergedCards).sort()).toEqual([
      'card-backup-only',
      'card-local-only',
      'card-shared',
    ]);
    expect(mergedCards['card-shared'].reps).toBe(4);
    expect(loadReviewLog()).toEqual({
      '2026-01-01': 5,
      '2026-01-02': 2,
      '2026-01-03': 7,
    });
  });

  it('imports legacy v1 backups without srsCards or reviewLog while keeping local SRS data', () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    const localCard = makeSrsCard('card-keep', { reps: 3 });
    saveSrsCards({ [localCard.id]: localCard });
    saveReviewLog({ '2026-02-01': 4 });

    const legacyBackup = JSON.stringify({
      version: 1,
      exportedAt: 123456,
      repertoires: [],
      progress: {},
    });

    const res = importLocalBackup(legacyBackup);
    expect(res.repertoiresCount).toBe(0);
    expect(loadSrsCards()).toEqual({ [localCard.id]: localCard });
    expect(loadReviewLog()).toEqual({ '2026-02-01': 4 });
  });

  it('drops redundant empty default shells when merging repertoires', () => {
    const emptyDefault = createRepertoire('White Repertoire', 'white');
    let realWhite = createRepertoire('1. e4 Main', 'white');
    realWhite = addMoveToRepertoire(realWhite, START_FEN, 'e4')!.repertoire;

    const merged = mergeRepertoires([emptyDefault], [realWhite]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe(realWhite.id);
  });

  it('signs up and handles email confirmation flow', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ id: 'u1', email: 'a@b.com' }), { status: 200 });

    const res = await signUpWithEmail('a@b.com', 'secret123', { config: TEST_CFG, fetchFn: mockFetch });
    expect(res.needsEmailConfirmation).toBe(true);
    expect(res.session).toBeNull();
  });

  it('signs in, merges remote studies + progress, and keeps local data on sign out', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    let localRep = createRepertoire('Local Line', 'white');
    localRep = addMoveToRepertoire(localRep, START_FEN, 'd4')!.repertoire;
    saveRepertoires([localRep]);
    recordVariationResult('rep-shared', 'local-var', true);

    const localConflictCard = makeSrsCard('card-conflict', { reps: 2, lastReview: 1000 });
    const localOnlyCard = makeSrsCard('card-local', { san: 'd4', reps: 1 });
    saveSrsCards({
      [localConflictCard.id]: localConflictCard,
      [localOnlyCard.id]: localOnlyCard,
    });
    saveReviewLog({ '2026-03-01': 6, '2026-03-02': 1 });

    let remoteRep = createRepertoire('Cloud Line', 'black');
    remoteRep = addMoveToRepertoire(remoteRep, START_FEN, 'e4')!.repertoire;
    const remoteConflictCard = makeSrsCard('card-conflict', { reps: 5, lastReview: 3000 });
    const remoteOnlyCard = makeSrsCard('card-remote', { san: 'c5', reps: 3 });

    let selectUrl = '';
    const pushed: { body: Record<string, unknown> | null } = { body: null };
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/auth/v1/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'tok-1',
            refresh_token: 'ref-1',
            expires_in: 3600,
            user: { id: 'user-1', email: 'player@chess.test' },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/rest/v1/user_sync') && (!init?.method || init.method === 'GET')) {
        selectUrl = url;
        return new Response(
          JSON.stringify([
            {
              repertoires: [remoteRep],
              progress: {
                'rep-shared': {
                  masteredLineIds: ['cloud-var'],
                  cleanRuns: 1,
                  totalRuns: 1,
                  lastPracticedAt: 500,
                },
              },
              srs_cards: {
                [remoteConflictCard.id]: remoteConflictCard,
                [remoteOnlyCard.id]: remoteOnlyCard,
              },
              review_log: {
                '2026-03-01': 4,
                '2026-03-02': 9,
                '2026-03-03': 3,
              },
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('/rest/v1/user_sync') && init?.method === 'POST') {
        pushed.body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response('', { status: 201 });
      }
      return new Response('', { status: 200 });
    };

    const session = await signInWithEmail('player@chess.test', 'password', {
      config: TEST_CFG,
      fetchFn: mockFetch,
    });
    expect(session.user.email).toBe('player@chess.test');
    expect(selectUrl).toContain('select=repertoires,progress,settings,game_accounts,srs_cards,review_log');
    expect(loadRepertoires()).toHaveLength(2);
    expect(loadStudyProgress()['rep-shared'].masteredLineIds.sort()).toEqual(['cloud-var', 'local-var']);

    const mergedCards = loadSrsCards();
    expect(Object.keys(mergedCards).sort()).toEqual(['card-conflict', 'card-local', 'card-remote']);
    expect(mergedCards['card-conflict'].reps).toBe(5);
    expect(loadReviewLog()).toEqual({
      '2026-03-01': 6,
      '2026-03-02': 9,
      '2026-03-03': 3,
    });

    expect(pushed.body).not.toBeNull();
    expect(pushed.body?.srs_cards).toEqual(mergedCards);
    expect(pushed.body?.review_log).toEqual({
      '2026-03-01': 6,
      '2026-03-02': 9,
      '2026-03-03': 3,
    });

    await signOutCloud({ config: TEST_CFG, fetchFn: mockFetch });
    expect(loadCloudSession()).toBeNull();
    // Local data stays intact after signing out
    expect(loadRepertoires()).toHaveLength(2);
    expect(Object.keys(loadSrsCards())).toHaveLength(3);
  });

  it('passes origin redirect_to on browser signUpWithEmail and completes hash confirmation callback', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    let replaceCalledWith = '';
    const mockHistory = {
      state: null,
      replaceState: (_s: unknown, _t: string, url: string) => {
        replaceCalledWith = url;
      },
    };
    const mockWindow = {
      location: {
        protocol: 'https:',
        origin: 'https://gambitgym-green.vercel.app',
        href: 'https://gambitgym-green.vercel.app/#access_token=jwt-abc&refresh_token=ref-xyz&expires_in=3600&token_type=bearer&type=signup',
        hash: '#access_token=jwt-abc&refresh_token=ref-xyz&expires_in=3600&token_type=bearer&type=signup',
        search: '',
      },
    };
    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('history', mockHistory);

    let signupUrl = '';
    let userHeaders: Record<string, string> = {};
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/auth/v1/signup')) {
        signupUrl = url;
        return new Response(JSON.stringify({ id: 'u-conf', email: 'rook@chess.test' }), { status: 200 });
      }
      if (url.endsWith('/auth/v1/user')) {
        userHeaders = (init?.headers ?? {}) as Record<string, string>;
        return new Response(JSON.stringify({ id: 'u-conf', email: 'rook@chess.test' }), { status: 200 });
      }
      if (url.includes('/rest/v1/user_sync') && (!init?.method || init.method === 'GET')) {
        return new Response('[]', { status: 200 });
      }
      if (url.includes('/rest/v1/user_sync') && init?.method === 'POST') {
        return new Response('', { status: 201 });
      }
      return new Response('', { status: 200 });
    };

    const signupRes = await signUpWithEmail('rook@chess.test', 'secret123', {
      config: TEST_CFG,
      fetchFn: mockFetch,
    });
    expect(signupRes.needsEmailConfirmation).toBe(true);
    expect(signupUrl).toContain('?redirect_to=https%3A%2F%2Fgambitgym-green.vercel.app');

    const callbackRes = await completeCloudAuthFromUrl({ config: TEST_CFG, fetchFn: mockFetch });
    expect(callbackRes).toEqual({ status: 'signed-in', email: 'rook@chess.test' });
    expect(userHeaders.Authorization).toBe('Bearer jwt-abc');
    expect(replaceCalledWith).toBe('/');
    expect(loadCloudSession()?.user.email).toBe('rook@chess.test');
  });

  it('surfaces error_description from Supabase confirmation error redirect and clears hash', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    let cleaned = '';
    vi.stubGlobal('window', {
      location: {
        protocol: 'https:',
        origin: 'https://gambitgym-green.vercel.app',
        href: 'https://gambitgym-green.vercel.app/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
        hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
        search: '',
      },
    });
    vi.stubGlobal('history', {
      state: null,
      replaceState: (_s: unknown, _t: string, url: string) => {
        cleaned = url;
      },
    });

    await expect(completeCloudAuthFromUrl({ config: TEST_CFG })).rejects.toThrow(
      'Email link is invalid or has expired',
    );
    expect(cleaned).toBe('/');
  });

  it('discovers enabled OAuth providers from Supabase settings and starts Google OAuth redirect', async () => {
    const enabledFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ external: { google: true, email: true } }), { status: 200 });
    expect(await fetchEnabledOAuthProviders({ config: TEST_CFG, fetchFn: enabledFetch })).toEqual([
      'google',
    ]);

    const disabledFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ external: { google: false, email: true } }), { status: 200 });
    expect(await fetchEnabledOAuthProviders({ config: TEST_CFG, fetchFn: disabledFetch })).toEqual([]);

    let assignedUrl = '';
    vi.stubGlobal('window', {
      location: {
        protocol: 'https:',
        origin: 'https://gambitgym-green.vercel.app',
        assign: (url: string) => {
          assignedUrl = url;
        },
      },
    });
    startOAuthSignIn('google', { config: TEST_CFG });
    expect(assignedUrl).toBe(
      'https://example.supabase.co/auth/v1/authorize?provider=google&redirect_to=https%3A%2F%2Fgambitgym-green.vercel.app',
    );
  });
});
