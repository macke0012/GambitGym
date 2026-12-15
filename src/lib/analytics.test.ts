import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ANON_ID_KEY,
  VISIT_SESSION_KEY,
  getOrCreateAnonId,
  recordVisitOncePerSession,
  trackFeatureUsed,
  trackOpeningPractice,
} from './analytics';
import type { CloudConfig } from './cloud-sync';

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

describe('analytics (anonymous telemetry)', () => {
  it('generates and reuses a persistent anonymous UUID with no personal fields', () => {
    const local = createMemoryStorage();
    vi.stubGlobal('localStorage', local);

    const id1 = getOrCreateAnonId();
    const id2 = getOrCreateAnonId();
    expect(id1).toBe(id2);
    expect(id1).toMatch(/^[0-9a-f-]{16,64}$/);
    expect(local.getItem(ANON_ID_KEY)).toBe(id1);
  });

  it('logs a visit once per session and posts opening practice & feature events', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    const sess = createMemoryStorage();
    vi.stubGlobal('sessionStorage', sess);

    const posted: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      posted.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response('', { status: 201 });
    };

    expect(await recordVisitOncePerSession({ config: TEST_CFG, fetchFn: mockFetch })).toBe(true);
    expect(await recordVisitOncePerSession({ config: TEST_CFG, fetchFn: mockFetch })).toBe(false);
    expect(sess.getItem(VISIT_SESSION_KEY)).toBe('1');

    expect(
      await trackOpeningPractice(
        { id: 'C50-italian', name: 'Italian Game', eco: 'C50' },
        'white',
        'explore',
        { config: TEST_CFG, fetchFn: mockFetch },
      ),
    ).toBe(true);

    // Same opening within 10s is deduplicated
    expect(
      await trackOpeningPractice(
        { id: 'C50-italian', name: 'Italian Game', eco: 'C50' },
        'white',
        'explore',
        { config: TEST_CFG, fetchFn: mockFetch },
      ),
    ).toBe(false);

    expect(await trackFeatureUsed('game_review', { config: TEST_CFG, fetchFn: mockFetch })).toBe(true);

    expect(posted).toHaveLength(3);
    expect(posted[0]).toMatchObject({ event_type: 'visit' });
    expect(posted[1]).toMatchObject({
      event_type: 'opening_practice',
      opening_id: 'C50-italian',
      opening_name: 'Italian Game',
      eco: 'C50',
      color: 'white',
      mode: 'explore',
    });
    expect(posted[2]).toMatchObject({
      event_type: 'feature_used',
      feature: 'game_review',
    });

    // Ensure zero email/user_id/name keys exist on telemetry rows
    for (const row of posted) {
      expect('email' in row).toBe(false);
      expect('user_id' in row).toBe(false);
    }
  });
});
