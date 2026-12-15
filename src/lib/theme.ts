import { useSyncExternalStore } from 'react';

export type ThemeMode = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'opening-trainer.theme.v1';

let currentTheme: ThemeMode | null = null;
const listeners = new Set<() => void>();

function readStoredTheme(): ThemeMode {
  try {
    const saved = globalThis.localStorage?.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // storage unavailable
  }
  return 'dark';
}

export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

export function getThemeMode(): ThemeMode {
  if (currentTheme === null) {
    currentTheme = readStoredTheme();
  }
  return currentTheme;
}

export function setThemeMode(next: ThemeMode): void {
  currentTheme = next;
  try {
    globalThis.localStorage?.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // storage unavailable
  }
  applyThemeToDocument(next);
  for (const l of [...listeners]) l();
}

export function toggleThemeMode(): ThemeMode {
  const next: ThemeMode = getThemeMode() === 'dark' ? 'light' : 'dark';
  setThemeMode(next);
  return next;
}

export function initTheme(): ThemeMode {
  const theme = getThemeMode();
  applyThemeToDocument(theme);
  return theme;
}

export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(
    (onStoreChange) => {
      listeners.add(onStoreChange);
      return () => listeners.delete(onStoreChange);
    },
    getThemeMode,
    () => 'dark',
  );
}
