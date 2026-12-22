import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const STORAGE_KEY = 'linkflow:theme';
const ThemeContext = createContext({ theme: 'light', setTheme: () => {}, toggleTheme: () => {} });

function readInitialTheme() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Storage may be unavailable inside the Telegram WebView.
  }
  return 'light';
}

function applyTelegramChrome(theme) {
  try {
    const tg = window.Telegram && window.Telegram.WebApp;
    if (!tg) return;
    if (typeof tg.setHeaderColor === 'function') tg.setHeaderColor(theme === 'dark' ? '#070b14' : '#eef4ff');
    if (typeof tg.setBackgroundColor === 'function') tg.setBackgroundColor(theme === 'dark' ? '#070b14' : '#eef4ff');
  } catch {
    // Optional cosmetic calls; ignore when unsupported.
  }
}

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(readInitialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // ignore
    }
    applyTelegramChrome(theme);
  }, [theme]);

  const setTheme = useCallback((next) => {
    setThemeState(next === 'dark' ? 'dark' : 'light');
  }, []);
  const toggleTheme = useCallback(() => {
    setThemeState((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  const value = useMemo(() => ({ theme, setTheme, toggleTheme }), [theme, setTheme, toggleTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
