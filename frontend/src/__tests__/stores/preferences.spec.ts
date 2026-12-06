import { describe, it, expect, beforeEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { usePreferencesStore } from '../../stores/preferences';

function mockMatchMedia(prefersDark: boolean) {
  const listeners: Array<(e: MediaQueryListEvent) => void> = [];
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false,
      media: query,
      onchange: null,
      addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.push(cb),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  return listeners;
}

describe('usePreferencesStore - Motor Global de Tema', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    localStorage.clear();
    document.documentElement.classList.remove('dark', 'light');
    document.documentElement.style.colorScheme = '';
    document.head.innerHTML = '<meta name="theme-color" content="#fdf9e9">';
  });

  it('adopta el modo oscuro del navegador si no hay preferencia manual', () => {
    mockMatchMedia(true);
    const store = usePreferencesStore();

    store.initializeDarkMode();

    expect(store.themeMode).toBe('system');
    expect(store.darkModeEnabled).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#12161a');
  });

  it('mantiene modo claro si el navegador no prefiere oscuro', () => {
    mockMatchMedia(false);
    const store = usePreferencesStore();

    store.initializeDarkMode();

    expect(store.themeMode).toBe('system');
    expect(store.darkModeEnabled).toBe(false);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#fdf9e9');
  });

  it('sobrescribe la preferencia del navegador cuando el usuario usa setDarkMode o toggleDarkMode', () => {
    mockMatchMedia(true);
    const store = usePreferencesStore();
    store.initializeDarkMode();

    store.setDarkMode(false);
    expect(store.themeMode).toBe('light');
    expect(store.darkModeEnabled).toBe(false);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#fdf9e9');

    store.toggleDarkMode();
    expect(store.themeMode).toBe('dark');
    expect(store.darkModeEnabled).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#12161a');
  });
});
