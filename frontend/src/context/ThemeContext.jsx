// Purpose: Theme provider: Light / Dark / System preference and an optional high-contrast mode, persisted per browser and applied to <html>.
// @ts-check
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ThemeContext } from './hooks.js';
import {
  applyTheme,
  browserStorage,
  CONTRAST_KEY,
  contrastValue,
  readHighContrast,
  readThemePreference,
  resolveTheme,
  subscribeSystemTheme,
  systemPrefersDark,
  THEME_KEY,
  writeKey,
} from './themePreference.js';

/** @typedef {import('./themePreference.js').ThemePreference} ThemePreference */

/** @param {{ children: import('react').ReactNode }} props */
export function ThemeProvider({ children }) {
  const [preference, setPreferenceState] = useState(() =>
    readThemePreference(browserStorage(window))
  );
  const [highContrast, setHighContrastState] = useState(() =>
    readHighContrast(browserStorage(window))
  );
  const [prefersDark, setPrefersDark] = useState(() => systemPrefersDark(window));

  useEffect(() => subscribeSystemTheme(window, setPrefersDark), []);

  const theme = resolveTheme(preference, prefersDark);

  useEffect(() => {
    applyTheme(document.documentElement, theme, highContrast);
  }, [theme, highContrast]);

  const setPreference = useCallback((/** @type {ThemePreference} */ next) => {
    setPreferenceState(next);
    writeKey(browserStorage(window), THEME_KEY, next);
  }, []);

  const setHighContrast = useCallback((/** @type {boolean} */ on) => {
    setHighContrastState(on);
    writeKey(browserStorage(window), CONTRAST_KEY, contrastValue(on));
  }, []);

  const value = useMemo(
    () => ({ preference, theme, highContrast, setPreference, setHighContrast }),
    [preference, theme, highContrast, setPreference, setHighContrast]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
