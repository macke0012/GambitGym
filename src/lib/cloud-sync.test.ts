import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRepertoire, loadRepertoires, saveRepertoires, addMoveToRepertoire } from './repertoire';
import { START_FEN } from './chess-utils';
import { loadStudyProgress, recordVariationResult } from './study-progress';
import {
  exportLocalBackup,
  importLocalBackup,
  loadCloudSession,
  mergeRepertoires,
  signInWithEmail,
  signOutCloud,
  signUpWithEmail,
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

    const backupJson = JSON.stringify(exportLocalBackup());

    // Simulate a second browser with another repertoire and another mastered line
    let otherRep = createRepertoire('My Caro-Kann', 'black');
    otherRep = addMoveToRepertoire(otherRep, START_FEN, 'e4')!.repertoire;
    saveRepertoires([otherRep]);
    recordVariationResult(localRep.id, 'line-2', true);

    const res = importLocalBackup(backupJson);
    expect(res.repertoiresCount).toBe(2);
    expect(res.masteredLinesCount).toBe(2);
    expect(loadRepertoires().map((r) => r.name)).toContain('My Sicilian');
    expect(loadStudyProgress()[localRep.id].masteredLineIds.sort()).toEqual(['line-1', 'line-2']);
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

    let remoteRep = createRepertoire('Cloud Line', 'black');
    remoteRep = addMoveToRepertoire(remoteRep, START_FEN, 'e4')!.repertoire;

    let pushedBody: Record<string, unknown> | null = null;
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
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('/rest/v1/user_sync') && init?.method === 'POST') {
        pushedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response('', { status: 201 });
      }
      return new Response('', { status: 200 });
    };

    const session = await signInWithEmail('player@chess.test', 'password', {
      config: TEST_CFG,
      fetchFn: mockFetch,
    });
    expect(session.user.email).toBe('player@chess.test');
    expect(loadRepertoires()).toHaveLength(2);
    expect(loadStudyProgress()['rep-shared'].masteredLineIds.sort()).toEqual(['cloud-var', 'local-var']);
    expect(pushedBody).not.toBeNull();

    await signOutCloud({ config: TEST_CFG, fetchFn: mockFetch });
    expect(loadCloudSession()).toBeNull();
    // Local data stays intact after signing out
    expect(loadRepertoires()).toHaveLength(2);
  });
});
