import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveCloudSession, type CloudConfig } from './cloud-sync';
import {
  checkIsAdmin,
  createAnnouncement,
  deleteAnnouncement,
  dismissAnnouncementId,
  fetchActiveAnnouncements,
  fetchAdminStats,
  loadDismissedAnnouncementIds,
  updateAnnouncement,
} from './admin';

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

describe('admin & announcements API', () => {
  it('stores and reads dismissed announcement ids and fetches active public announcements', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());

    dismissAnnouncementId('ann-1');
    dismissAnnouncementId('ann-1');
    dismissAnnouncementId('ann-2');
    expect(loadDismissedAnnouncementIds()).toEqual(['ann-1', 'ann-2']);

    const mockFetch: typeof fetch = async (input) => {
      expect(String(input)).toContain('/rest/v1/announcements?active=eq.true');
      return new Response(
        JSON.stringify([
          {
            id: 'ann-3',
            title: 'Game Review is live',
            body: 'Check move tiers and explanations in My Games.',
            tone: 'feature',
            cta_label: 'Try Game Review',
            cta_view: 'games',
            active: true,
            created_at: '2026-12-15T00:00:00Z',
          },
        ]),
        { status: 200 },
      );
    };

    const list = await fetchActiveAnnouncements({ config: TEST_CFG, fetchFn: mockFetch });
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe('Game Review is live');
  });

  it('checks admin role, loads aggregate stats, and manages announcements when authenticated', async () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    saveCloudSession({
      user: { id: 'admin-uuid', email: 'admin@test.dev' },
      accessToken: 'jwt-admin',
      refreshToken: 'ref-admin',
      expiresAt: Date.now() + 3600_000,
    });

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/rpc/is_admin')) {
        return new Response('true', { status: 200 });
      }
      if (url.endsWith('/rpc/get_admin_stats')) {
        return new Response(
          JSON.stringify({
            windowDays: 30,
            uniqueVisitorsTotal: 142,
            uniqueVisitorsToday: 18,
            uniqueVisitors7d: 64,
            uniqueVisitors30d: 142,
            totalVisits: 310,
            totalPracticeSessions: 820,
            totalGameReviews: 95,
            totalCloudAccounts: 24,
            activeSyncedAccounts7d: 14,
            totalSyncedRepertoires: 51,
            totalSyncedSrsCards: 620,
            colorSplit: { white: 460, black: 360 },
            topOpenings: [
              {
                eco: 'C50',
                openingName: 'Italian Game',
                openingId: 'C50-italian-game',
                count: 112,
                whiteCount: 74,
                blackCount: 38,
              },
            ],
            featureCounts: [{ feature: 'game_review', count: 95 }],
            dailyActivity: [{ day: '2026-12-15', uniqueVisitors: 18, practiceSessions: 41 }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/rest/v1/announcements') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify([{ id: 'ann-new', created_at: '2026-12-15T01:00:00Z', ...parsed }]),
          { status: 201 },
        );
      }
      if (url.includes('/rest/v1/announcements?id=eq.ann-new') && init?.method === 'PATCH') {
        return new Response(
          JSON.stringify([
            {
              id: 'ann-new',
              title: 'Broadcast',
              body: 'Hello!',
              tone: 'info',
              cta_label: null,
              cta_view: null,
              active: false,
              created_at: '2026-12-15T01:00:00Z',
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('/rest/v1/announcements?id=eq.ann-new') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return new Response('', { status: 404 });
    };

    expect(await checkIsAdmin({ config: TEST_CFG, fetchFn: mockFetch })).toBe(true);
    const stats = await fetchAdminStats(30, { config: TEST_CFG, fetchFn: mockFetch });
    expect(stats.uniqueVisitorsTotal).toBe(142);
    expect(stats.topOpenings[0].openingName).toBe('Italian Game');

    const created = await createAnnouncement(
      { title: 'Broadcast', body: 'Hello!', tone: 'info' },
      { config: TEST_CFG, fetchFn: mockFetch },
    );
    expect(created.id).toBe('ann-new');

    const updated = await updateAnnouncement('ann-new', { active: false }, { config: TEST_CFG, fetchFn: mockFetch });
    expect(updated.active).toBe(false);

    await expect(
      deleteAnnouncement('ann-new', { config: TEST_CFG, fetchFn: mockFetch }),
    ).resolves.toBeUndefined();
  });
});
