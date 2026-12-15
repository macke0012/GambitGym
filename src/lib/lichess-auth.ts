// "Connect Lichess account": OAuth 2 authorization code flow with PKCE (public client, no scopes), or a pasted
// personal API token. The token is only ever sent to lichess.org and explorer.lichess.ovh.
import { useSyncExternalStore } from 'react';
import type { LichessAuth } from '../types';

export const LICHESS_HOST = 'https://lichess.org';
export const OAUTH_CLIENT_ID = 'opening-trainer';
/** localStorage key of the connected account. */
export const AUTH_KEY = 'opening-trainer.lichess-auth.v1';
/** sessionStorage key of the pending PKCE login (verifier, state, redirect URI). */
export const PKCE_KEY = 'opening-trainer.lichess-oauth.v1';

/** Hosts that may receive the Lichess token. */
const TOKEN_HOSTS = new Set(['lichess.org', 'explorer.lichess.ovh']);

/** Authorization header for `url` — empty unless `url` is an https URL on a Lichess host that may see the token. */
export function lichessAuthHeaders(url: string, token: string | null | undefined): Record<string, string> {
  if (!token) return {};
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && TOKEN_HOSTS.has(u.hostname)) return { Authorization: `Bearer ${token}` };
  } catch {
    // not a URL
  }
  return {};
}

// --- storage helpers --------------------------------------------------------------------------------------------

function local(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function session(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function parseAuth(text: string | null | undefined): LichessAuth | null {
  if (!text) return null;
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    if (!o || typeof o.token !== 'string' || !o.token) return null;
    if (o.method !== 'oauth' && o.method !== 'manual') return null;
    const auth: LichessAuth = {
      token: o.token,
      method: o.method,
      connectedAt: typeof o.connectedAt === 'number' && Number.isFinite(o.connectedAt) ? o.connectedAt : 0,
    };
    if (typeof o.username === 'string' && o.username) auth.username = o.username;
    return auth;
  } catch {
    return null;
  }
}

// --- store ------------------------------------------------------------------------------------------------------

let current: LichessAuth | null | undefined; // undefined = not loaded yet
let rejected = false;
const listeners = new Set<() => void>();
let watchingOtherTabs = false;

function emit() {
  for (const l of [...listeners]) l();
}

function watchOtherTabs() {
  if (watchingOtherTabs || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  watchingOtherTabs = true;
  window.addEventListener('storage', (e) => {
    if (e.key !== AUTH_KEY && e.key !== null) return;
    const next = parseAuth(local()?.getItem(AUTH_KEY));
    if (next?.token === current?.token && next?.username === current?.username) return;
    current = next;
    emit();
  });
}

function setAuth(auth: LichessAuth | null) {
  current = auth;
  if (auth) rejected = false;
  try {
    if (auth) local()?.setItem(AUTH_KEY, JSON.stringify(auth));
    else local()?.removeItem(AUTH_KEY);
  } catch {
    // keep the in-memory value
  }
  emit();
}

/** The connected account, or null. */
export function getAuth(): LichessAuth | null {
  if (current === undefined) {
    current = parseAuth(local()?.getItem(AUTH_KEY));
    watchOtherTabs();
  }
  return current;
}

/**
 * For the explorer: Lichess answered 401 to a request carrying `token`. Forgets the account (if it still uses that
 * token) so the UI offers "Connect Lichess" again; `wasTokenRejected()` stays true until a new connection.
 */
export function markTokenRejected(token: string): void {
  if (getAuth()?.token !== token) return; // already replaced or disconnected
  rejected = true;
  setAuth(null);
}

/** True after Lichess rejected the stored token during this session (until the user connects again). */
export function wasTokenRejected(): boolean {
  return rejected && getAuth() === null;
}

// --- PKCE -------------------------------------------------------------------------------------------------------

function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Random URL-safe string: base64url of `bytes` random bytes (48 bytes -> 64 characters). */
export function randomUrlSafe(bytes = 48): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return base64url(a);
}

/** PKCE S256 code challenge: base64url(SHA-256(verifier)). */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/** The page Lichess redirects back to: this page without query or hash. */
export function redirectUri(loc: { origin: string; pathname: string } = location): string {
  return loc.origin + loc.pathname;
}

export function buildAuthorizeUrl(p: { redirectUri: string; challenge: string; state: string }): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: OAUTH_CLIENT_ID,
    redirect_uri: p.redirectUri,
    code_challenge_method: 'S256',
    code_challenge: p.challenge,
    state: p.state,
  });
  return `${LICHESS_HOST}/oauth?${q}`;
}

interface PendingLogin {
  verifier: string;
  state: string;
  redirectUri: string;
}

/** Start "Connect Lichess account": OAuth PKCE, no scopes. Redirects the page to lichess.org. */
export async function startLogin(): Promise<void> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Connecting Lichess needs a secure page (https or localhost)'); // WebCrypto is unavailable
  }
  const pending: PendingLogin = { verifier: randomUrlSafe(48), state: randomUrlSafe(16), redirectUri: redirectUri() };
  const challenge = await pkceChallenge(pending.verifier);
  const store = session();
  if (!store) throw new Error('Cannot connect Lichess: this browser blocks session storage');
  store.setItem(PKCE_KEY, JSON.stringify(pending));
  location.assign(buildAuthorizeUrl({ redirectUri: pending.redirectUri, challenge, state: pending.state }));
}

// --- callback ---------------------------------------------------------------------------------------------------

const CALLBACK_PARAMS = ['code', 'state', 'error', 'error_description'];

function takePendingLogin(): PendingLogin | null {
  const store = session();
  try {
    const text = store?.getItem(PKCE_KEY);
    store?.removeItem(PKCE_KEY);
    const o = text ? (JSON.parse(text) as Partial<PendingLogin>) : null;
    if (o && typeof o.verifier === 'string' && typeof o.state === 'string' && typeof o.redirectUri === 'string') {
      return o as PendingLogin;
    }
  } catch {
    // fall through
  }
  return null;
}

function cleanUrl() {
  try {
    const url = new URL(location.href);
    for (const p of CALLBACK_PARAMS) url.searchParams.delete(p);
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  } catch {
    // not in a browser
  }
}

class TokenRejectedError extends Error {}

/** GET /api/account with the token. Returns the username; throws TokenRejectedError on 401, Error otherwise. */
async function fetchUsername(token: string): Promise<string | undefined> {
  const url = `${LICHESS_HOST}/api/account`;
  const res = await fetch(url, { headers: lichessAuthHeaders(url, token) });
  if (res.status === 401) throw new TokenRejectedError('token rejected');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as { username?: unknown; id?: unknown };
  return typeof body.username === 'string' ? body.username : typeof body.id === 'string' ? body.id : undefined;
}

async function handleCallback(params: URLSearchParams): Promise<LichessAuth> {
  cleanUrl(); // the code is single-use: never leave it in the address bar
  const pending = takePendingLogin();
  const error = params.get('error');
  if (error) {
    if (error === 'access_denied') throw new Error('Lichess connection was cancelled');
    throw new Error(`Lichess connection failed: ${params.get('error_description') || error}`);
  }
  const code = params.get('code')!;
  if (!pending || pending.state !== params.get('state')) {
    throw new Error('Lichess connection failed: the reply did not match this browser session — please try again');
  }

  let token: string;
  try {
    const res = await fetch(`${LICHESS_HOST}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: pending.verifier,
        redirect_uri: pending.redirectUri,
        client_id: OAUTH_CLIENT_ID,
      }),
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const err = (await res.json()) as { error_description?: unknown; error?: unknown };
        if (typeof err.error_description === 'string') detail = err.error_description;
        else if (typeof err.error === 'string') detail = err.error;
      } catch {
        // no JSON body
      }
      throw new Error(detail);
    }
    const body = (await res.json()) as { access_token?: unknown };
    if (typeof body.access_token !== 'string' || !body.access_token) throw new Error('no access token');
    token = body.access_token;
  } catch (e) {
    throw new Error(`Lichess connection failed: the token exchange failed (${e instanceof Error ? e.message : e})`);
  }

  let username: string | undefined;
  try {
    username = await fetchUsername(token);
  } catch (e) {
    if (e instanceof TokenRejectedError) throw new Error('Lichess connection failed: the new token was rejected');
    // Account lookup is cosmetic: keep the token, go without the name.
  }
  const auth: LichessAuth = { token, method: 'oauth', connectedAt: Date.now() };
  if (username) auth.username = username;
  setAuth(auth);
  return auth;
}

let callbackInFlight: Promise<LichessAuth | null> | null = null;

/**
 * Call once on app start. If the URL carries an OAuth callback (?code=&state=), exchanges the code for a token,
 * stores it, cleans the URL, and resolves with the auth. Otherwise resolves with the current auth (or null).
 * Idempotent (React StrictMode runs effects twice). Rejects with a readable Error if the exchange fails.
 */
export function completeLoginFromUrl(): Promise<LichessAuth | null> {
  if (callbackInFlight) return callbackInFlight;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(location.search);
  } catch {
    return Promise.resolve(getAuth()); // no location (tests / SSR)
  }
  const isCallback = (params.has('code') && params.has('state')) || params.has('error');
  if (!isCallback) return Promise.resolve(getAuth());
  const run = handleCallback(params);
  callbackInFlight = run;
  const done = () => {
    if (callbackInFlight === run) callbackInFlight = null;
  };
  run.then(done, done);
  return run;
}

// --- manual token / logout --------------------------------------------------------------------------------------

/** Connect with a pasted personal API token (validated against lichess.org/api/account). */
export async function setManualToken(token: string): Promise<LichessAuth> {
  const t = token.trim();
  if (!t) throw new Error('Paste a Lichess API token first');
  let username: string | undefined;
  try {
    username = await fetchUsername(t);
  } catch (e) {
    if (e instanceof TokenRejectedError) throw new Error("Lichess didn't accept that token");
    throw new Error(`Couldn't reach Lichess to check the token (${e instanceof Error ? e.message : e})`);
  }
  const auth: LichessAuth = { token: t, method: 'manual', connectedAt: Date.now() };
  if (username) auth.username = username;
  setAuth(auth);
  return auth;
}

/**
 * Disconnect: forget the token locally and revoke it at Lichess (best effort). Only tokens this app obtained via
 * OAuth are revoked; a pasted personal token is just forgotten, since the user may use it elsewhere.
 */
export async function logout(): Promise<void> {
  const auth = getAuth();
  rejected = false;
  if (!auth) return;
  setAuth(null);
  if (auth.method !== 'oauth') return;
  const url = `${LICHESS_HOST}/api/token`;
  try {
    await fetch(url, { method: 'DELETE', headers: lichessAuthHeaders(url, auth.token) });
  } catch {
    // best effort
  }
}

/** Subscribe to auth changes; returns an unsubscribe function. */
export function subscribeAuth(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook: the connected account, or null. */
export function useLichessAuth(): LichessAuth | null {
  return useSyncExternalStore(subscribeAuth, getAuth, getAuth);
}
