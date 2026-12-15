import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_STORAGE_KEY,
  getThemeMode,
  setThemeMode,
  toggleThemeMode,
} from './theme';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('theme store', () => {
  it('defaults to dark (Midnight Grandmaster) and persists light/dark toggles', () => {
    const storage = createMemoryStorage();
    const docEl = { dataset: {} as Record<string, string>, style: { colorScheme: '' } };
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('document', { documentElement: docEl });

    setThemeMode('dark');
    expect(getThemeMode()).toBe('dark');
    expect(docEl.dataset.theme).toBe('dark');

    expect(toggleThemeMode()).toBe('light');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(docEl.dataset.theme).toBe('light');
    expect(docEl.style.colorScheme).toBe('light');

    expect(toggleThemeMode()).toBe('dark');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });
});
