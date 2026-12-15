import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExplorerSettings } from '../types';

type SettingsModule = typeof import('./settings');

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

const KEY = 'opening-trainer.explorer.v1';

async function load(stored?: unknown): Promise<{ mod: SettingsModule; storage: ReturnType<typeof fakeStorage> }> {
  const storage = fakeStorage(stored === undefined ? {} : { [KEY]: typeof stored === 'string' ? stored : JSON.stringify(stored) });
  vi.stubGlobal('localStorage', storage);
  vi.resetModules();
  return { mod: await import('./settings'), storage };
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('validateExplorerSettings', () => {
  it('returns the defaults for garbage', async () => {
    const { mod } = await load();
    expect(mod.validateExplorerSettings(null)).toEqual(mod.DEFAULT_EXPLORER_SETTINGS);
    expect(mod.validateExplorerSettings('x')).toEqual(mod.DEFAULT_EXPLORER_SETTINGS);
    expect(mod.validateExplorerSettings([1, 2])).toEqual(mod.DEFAULT_EXPLORER_SETTINGS);
  });

  it('replaces invalid fields with defaults and clamps numbers', async () => {
    const { mod } = await load();
    const d = mod.DEFAULT_EXPLORER_SETTINGS;
    const v = mod.validateExplorerSettings({
      source: 'chess.com',
      ratings: [1700, 'x'],
      speeds: [],
      minShare: 0.9,
      minGames: -5,
      maxPlies: 200,
      extra: true,
    });
    expect(v).toEqual({ ...d, minShare: 0.5, minGames: 0, maxPlies: 80 });
    expect(v).not.toHaveProperty('extra');
    expect(mod.validateExplorerSettings({ minShare: 'a', minGames: NaN, maxPlies: 1 })).toMatchObject({
      minShare: d.minShare,
      minGames: d.minGames,
      maxPlies: 4,
    });
  });

  it('keeps valid values, dedupes and orders ratings and speeds', async () => {
    const { mod } = await load();
    const v = mod.validateExplorerSettings({
      source: 'lichess',
      ratings: [2200, 1000, 2200, 1234],
      speeds: ['rapid', 'bullet', 'rapid', 'hyper'],
      minShare: 0,
      minGames: 7.4,
      maxPlies: 12,
    });
    expect(v).toEqual({ source: 'lichess', ratings: [1000, 2200], speeds: ['bullet', 'rapid'], minShare: 0, minGames: 7, maxPlies: 12 });
  });
});

describe('settings store', () => {
  it('reads the stored settings, validating them', async () => {
    const { mod } = await load({ source: 'lichess', ratings: [], minShare: 0.1 });
    expect(mod.getExplorerSettings()).toEqual({
      ...mod.DEFAULT_EXPLORER_SETTINGS,
      source: 'lichess',
      minShare: 0.1,
    });
  });

  it('survives corrupt JSON and a missing localStorage', async () => {
    const { mod } = await load('{nope');
    expect(mod.getExplorerSettings()).toEqual(mod.DEFAULT_EXPLORER_SETTINGS);
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', undefined);
    vi.resetModules();
    const fresh: SettingsModule = await import('./settings');
    expect(fresh.getExplorerSettings()).toEqual(fresh.DEFAULT_EXPLORER_SETTINGS);
    fresh.setExplorerSettings({ minGames: 3 }); // no storage: in memory only, no throw
    expect(fresh.getExplorerSettings().minGames).toBe(3);
  });

  it('persists updates, notifies subscribers and keeps a stable snapshot', async () => {
    const { mod, storage } = await load();
    const listener = vi.fn();
    const unsubscribe = mod.subscribeExplorerSettings(listener);
    const before = mod.getExplorerSettings();
    expect(mod.getExplorerSettings()).toBe(before); // same object between changes

    mod.setExplorerSettings({ source: 'lichess', speeds: ['blitz'] });
    const after = mod.getExplorerSettings();
    expect(after).not.toBe(before);
    expect(after).toMatchObject({ source: 'lichess', speeds: ['blitz'] });
    expect(mod.getExplorerSettings()).toBe(after);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(JSON.parse(storage.data.get(KEY)!) as ExplorerSettings).toEqual(after);

    // No-op and invalid updates
    mod.setExplorerSettings({ source: 'lichess' });
    expect(listener).toHaveBeenCalledTimes(1);
    mod.setExplorerSettings({ ratings: [] });
    expect(mod.getExplorerSettings().ratings).toEqual(mod.DEFAULT_EXPLORER_SETTINGS.ratings);
    expect(listener).toHaveBeenCalledTimes(1); // empty ratings -> defaults, which they already were

    unsubscribe();
    mod.setExplorerSettings({ maxPlies: 10 });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(mod.getExplorerSettings().maxPlies).toBe(10);
  });
});
