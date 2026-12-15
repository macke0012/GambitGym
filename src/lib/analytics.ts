import type { Color } from '../types';
import { getCloudConfig, type CloudCallOptions } from './cloud-sync';

export const ANON_ID_KEY = 'opening-trainer.anon-id.v1';
export const VISIT_SESSION_KEY = 'opening-trainer.visit-logged.v1';

let lastOpeningKey = '';
let lastOpeningAt = 0;

function randomAnonUuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().toLowerCase();
    }
  } catch {
    // fall through
  }
  const part = () => Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  return `${part()}-${part().slice(0, 4)}-4${part().slice(0, 3)}-a${part().slice(0, 3)}-${part()}${part().slice(0, 4)}`;
}

/** Return (or lazily create) a purely anonymous browser-local UUID (never linked to user PII). */
export function getOrCreateAnonId(): string {
  try {
    const existing = globalThis.localStorage?.getItem(ANON_ID_KEY);
    if (existing && /^[0-9a-f-]{16,64}$/.test(existing)) {
      return existing;
    }
    const next = randomAnonUuid();
    globalThis.localStorage?.setItem(ANON_ID_KEY, next);
    return next;
  } catch {
    return randomAnonUuid();
  }
}

interface AnonymousEventPayload {
  visitor_id: string;
  event_type: 'visit' | 'opening_practice' | 'feature_used';
  opening_id?: string | null;
  opening_name?: string | null;
  eco?: string | null;
  color?: Color | null;
  mode?: string | null;
  feature?: string | null;
}

async function sendEvent(
  payload: Omit<AnonymousEventPayload, 'visitor_id'>,
  opts: CloudCallOptions = {},
): Promise<boolean> {
  const cfg = opts.config ?? getCloudConfig();
  if (!cfg) return false;
  if (!opts.fetchFn && typeof navigator !== 'undefined' && navigator.webdriver) return false;

  const fetchImpl = opts.fetchFn ?? fetch;
  const body: AnonymousEventPayload = {
    visitor_id: getOrCreateAnonId(),
    ...payload,
  };

  try {
    const res = await fetchImpl(`${cfg.url}/rest/v1/app_events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.anonKey,
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Log a single anonymous visit per browser tab session (`sessionStorage`). */
export async function recordVisitOncePerSession(opts: CloudCallOptions = {}): Promise<boolean> {
  try {
    if (globalThis.sessionStorage?.getItem(VISIT_SESSION_KEY) === '1') {
      return false;
    }
    globalThis.sessionStorage?.setItem(VISIT_SESSION_KEY, '1');
  } catch {
    // ignore storage failures
  }
  return sendEvent({ event_type: 'visit' }, opts);
}

/** Log an anonymous opening practice session start (opening ECO/name + side + mode). */
export async function trackOpeningPractice(
  opening: { id?: string; name?: string; eco?: string },
  color: Color,
  mode: string,
  opts: CloudCallOptions = {},
): Promise<boolean> {
  const dedupeKey = `${opening.id ?? opening.name ?? ''}:${color}:${mode}`;
  const now = Date.now();
  if (dedupeKey === lastOpeningKey && now - lastOpeningAt < 10_000) {
    return false;
  }
  lastOpeningKey = dedupeKey;
  lastOpeningAt = now;

  return sendEvent(
    {
      event_type: 'opening_practice',
      opening_id: opening.id ? opening.id.slice(0, 120) : null,
      opening_name: opening.name ? opening.name.slice(0, 160) : null,
      eco: opening.eco ? opening.eco.slice(0, 16) : null,
      color,
      mode: mode.slice(0, 32),
    },
    opts,
  );
}

/** Log an anonymous feature usage counter (e.g. `game_review`, `review_srs`, `engine`). */
export async function trackFeatureUsed(
  feature: string,
  opts: CloudCallOptions = {},
): Promise<boolean> {
  const clean = feature.trim().slice(0, 40);
  if (!clean) return false;
  return sendEvent({ event_type: 'feature_used', feature: clean }, opts);
}
