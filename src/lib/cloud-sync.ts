// Optional cloud account creation and cross-device sync (Supabase Auth + Postgres REST)
// layered on top of localStorage, plus zero-backend JSON backup export/import.
import { useSyncExternalStore } from 'react';
import type { ExplorerSettings, Repertoire, SrsCardRecord } from '../types';
import { loadSavedGameAccounts, saveGameAccounts, type SavedGameAccounts } from './recent-games';
import { loadRepertoires, saveRepertoires } from './repertoire';
import { getExplorerSettings, setExplorerSettings } from './settings';
import {
  loadReviewLog,
  loadSrsCards,
  mergeReviewLogs,
  mergeSrsCards,
  saveReviewLog,
  saveSrsCards,
} from './srs';
import {
  loadStudyProgress,
  mergeStudyProgress,
  saveStudyProgress,
  type StudyProgressMap,
} from './study-progress';

export const CLOUD_SESSION_KEY = 'opening-trainer:cloud-session:v1';

export interface CloudConfig {
  url: string;
  anonKey: string;
}

export interface CloudUser {
  id: string;
  email: string;
}

export interface CloudSession {
  user: CloudUser;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  lastSyncedAt?: number;
}

export interface CloudBackupPayload {
  version: 1;
  exportedAt: number;
  repertoires: Repertoire[];
  progress: StudyProgressMap;
  settings: ExplorerSettings;
  gameAccounts: SavedGameAccounts;
  srsCards?: Record<string, SrsCardRecord>;
  reviewLog?: Record<string, number>;
}

export interface CloudCallOptions {
  config?: CloudConfig | null;
  fetchFn?: typeof fetch;
}

/** Read Supabase config from Vite build-time env vars (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY). */
export function getCloudConfig(): CloudConfig | null {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const url = env?.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '');
    const anonKey = env?.VITE_SUPABASE_ANON_KEY?.trim();
    if (!url || !anonKey) return null;
    return { url, anonKey };
  } catch {
    return null;
  }
}

export function isCloudConfigured(config: CloudConfig | null = getCloudConfig()): boolean {
  return Boolean(config?.url && config?.anonKey);
}

// --- reactive session store ---------------------------------------------------------------------

const sessionListeners = new Set<() => void>();
let cachedRawSession: string | null | undefined;
let cachedSessionValue: CloudSession | null = null;

function notifySessionListeners(): void {
  cachedRawSession = undefined;
  for (const fn of sessionListeners) fn();
}

export function loadCloudSession(): CloudSession | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(CLOUD_SESSION_KEY);
    if (raw === cachedRawSession) return cachedSessionValue;
    cachedRawSession = raw;
    if (!raw) {
      cachedSessionValue = null;
      return null;
    }
    const o = JSON.parse(raw) as Partial<CloudSession>;
    if (
      !o ||
      typeof o.accessToken !== 'string' ||
      typeof o.refreshToken !== 'string' ||
      !o.user ||
      typeof o.user.id !== 'string' ||
      typeof o.user.email !== 'string'
    ) {
      cachedSessionValue = null;
      return null;
    }
    cachedSessionValue = {
      user: { id: o.user.id, email: o.user.email },
      accessToken: o.accessToken,
      refreshToken: o.refreshToken,
      expiresAt: typeof o.expiresAt === 'number' ? o.expiresAt : 0,
      ...(typeof o.lastSyncedAt === 'number' ? { lastSyncedAt: o.lastSyncedAt } : {}),
    };
    return cachedSessionValue;
  } catch {
    return null;
  }
}

export function saveCloudSession(session: CloudSession | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (session === null) localStorage.removeItem(CLOUD_SESSION_KEY);
    else localStorage.setItem(CLOUD_SESSION_KEY, JSON.stringify(session));
    notifySessionListeners();
  } catch {
    // ignore storage errors
  }
}

export function useCloudSession(): CloudSession | null {
  return useSyncExternalStore(
    (cb) => {
      sessionListeners.add(cb);
      return () => sessionListeners.delete(cb);
    },
    loadCloudSession,
    () => null,
  );
}

// --- smart merging & portable JSON backup -------------------------------------------------------

function isDefaultEmptyShell(r: Repertoire): boolean {
  return (
    Object.keys(r.nodes).length === 0 &&
    (r.name === 'White Repertoire' || r.name === 'Black Repertoire')
  );
}

/** Merge local and remote repertoires by id, keeping the newest `updatedAt` and dropping redundant empty defaults. */
export function mergeRepertoires(local: Repertoire[], remote: Repertoire[]): Repertoire[] {
  const byId = new Map<string, Repertoire>();
  for (const r of remote) byId.set(r.id, r);
  for (const r of local) {
    const existing = byId.get(r.id);
    if (!existing || r.updatedAt >= existing.updatedAt) {
      byId.set(r.id, r);
    }
  }
  const combined = [...byId.values()];
  const colorsWithContent = new Set(
    combined.filter((r) => Object.keys(r.nodes).length > 0).map((r) => r.color),
  );
  const filtered = combined.filter((r) => !(isDefaultEmptyShell(r) && colorsWithContent.has(r.color)));
  return filtered.length > 0 ? filtered : combined;
}

/** Export all local repertoires, study progress, settings, game usernames, and FSRS data as a JSON-serializable backup. */
export function exportLocalBackup(): CloudBackupPayload {
  return {
    version: 1,
    exportedAt: Date.now(),
    repertoires: loadRepertoires(),
    progress: loadStudyProgress(),
    settings: getExplorerSettings(),
    gameAccounts: loadSavedGameAccounts(),
    srsCards: loadSrsCards(),
    reviewLog: loadReviewLog(),
  };
}

/** Merge an exported JSON backup into localStorage without overwriting newer local edits. */
export function importLocalBackup(jsonText: string): {
  repertoiresCount: number;
  masteredLinesCount: number;
} {
  const parsed = JSON.parse(jsonText) as Partial<CloudBackupPayload>;
  if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
    throw new Error('Unrecognized backup file format.');
  }

  const remoteReps = Array.isArray(parsed.repertoires)
    ? parsed.repertoires.filter(
        (r): r is Repertoire =>
          Boolean(r && typeof r === 'object' && typeof r.id === 'string' && typeof r.nodes === 'object'),
      )
    : [];
  const mergedReps = mergeRepertoires(loadRepertoires(), remoteReps);
  saveRepertoires(mergedReps);

  const remoteProgress =
    parsed.progress && typeof parsed.progress === 'object' && !Array.isArray(parsed.progress)
      ? (parsed.progress as StudyProgressMap)
      : {};
  const mergedProgress = mergeStudyProgress(loadStudyProgress(), remoteProgress);
  saveStudyProgress(mergedProgress);

  const remoteSrsCards =
    parsed.srsCards && typeof parsed.srsCards === 'object' && !Array.isArray(parsed.srsCards)
      ? (parsed.srsCards as Record<string, SrsCardRecord>)
      : {};
  const mergedSrsCards = mergeSrsCards(loadSrsCards(), remoteSrsCards);
  saveSrsCards(mergedSrsCards);

  const remoteReviewLog =
    parsed.reviewLog && typeof parsed.reviewLog === 'object' && !Array.isArray(parsed.reviewLog)
      ? (parsed.reviewLog as Record<string, number>)
      : {};
  const mergedReviewLog = mergeReviewLogs(loadReviewLog(), remoteReviewLog);
  saveReviewLog(mergedReviewLog);

  if (parsed.gameAccounts && typeof parsed.gameAccounts === 'object') {
    const cur = loadSavedGameAccounts();
    saveGameAccounts({
      platform: cur.lichess || cur.chesscom ? cur.platform : parsed.gameAccounts.platform ?? 'lichess',
      lichess: cur.lichess || parsed.gameAccounts.lichess || '',
      chesscom: cur.chesscom || parsed.gameAccounts.chesscom || '',
    });
  }

  if (parsed.settings && typeof parsed.settings === 'object') {
    // Only fill settings if user hasn't customized or keep current
    setExplorerSettings({ ...parsed.settings, ...getExplorerSettings() });
  }

  const masteredLinesCount = Object.values(mergedProgress).reduce(
    (sum, p) => sum + p.masteredLineIds.length,
    0,
  );
  return { repertoiresCount: mergedReps.length, masteredLinesCount };
}

// --- Supabase Auth + Sync -----------------------------------------------------------------------

function requireConfig(config?: CloudConfig | null): CloudConfig {
  const resolved = config ?? getCloudConfig();
  if (!resolved) {
    throw new Error('Cloud sync is not configured on this deployment.');
  }
  return resolved;
}

interface SupabaseAuthResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user?: { id?: string; email?: string };
  msg?: string;
  error_description?: string;
  error?: string;
}

function authErrorMessage(body: SupabaseAuthResponse | null, status: number): string {
  return (
    body?.error_description ||
    body?.msg ||
    body?.error ||
    `Authentication failed (HTTP ${status}).`
  );
}

function sessionFromAuthResponse(body: SupabaseAuthResponse, fallbackEmail?: string): CloudSession | null {
  if (!body.access_token || !body.refresh_token || !body.user?.id) return null;
  const expiresIn = typeof body.expires_in === 'number' ? body.expires_in : 3600;
  return {
    user: {
      id: body.user.id,
      email: body.user.email ?? fallbackEmail ?? '',
    },
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

export type CloudOAuthProvider = 'google';

function browserOriginRedirectParam(): string {
  try {
    if (typeof window !== 'undefined' && /^https?:$/.test(window.location?.protocol ?? '')) {
      return `redirect_to=${encodeURIComponent(window.location.origin)}`;
    }
  } catch {
    // non-browser environment
  }
  return '';
}

export async function signUpWithEmail(
  email: string,
  password: string,
  opts: CloudCallOptions = {},
): Promise<{ session: CloudSession | null; needsEmailConfirmation: boolean }> {
  const cfg = requireConfig(opts.config);
  const fetchImpl = opts.fetchFn ?? fetch;

  const redirectParam = browserOriginRedirectParam();
  const redirectQuery = redirectParam ? `?${redirectParam}` : '';

  const res = await fetchImpl(`${cfg.url}/auth/v1/signup${redirectQuery}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: cfg.anonKey,
    },
    body: JSON.stringify({ email: email.trim(), password }),
  });

  const body = (await res.json().catch(() => null)) as SupabaseAuthResponse | null;
  if (!res.ok) throw new Error(authErrorMessage(body, res.status));

  const session = body ? sessionFromAuthResponse(body, email.trim()) : null;
  if (session) {
    saveCloudSession(session);
    await syncWithCloud(opts).catch(() => {});
    return { session: loadCloudSession(), needsEmailConfirmation: false };
  }
  return { session: null, needsEmailConfirmation: true };
}

/**
 * Checks which social OAuth providers are currently enabled on the Supabase project
 * so the UI only offers buttons that are configured server-side.
 */
export async function fetchEnabledOAuthProviders(
  opts: CloudCallOptions = {},
): Promise<CloudOAuthProvider[]> {
  const cfg = opts.config ?? getCloudConfig();
  if (!cfg) return [];
  const fetchImpl = opts.fetchFn ?? fetch;
  try {
    const res = await fetchImpl(`${cfg.url}/auth/v1/settings`, {
      headers: { apikey: cfg.anonKey },
    });
    if (!res.ok) return [];
    const body = (await res.json().catch(() => null)) as {
      external?: Record<string, boolean>;
    } | null;
    const providers: CloudOAuthProvider[] = [];
    if (body?.external?.google === true) providers.push('google');
    return providers;
  } catch {
    return [];
  }
}

/** Starts a Supabase OAuth redirect flow (e.g. Google) back to the current origin. */
export function startOAuthSignIn(
  provider: CloudOAuthProvider,
  opts: CloudCallOptions = {},
): void {
  const cfg = requireConfig(opts.config);
  const redirectParam = browserOriginRedirectParam();
  const query = [`provider=${encodeURIComponent(provider)}`, redirectParam].filter(Boolean).join('&');
  window.location.assign(`${cfg.url}/auth/v1/authorize?${query}`);
}

function cleanCloudAuthUrl() {
  try {
    const url = new URL(window.location.href);
    url.hash = '';
    for (const key of ['error', 'error_code', 'error_description']) {
      if (url.searchParams.has('error_code')) {
        url.searchParams.delete(key);
      }
    }
    history.replaceState(history.state, '', url.pathname + url.search);
  } catch {
    // non-browser environment
  }
}

/**
 * Completes a Supabase email-confirmation (or magic-link) redirect if the URL hash
 * carries `#access_token=...&refresh_token=...` or an auth error fragment.
 */
export async function completeCloudAuthFromUrl(
  opts: CloudCallOptions = {},
): Promise<{ status: 'none' | 'signed-in'; email?: string }> {
  if (typeof window === 'undefined' || !window.location) return { status: 'none' };

  const hash = window.location.hash ?? '';
  const search = window.location.search ?? '';
  const hashParams = hash.startsWith('#') ? new URLSearchParams(hash.slice(1)) : null;
  const searchParams = search ? new URLSearchParams(search) : null;

  const hasHashAuth = Boolean(
    hashParams &&
      (hashParams.has('access_token') ||
        hashParams.has('error') ||
        hashParams.has('error_description') ||
        hashParams.has('error_code')),
  );
  const hasSearchSupabaseError = Boolean(searchParams && searchParams.has('error_code'));

  if (!hasHashAuth && !hasSearchSupabaseError) return { status: 'none' };

  const errorDesc =
    hashParams?.get('error_description') ||
    hashParams?.get('error') ||
    (hasSearchSupabaseError
      ? searchParams?.get('error_description') || searchParams?.get('error')
      : null);

  cleanCloudAuthUrl();

  if (errorDesc) {
    throw new Error(errorDesc);
  }

  const accessToken = hashParams?.get('access_token');
  const refreshToken = hashParams?.get('refresh_token');
  if (!accessToken || !refreshToken) return { status: 'none' };

  const cfg = opts.config ?? getCloudConfig();
  if (!cfg) return { status: 'none' };

  const fetchImpl = opts.fetchFn ?? fetch;
  const userRes = await fetchImpl(`${cfg.url}/auth/v1/user`, {
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const userBody = (await userRes.json().catch(() => null)) as
    | { id?: string; email?: string; msg?: string; error_description?: string }
    | null;
  if (!userRes.ok || !userBody?.id) {
    throw new Error(
      userBody?.error_description ||
        userBody?.msg ||
        'Confirmation link could not be verified — please sign in.',
    );
  }

  const expiresAtSec = Number(hashParams?.get('expires_at'));
  const expiresInSec = Number(hashParams?.get('expires_in'));
  const expiresAt =
    Number.isFinite(expiresAtSec) && expiresAtSec > 0
      ? expiresAtSec * 1000
      : Date.now() + (Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 3600) * 1000;

  const session: CloudSession = {
    user: { id: userBody.id, email: userBody.email ?? '' },
    accessToken,
    refreshToken,
    expiresAt,
  };
  saveCloudSession(session);
  await syncWithCloud(opts).catch(() => {});

  const saved = loadCloudSession() ?? session;
  return { status: 'signed-in', email: saved.user.email };
}

export async function signInWithEmail(
  email: string,
  password: string,
  opts: CloudCallOptions = {},
): Promise<CloudSession> {
  const cfg = requireConfig(opts.config);
  const fetchImpl = opts.fetchFn ?? fetch;

  const res = await fetchImpl(`${cfg.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: cfg.anonKey,
    },
    body: JSON.stringify({ email: email.trim(), password }),
  });

  const body = (await res.json().catch(() => null)) as SupabaseAuthResponse | null;
  if (!res.ok || !body) throw new Error(authErrorMessage(body, res.status));

  const session = sessionFromAuthResponse(body, email.trim());
  if (!session) throw new Error('Invalid authentication response from server.');

  saveCloudSession(session);
  await syncWithCloud(opts);
  return loadCloudSession() ?? session;
}

export async function signOutCloud(opts: CloudCallOptions = {}): Promise<void> {
  const cfg = opts.config ?? getCloudConfig();
  const session = loadCloudSession();
  saveCloudSession(null);

  if (cfg && session) {
    const fetchImpl = opts.fetchFn ?? fetch;
    await fetchImpl(`${cfg.url}/auth/v1/logout`, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${session.accessToken}`,
      },
    }).catch(() => {});
  }
}

export async function ensureFreshSession(cfg: CloudConfig, fetchImpl: typeof fetch): Promise<CloudSession> {
  const current = loadCloudSession();
  if (!current) throw new Error('Not signed in.');
  if (current.expiresAt > Date.now() + 30_000) return current;

  const res = await fetchImpl(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: cfg.anonKey,
    },
    body: JSON.stringify({ refresh_token: current.refreshToken }),
  });

  const body = (await res.json().catch(() => null)) as SupabaseAuthResponse | null;
  if (!res.ok || !body) {
    saveCloudSession(null);
    throw new Error('Cloud session expired — please sign in again.');
  }

  const refreshed = sessionFromAuthResponse(body, current.user.email);
  if (!refreshed) {
    saveCloudSession(null);
    throw new Error('Cloud session expired — please sign in again.');
  }
  const merged: CloudSession = { ...refreshed, lastSyncedAt: current.lastSyncedAt };
  saveCloudSession(merged);
  return merged;
}

interface RemoteSyncRow {
  repertoires?: Repertoire[];
  progress?: StudyProgressMap;
  settings?: ExplorerSettings;
  game_accounts?: SavedGameAccounts;
  srs_cards?: Record<string, SrsCardRecord>;
  review_log?: Record<string, number>;
}

/**
 * Bidirectional sync: pulls remote snapshot, merges with localStorage (preserving both sides),
 * writes merged data locally, and upserts the merged row back to Supabase.
 */
export async function syncWithCloud(opts: CloudCallOptions = {}): Promise<CloudSession> {
  const cfg = requireConfig(opts.config);
  const fetchImpl = opts.fetchFn ?? fetch;
  const session = await ensureFreshSession(cfg, fetchImpl);

  const headers = {
    apikey: cfg.anonKey,
    Authorization: `Bearer ${session.accessToken}`,
    'Content-Type': 'application/json',
  };

  const getRes = await fetchImpl(
    `${cfg.url}/rest/v1/user_sync?user_id=eq.${encodeURIComponent(session.user.id)}&select=repertoires,progress,settings,game_accounts,srs_cards,review_log`,
    { headers },
  );

  if (getRes.status === 401) {
    saveCloudSession(null);
    throw new Error('Cloud session expired — please sign in again.');
  }
  if (!getRes.ok) {
    throw new Error(`Could not read cloud data (HTTP ${getRes.status}).`);
  }

  const rows = (await getRes.json().catch(() => [])) as RemoteSyncRow[];
  const remote = rows[0];

  const localReps = loadRepertoires();
  const localProgress = loadStudyProgress();
  const localAccounts = loadSavedGameAccounts();
  const localSettings = getExplorerSettings();
  const localSrsCards = loadSrsCards();
  const localReviewLog = loadReviewLog();

  const mergedReps = remote?.repertoires
    ? mergeRepertoires(localReps, remote.repertoires)
    : localReps;
  const mergedProgress = remote?.progress
    ? mergeStudyProgress(localProgress, remote.progress)
    : localProgress;
  const mergedAccounts: SavedGameAccounts = {
    platform:
      localAccounts.lichess || localAccounts.chesscom
        ? localAccounts.platform
        : remote?.game_accounts?.platform ?? 'lichess',
    lichess: localAccounts.lichess || remote?.game_accounts?.lichess || '',
    chesscom: localAccounts.chesscom || remote?.game_accounts?.chesscom || '',
  };
  const mergedSettings = remote?.settings ? { ...remote.settings, ...localSettings } : localSettings;
  const mergedSrsCards =
    remote?.srs_cards && typeof remote.srs_cards === 'object' && !Array.isArray(remote.srs_cards)
      ? mergeSrsCards(localSrsCards, remote.srs_cards)
      : localSrsCards;
  const mergedReviewLog =
    remote?.review_log && typeof remote.review_log === 'object' && !Array.isArray(remote.review_log)
      ? mergeReviewLogs(localReviewLog, remote.review_log)
      : localReviewLog;

  // Save merged state locally
  saveRepertoires(mergedReps);
  saveStudyProgress(mergedProgress);
  saveGameAccounts(mergedAccounts);
  saveSrsCards(mergedSrsCards);
  saveReviewLog(mergedReviewLog);

  // Upsert merged state to cloud
  const putRes = await fetchImpl(`${cfg.url}/rest/v1/user_sync?on_conflict=user_id`, {
    method: 'POST',
    headers: {
      ...headers,
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify({
      user_id: session.user.id,
      repertoires: mergedReps,
      progress: mergedProgress,
      settings: mergedSettings,
      game_accounts: mergedAccounts,
      srs_cards: mergedSrsCards,
      review_log: mergedReviewLog,
      updated_at: new Date().toISOString(),
    }),
  });

  if (!putRes.ok) {
    throw new Error(`Could not save cloud data (HTTP ${putRes.status}).`);
  }

  const updatedSession: CloudSession = { ...session, lastSyncedAt: Date.now() };
  saveCloudSession(updatedSession);
  return updatedSession;
}

let syncTimer: ReturnType<typeof setTimeout> | null = null;

/** Debounced background sync when a cloud account is signed in. */
export function scheduleCloudSync(delayMs = 2000): void {
  if (!isCloudConfigured() || !loadCloudSession()) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    syncWithCloud().catch(() => {
      // Background sync is best effort; user can always click "Sync now" to inspect errors.
    });
  }, delayMs);
}
