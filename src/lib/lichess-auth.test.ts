import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LichessAuth } from '../types';

type AuthModule = typeof import('./lichess-auth');

const AUTH_KEY = 'opening-trainer.lichess-auth.v1';
const PKCE_KEY = 'opening-trainer.lichess-oauth.v1';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  };
}

function fakeLocation(href: string) {
  const loc = {
    href,
    origin: '',
    pathname: '',
    search: '',
    hash: '',
    assign: vi.fn(),
  };
  const set = (h: string) => {
    const u = new URL(h);
    Object.assign(loc, { href: u.href, origin: u.origin, pathname: u.pathname, search: u.search, hash: u.hash });
  };
  set(href);
  const history = {
    state: { app: 1 } as unknown,
    replaceState: vi.fn((state: unknown, _title: string, url: string) => {
      history.state = state;
      set(new URL(url, loc.href).href);
    }),
  };
  return { loc, history };
}

interface Env {
  mod: AuthModule;
  local: ReturnType<typeof fakeStorage>;
  session: ReturnType<typeof fakeStorage>;
  loc: ReturnType<typeof fakeLocation>['loc'];
  history: ReturnType<typeof fakeLocation>['history'];
  fetch: ReturnType<typeof vi.fn>;
}

async function setup(opts: { href?: string; local?: Record<string, string>; session?: Record<string, string> } = {}): Promise<Env> {
  const local = fakeStorage(opts.local);
  const session = fakeStorage(opts.session);
  const { loc, history } = fakeLocation(opts.href ?? 'http://localhost:5173/app/');
  const fetch = vi.fn();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('location', loc);
  vi.stubGlobal('history', history);
  vi.stubGlobal('fetch', fetch);
  vi.resetModules();
  const mod = await import('./lichess-auth');
  return { mod, local, session, loc, history, fetch };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const stored = (auth: LichessAuth) => ({ [AUTH_KEY]: JSON.stringify(auth) });

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('PKCE', () => {
  it('computes the RFC 7636 example challenge', async () => {
    const { mod } = await setup();
    expect(await mod.pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('makes URL-safe random verifiers of a valid length', async () => {
    const { mod } = await setup();
    const v = mod.randomUrlSafe(48);
    expect(v).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(mod.randomUrlSafe(48)).not.toBe(v);
  });

  it('startLogin stores the verifier and redirects to the authorize URL', async () => {
    const { mod, session, loc } = await setup({ href: 'http://localhost:5173/app/?x=1#top' });
    await mod.startLogin();
    expect(loc.assign).toHaveBeenCalledTimes(1);
    const url = new URL(loc.assign.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe('https://lichess.org/oauth');
    const pending = JSON.parse(session.data.get(PKCE_KEY)!) as { verifier: string; state: string; redirectUri: string };
    expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(pending.redirectUri).toBe('http://localhost:5173/app/');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'opening-trainer',
      redirect_uri: 'http://localhost:5173/app/',
      code_challenge_method: 'S256',
      code_challenge: await mod.pkceChallenge(pending.verifier),
      state: pending.state,
    });
    expect(url.searchParams.has('scope')).toBe(false);
  });
});

describe('completeLoginFromUrl', () => {
  const pending = { verifier: 'verifier-123', state: 'state-abc', redirectUri: 'http://localhost:5173/app/' };

  it('resolves with the stored auth when the URL has no callback', async () => {
    const auth: LichessAuth = { token: 't', username: 'bob', method: 'manual', connectedAt: 5 };
    const { mod, fetch } = await setup({ local: stored(auth) });
    expect(await mod.completeLoginFromUrl()).toEqual(auth);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('exchanges the code, fetches the username, stores the auth and cleans the URL', async () => {
    const env = await setup({
      href: 'http://localhost:5173/app/?keep=1&code=the-code&state=state-abc#h',
      session: { [PKCE_KEY]: JSON.stringify(pending) },
    });
    env.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === 'https://lichess.org/api/token') return json(200, { token_type: 'Bearer', access_token: 'lio_tok' });
      if (url === 'https://lichess.org/api/account') return json(200, { id: 'magnus', username: 'Magnus' });
      throw new Error(`unexpected ${url} ${init?.method}`);
    });
    const listener = vi.fn();
    env.mod.subscribeAuth(listener);

    const auth = await env.mod.completeLoginFromUrl();
    expect(auth).toMatchObject({ token: 'lio_tok', username: 'Magnus', method: 'oauth' });
    expect(env.mod.getAuth()).toEqual(auth);
    expect(JSON.parse(env.local.data.get(AUTH_KEY)!)).toEqual(auth);
    expect(listener).toHaveBeenCalled();

    const [tokenUrl, tokenInit] = env.fetch.mock.calls[0] as [string, RequestInit];
    expect(tokenUrl).toBe('https://lichess.org/api/token');
    expect(tokenInit.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(String(tokenInit.body)))).toEqual({
      grant_type: 'authorization_code',
      code: 'the-code',
      code_verifier: 'verifier-123',
      redirect_uri: 'http://localhost:5173/app/',
      client_id: 'opening-trainer',
    });
    const [, accountInit] = env.fetch.mock.calls[1] as [string, RequestInit];
    expect(accountInit.headers).toEqual({ Authorization: 'Bearer lio_tok' });

    expect(env.history.replaceState).toHaveBeenCalledWith({ app: 1 }, '', '/app/?keep=1#h');
    expect(env.loc.search).toBe('?keep=1');
    expect(env.session.data.has(PKCE_KEY)).toBe(false);
  });

  it('is idempotent: a second call (StrictMode) shares the exchange', async () => {
    const env = await setup({
      href: 'http://localhost:5173/app/?code=c&state=state-abc',
      session: { [PKCE_KEY]: JSON.stringify(pending) },
    });
    env.fetch.mockImplementation(async (url: string) =>
      url.endsWith('/api/token') ? json(200, { access_token: 'lio_tok' }) : json(200, { username: 'Magnus' }),
    );
    const a = env.mod.completeLoginFromUrl();
    const b = env.mod.completeLoginFromUrl();
    expect(b).toBe(a);
    await a;
    expect(env.fetch).toHaveBeenCalledTimes(2); // one token exchange + one account lookup
    // Later calls see the cleaned URL and just return the stored auth.
    expect(await env.mod.completeLoginFromUrl()).toMatchObject({ token: 'lio_tok' });
    expect(env.fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects a state mismatch without calling Lichess', async () => {
    const env = await setup({
      href: 'http://localhost:5173/app/?code=c&state=forged',
      session: { [PKCE_KEY]: JSON.stringify(pending) },
    });
    await expect(env.mod.completeLoginFromUrl()).rejects.toThrow(/did not match/);
    expect(env.fetch).not.toHaveBeenCalled();
    expect(env.loc.search).toBe('');
    expect(env.mod.getAuth()).toBeNull();
  });

  it('rejects when there is no pending login in this session', async () => {
    const env = await setup({ href: 'http://localhost:5173/app/?code=c&state=state-abc' });
    await expect(env.mod.completeLoginFromUrl()).rejects.toThrow(/did not match/);
    expect(env.fetch).not.toHaveBeenCalled();
  });

  it('reports a cancelled authorization', async () => {
    const env = await setup({
      href: 'http://localhost:5173/app/?error=access_denied&error_description=user+cancelled&state=state-abc',
      session: { [PKCE_KEY]: JSON.stringify(pending) },
    });
    await expect(env.mod.completeLoginFromUrl()).rejects.toThrow('Lichess connection was cancelled');
    expect(env.fetch).not.toHaveBeenCalled();
    expect(env.loc.search).toBe('');
    expect(env.session.data.has(PKCE_KEY)).toBe(false);
  });

  it('reports a failed exchange', async () => {
    const env = await setup({
      href: 'http://localhost:5173/app/?code=c&state=state-abc',
      session: { [PKCE_KEY]: JSON.stringify(pending) },
    });
    env.fetch.mockResolvedValue(json(400, { error: 'invalid_grant', error_description: 'code expired' }));
    await expect(env.mod.completeLoginFromUrl()).rejects.toThrow(/token exchange failed \(code expired\)/);
    expect(env.mod.getAuth()).toBeNull();
  });

  it('keeps the token when only the account lookup fails', async () => {
    const env = await setup({
      href: 'http://localhost:5173/app/?code=c&state=state-abc',
      session: { [PKCE_KEY]: JSON.stringify(pending) },
    });
    env.fetch
      .mockResolvedValueOnce(json(200, { access_token: 'lio_tok' }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const auth = await env.mod.completeLoginFromUrl();
    expect(auth).toMatchObject({ token: 'lio_tok', method: 'oauth' });
    expect(auth?.username).toBeUndefined();
  });
});

describe('manual token, logout, rejection', () => {
  it('accepts a token Lichess knows', async () => {
    const env = await setup();
    env.fetch.mockResolvedValue(json(200, { username: 'Alice' }));
    const auth = await env.mod.setManualToken('  lip_abc  ');
    expect(auth).toMatchObject({ token: 'lip_abc', username: 'Alice', method: 'manual' });
    expect(env.fetch).toHaveBeenCalledWith('https://lichess.org/api/account', {
      headers: { Authorization: 'Bearer lip_abc' },
    });
    expect(env.mod.getAuth()).toEqual(auth);
  });

  it("refuses a token Lichess doesn't accept", async () => {
    const env = await setup();
    env.fetch.mockResolvedValue(json(401, { error: 'No such token' }));
    await expect(env.mod.setManualToken('lip_bad')).rejects.toThrow("Lichess didn't accept that token");
    expect(env.mod.getAuth()).toBeNull();
    await expect(env.mod.setManualToken('   ')).rejects.toThrow(/Paste/);
  });

  it('logout revokes an OAuth token and forgets it', async () => {
    const env = await setup({ local: stored({ token: 'lio_x', method: 'oauth', connectedAt: 1 }) });
    env.fetch.mockResolvedValue(new Response(null, { status: 204 }));
    const listener = vi.fn();
    env.mod.subscribeAuth(listener);
    await env.mod.logout();
    expect(env.fetch).toHaveBeenCalledWith('https://lichess.org/api/token', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer lio_x' },
    });
    expect(env.mod.getAuth()).toBeNull();
    expect(env.local.data.has(AUTH_KEY)).toBe(false);
    expect(listener).toHaveBeenCalled();
  });

  it('logout survives a network error and leaves pasted personal tokens unrevoked', async () => {
    const env = await setup({ local: stored({ token: 'lio_x', method: 'oauth', connectedAt: 1 }) });
    env.fetch.mockRejectedValue(new TypeError('offline'));
    await env.mod.logout();
    expect(env.mod.getAuth()).toBeNull();

    const env2 = await setup({ local: stored({ token: 'lip_mine', method: 'manual', connectedAt: 1 }) });
    await env2.mod.logout();
    expect(env2.fetch).not.toHaveBeenCalled();
    expect(env2.mod.getAuth()).toBeNull();
  });

  it('markTokenRejected forgets only the matching token', async () => {
    const env = await setup({ local: stored({ token: 'lio_x', method: 'oauth', connectedAt: 1 }) });
    env.mod.markTokenRejected('lio_other');
    expect(env.mod.getAuth()?.token).toBe('lio_x');
    expect(env.mod.wasTokenRejected()).toBe(false);
    env.mod.markTokenRejected('lio_x');
    expect(env.mod.getAuth()).toBeNull();
    expect(env.mod.wasTokenRejected()).toBe(true);
  });

  it('ignores corrupt stored auth', async () => {
    const env = await setup({ local: { [AUTH_KEY]: '{"token":"","method":"oauth"}' } });
    expect(env.mod.getAuth()).toBeNull();
  });

  it('only sends the token to Lichess hosts over https', async () => {
    const { mod } = await setup();
    expect(mod.lichessAuthHeaders('https://lichess.org/api/account', 't')).toEqual({ Authorization: 'Bearer t' });
    expect(mod.lichessAuthHeaders('https://explorer.lichess.ovh/masters?fen=x', 't')).toEqual({
      Authorization: 'Bearer t',
    });
    expect(mod.lichessAuthHeaders('http://lichess.org/api/account', 't')).toEqual({});
    expect(mod.lichessAuthHeaders('https://lichess.org.evil.com/', 't')).toEqual({});
    expect(mod.lichessAuthHeaders('https://example.com/', 't')).toEqual({});
    expect(mod.lichessAuthHeaders('https://lichess.org/', null)).toEqual({});
  });
});
