import type {
  AdminStats,
  Announcement,
  AnnouncementCtaView,
  AnnouncementTone,
} from '../types';
import {
  ensureFreshSession,
  getCloudConfig,
  loadCloudSession,
  type CloudCallOptions,
} from './cloud-sync';

export const DISMISSED_ANNOUNCEMENTS_KEY = 'opening-trainer.dismissed-announcements.v1';

export function loadDismissedAnnouncementIds(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(DISMISSED_ANNOUNCEMENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function dismissAnnouncementId(id: string): void {
  try {
    const prev = loadDismissedAnnouncementIds();
    if (prev.includes(id)) return;
    const next = [...prev, id].slice(-100);
    globalThis.localStorage?.setItem(DISMISSED_ANNOUNCEMENTS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage failures
  }
}

/** Fetch active broadcast announcements for visitors on entry (`anon` + `authenticated`). */
export async function fetchActiveAnnouncements(opts: CloudCallOptions = {}): Promise<Announcement[]> {
  const cfg = opts.config ?? getCloudConfig();
  if (!cfg) return [];
  const fetchImpl = opts.fetchFn ?? fetch;
  try {
    const res = await fetchImpl(
      `${cfg.url}/rest/v1/announcements?active=eq.true&order=created_at.desc&limit=10`,
      { headers: { apikey: cfg.anonKey } },
    );
    if (!res.ok) return [];
    const rows = (await res.json().catch(() => [])) as unknown;
    return Array.isArray(rows) ? (rows as Announcement[]) : [];
  } catch {
    return [];
  }
}

async function adminHeaders(opts: CloudCallOptions = {}) {
  const cfg = opts.config ?? getCloudConfig();
  if (!cfg) throw new Error('Cloud sync is not configured.');
  const fetchImpl = opts.fetchFn ?? fetch;
  const session = await ensureFreshSession(cfg, fetchImpl);
  return {
    cfg,
    fetchImpl,
    headers: {
      'Content-Type': 'application/json',
      apikey: cfg.anonKey,
      Authorization: `Bearer ${session.accessToken}`,
    },
  };
}

/** Verify whether the currently signed-in account is in `public.admins`. */
export async function checkIsAdmin(opts: CloudCallOptions = {}): Promise<boolean> {
  const cfg = opts.config ?? getCloudConfig();
  if (!cfg || !loadCloudSession()) return false;
  try {
    const { fetchImpl, headers } = await adminHeaders(opts);
    const res = await fetchImpl(`${cfg.url}/rest/v1/rpc/is_admin`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    if (!res.ok) return false;
    const val = (await res.json().catch(() => false)) as unknown;
    return val === true;
  } catch {
    return false;
  }
}

export async function fetchAdminStats(
  days = 30,
  opts: CloudCallOptions = {},
): Promise<AdminStats> {
  const { cfg, fetchImpl, headers } = await adminHeaders(opts);
  const res = await fetchImpl(`${cfg.url}/rest/v1/rpc/get_admin_stats`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ days }),
  });
  const body = (await res.json().catch(() => null)) as AdminStats | { message?: string } | null;
  if (!res.ok || !body || typeof (body as AdminStats).uniqueVisitorsTotal !== 'number') {
    throw new Error(
      (body as { message?: string } | null)?.message || `Could not load stats (HTTP ${res.status}).`,
    );
  }
  return body as AdminStats;
}

export async function fetchAllAnnouncementsAdmin(
  opts: CloudCallOptions = {},
): Promise<Announcement[]> {
  const { cfg, fetchImpl, headers } = await adminHeaders(opts);
  const res = await fetchImpl(`${cfg.url}/rest/v1/announcements?order=created_at.desc`, {
    headers,
  });
  if (!res.ok) {
    throw new Error(`Could not load announcements (HTTP ${res.status}).`);
  }
  const rows = (await res.json().catch(() => [])) as Announcement[];
  return Array.isArray(rows) ? rows : [];
}

export interface CreateAnnouncementInput {
  title: string;
  body: string;
  tone: AnnouncementTone;
  ctaLabel?: string;
  ctaView?: AnnouncementCtaView | null;
  active?: boolean;
}

export async function createAnnouncement(
  input: CreateAnnouncementInput,
  opts: CloudCallOptions = {},
): Promise<Announcement> {
  const { cfg, fetchImpl, headers } = await adminHeaders(opts);
  const res = await fetchImpl(`${cfg.url}/rest/v1/announcements`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify({
      title: input.title.trim(),
      body: input.body.trim(),
      tone: input.tone,
      cta_label: input.ctaLabel?.trim() || null,
      cta_view: input.ctaView || null,
      active: input.active ?? true,
    }),
  });
  const rows = (await res.json().catch(() => null)) as Announcement[] | { message?: string } | null;
  if (!res.ok || !Array.isArray(rows) || !rows[0]) {
    throw new Error(
      (rows as { message?: string } | null)?.message || `Could not create announcement (HTTP ${res.status}).`,
    );
  }
  return rows[0];
}

export async function updateAnnouncement(
  id: string,
  patch: Partial<Pick<Announcement, 'title' | 'body' | 'tone' | 'cta_label' | 'cta_view' | 'active'>>,
  opts: CloudCallOptions = {},
): Promise<Announcement> {
  const { cfg, fetchImpl, headers } = await adminHeaders(opts);
  const res = await fetchImpl(
    `${cfg.url}/rest/v1/announcements?id=eq.${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify(patch),
    },
  );
  const rows = (await res.json().catch(() => null)) as Announcement[] | { message?: string } | null;
  if (!res.ok || !Array.isArray(rows) || !rows[0]) {
    throw new Error(
      (rows as { message?: string } | null)?.message || `Could not update announcement (HTTP ${res.status}).`,
    );
  }
  return rows[0];
}

export async function deleteAnnouncement(id: string, opts: CloudCallOptions = {}): Promise<void> {
  const { cfg, fetchImpl, headers } = await adminHeaders(opts);
  const res = await fetchImpl(
    `${cfg.url}/rest/v1/announcements?id=eq.${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      headers,
    },
  );
  if (!res.ok) {
    throw new Error(`Could not delete announcement (HTTP ${res.status}).`);
  }
}
