/**
 * T-011: Store para persistir preferencias del usuario
 * Notificaciones, sonidos, tema global (Claro/Oscuro Mostrador Cálido) y otras configuraciones
 */
import { defineStore } from 'pinia';
import { ref } from 'vue';

export type ThemeMode = 'system' | 'light' | 'dark';

const LIGHT_THEME_COLOR = '#fdf9e9';
const DARK_THEME_COLOR = '#12161a';

let mediaQueryListenerRegistered = false;

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyThemeToDom(isDark: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.classList.toggle('light', !isDark);
  root.style.colorScheme = isDark ? 'dark' : 'light';

  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', isDark ? DARK_THEME_COLOR : LIGHT_THEME_COLOR);
  }
}

export const usePreferencesStore = defineStore(
  'preferences',
  () => {
    // Preferencias
    const notificationsEnabled = ref(true);
    const saleSoundsEnabled = ref(true);
    const themeMode = ref<ThemeMode>('system');
    const darkModeEnabled = ref(false);
    const showTutorials = ref(true);

    // Methods
    const toggleNotifications = () => {
      notificationsEnabled.value = !notificationsEnabled.value;
    };

    const toggleSaleSounds = () => {
      saleSoundsEnabled.value = !saleSoundsEnabled.value;
    };

    const setDarkMode = (enabled: boolean) => {
      themeMode.value = enabled ? 'dark' : 'light';
      darkModeEnabled.value = enabled;
      applyThemeToDom(enabled);
    };

    const toggleDarkMode = () => {
      setDarkMode(!darkModeEnabled.value);
    };

    const toggleTutorials = () => {
      showTutorials.value = !showTutorials.value;
    };

    // Aplicar dark mode al inicializar y escuchar cambios del sistema si aún está en modo 'system'
    const initializeDarkMode = () => {
      const isDark =
        themeMode.value === 'system'
          ? getSystemPrefersDark()
          : themeMode.value === 'dark';

      darkModeEnabled.value = isDark;
      applyThemeToDom(isDark);

      if (
        !mediaQueryListenerRegistered &&
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function'
      ) {
        mediaQueryListenerRegistered = true;
        const mql = window.matchMedia('(prefers-color-scheme: dark)');
        const onChange = (event: MediaQueryListEvent) => {
          if (themeMode.value === 'system') {
            darkModeEnabled.value = event.matches;
            applyThemeToDom(event.matches);
          }
        };
        if (typeof mql.addEventListener === 'function') {
          mql.addEventListener('change', onChange);
        } else if (typeof mql.addListener === 'function') {
          mql.addListener(onChange);
        }
      }
    };

    return {
      notificationsEnabled,
      saleSoundsEnabled,
      themeMode,
      darkModeEnabled,
      showTutorials,
      toggleNotifications,
      toggleSaleSounds,
      setDarkMode,
      toggleDarkMode,
      toggleTutorials,
      initializeDarkMode,
    };
  },
  {
    persist: {
      key: 'tienda-preferences',
      storage: localStorage,
    },
  },
);
