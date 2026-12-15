// Server-render smoke test (no DOM needed) for the header button and the settings popover.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { ExplorerSettings, LichessAuth } from '../../types';
import ExplorerSettingsMenu, { ExplorerSettingsPanel } from './ExplorerSettingsMenu';

const state = vi.hoisted(() => ({
  settings: null as ExplorerSettings | null,
  auth: null as LichessAuth | null,
}));

const masters: ExplorerSettings = {
  source: 'masters',
  ratings: [1600, 1800, 2000],
  speeds: ['blitz', 'rapid', 'classical'],
  minShare: 0.05,
  minGames: 20,
  maxPlies: 30,
};
const lichess: ExplorerSettings = { ...masters, source: 'lichess', ratings: [2000], speeds: ['blitz'] };
const alice: LichessAuth = { token: 'x', username: 'alice', method: 'oauth', connectedAt: 0 };

vi.mock('../../lib/settings', () => ({
  useExplorerSettings: () => [state.settings, () => {}],
}));
vi.mock('../../lib/lichess-auth', () => ({
  useLichessAuth: () => state.auth,
  startLogin: async () => {},
  setManualToken: async () => {
    throw new Error('nope');
  },
  logout: async () => {},
  wasTokenRejected: () => false,
}));

afterEach(() => {
  state.settings = null;
  state.auth = null;
});

describe('ExplorerSettingsMenu (SSR smoke)', () => {
  it('shows the current source on a closed button', () => {
    state.settings = masters;
    const html = renderToString(<ExplorerSettingsMenu />);
    expect(html).toContain('>Masters<');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('exm-dot');
  });

  it('shows the rating range and a dot when connected', () => {
    state.settings = { ...masters, source: 'lichess' };
    state.auth = alice;
    const html = renderToString(<ExplorerSettingsMenu />);
    expect(html).toContain('Lichess · 1600–2000');
    expect(html).toContain('exm-dot');
    expect(html).toContain('Lichess account connected');
  });

  it('opens with the error after a failed Lichess round trip', () => {
    state.settings = masters;
    const html = renderToString(<ExplorerSettingsMenu authError="Lichess said no" />);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('Lichess said no');
  });
});

describe('ExplorerSettingsPanel (SSR smoke)', () => {
  const render = (settings: ExplorerSettings, auth: LichessAuth | null = null, authError: string | null = null) =>
    renderToString(<ExplorerSettingsPanel settings={settings} onChange={() => {}} auth={auth} authError={authError} />);

  it('offers both sources and the Lichess connection', () => {
    const html = render(masters);
    expect(html).toMatch(/aria-pressed="true">Masters</);
    expect(html).toMatch(/aria-pressed="false">Lichess players</);
    expect(html).toContain('Lichess requires a free account for the players database');
    expect(html).toContain('Connect Lichess account');
    expect(html).toContain('Use a personal token instead');
  });

  it('disables the rating and speed chips for masters', () => {
    const html = render(masters);
    expect(html).toContain('&lt;1000');
    expect(html).toContain('2500+');
    expect(html).toContain('UltraBullet');
    expect(html).toContain('Correspondence');
    const chips = html.match(/<button[^>]*class="exm-chip"[^>]*>/g) ?? [];
    expect(chips).toHaveLength(9 + 6);
    expect(chips.every((c) => c.includes('disabled=""'))).toBe(true);
    expect(html).toContain('Lichess players only');
  });

  it('enables the chips for Lichess and locks the last selected one', () => {
    const html = render(lichess);
    const chips = html.match(/<button[^>]*class="exm-chip"[^>]*>/g) ?? [];
    expect(chips.some((c) => c.includes('disabled=""'))).toBe(false);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(2); // 2000 and blitz
    expect(html).toContain('Keep at least one rating band');
    expect(html).not.toContain('Lichess players only');
  });

  it('shows the drill thresholds', () => {
    const html = render(masters);
    expect(html).toContain('Opponent ignores moves under');
    expect(html).toMatch(/aria-pressed="true">5%</);
    expect(html).toContain('Explore stops below');
    expect(html).toMatch(/aria-pressed="true">20</);
  });

  it('shows the connected account', () => {
    const html = render(lichess, alice, 'old error');
    expect(html).toContain('Connected as <strong>alice</strong>');
    expect(html).toContain('Disconnect');
    expect(html).not.toContain('Connect Lichess account');
    expect(html).not.toContain('old error');
  });

  it('shows the sign-in error when not connected', () => {
    const html = render(lichess, null, 'Access denied');
    expect(html).toContain('Access denied');
    expect(html).toContain('role="alert"');
  });
});
