// Purpose: Theme and contrast preferences: read and write them without throwing, resolve 'system' from the OS, apply them to <html>, and follow OS changes.
// @ts-check

/** @typedef {'light' | 'dark' | 'system'} ThemePreference */
/** @typedef {'light' | 'dark'} ResolvedTheme */
/** @typedef {Pick<Storage, 'getItem' | 'setItem'>} PreferenceStorage */
/** @typedef {{ matchMedia?: (query: string) => MediaQueryList, localStorage?: Storage }} ThemeWindow */

/**
 * Runs read() and returns fallback if it throws. Storage and matchMedia can each be missing or
 * throw (blocked storage, sandboxed frames, old browsers); every such case lands here, so the
 * functions below need no separate existence checks.
 * @template T
 * @param {() => T} read
 * @param {T} fallback
 * @returns {T}
 */
function safely(read, fallback) {
  try {
    return read();
  } catch {
    return fallback;
  }
}

// The inline script in frontend/index.html reads the same keys and values before React loads.
export const THEME_KEY = 'scx-theme';
export const CONTRAST_KEY = 'scx-contrast';
export const DARK_QUERY = '(prefers-color-scheme: dark)';

/** @type {readonly ThemePreference[]} */
export const THEME_PREFERENCES = ['light', 'dark', 'system'];

/**
 * Reading window.localStorage itself can throw, not only its methods.
 * @param {ThemeWindow} win
 * @returns {PreferenceStorage | null}
 */
export function browserStorage(win) {
  return safely(() => /** @type {Storage} */ (win.localStorage), null);
}

/** @param {PreferenceStorage | null} storage @param {string} key @returns {string | null} */
function readKey(storage, key) {
  return safely(() => /** @type {PreferenceStorage} */ (storage).getItem(key), null);
}

/**
 * @param {PreferenceStorage | null} storage
 * @param {string} key
 * @param {string} value
 * @returns {boolean} whether the value was stored
 */
export function writeKey(storage, key, value) {
  return safely(() => {
    /** @type {PreferenceStorage} */ (storage).setItem(key, value);
    return true;
  }, false);
}

/**
 * Stored 'light' and 'dark' (the old two-state toggle) keep their meaning; anything else,
 * including nothing stored, means 'system'.
 * @param {PreferenceStorage | null} storage
 * @returns {ThemePreference}
 */
export function readThemePreference(storage) {
  const value = readKey(storage, THEME_KEY);
  return THEME_PREFERENCES.find((p) => p === value) ?? 'system';
}

/** @param {PreferenceStorage | null} storage @returns {boolean} */
export function readHighContrast(storage) {
  return readKey(storage, CONTRAST_KEY) === 'high';
}

/** @param {boolean} on */
export function contrastValue(on) {
  return on ? 'high' : 'normal';
}

/** @param {ThemeWindow} win @returns {boolean} */
export function systemPrefersDark(win) {
  return safely(() => matchDark(win).matches === true, false);
}

/** @param {ThemeWindow} win @returns {MediaQueryList} */
function matchDark(win) {
  return /** @type {(query: string) => MediaQueryList} */ (win.matchMedia)(DARK_QUERY);
}

/**
 * @param {ThemePreference} preference
 * @param {boolean} prefersDark
 * @returns {ResolvedTheme}
 */
export function resolveTheme(preference, prefersDark) {
  if (preference === 'system') return prefersDark ? 'dark' : 'light';
  return preference;
}

/**
 * @param {HTMLElement} root
 * @param {ResolvedTheme} theme
 * @param {boolean} highContrast
 */
export function applyTheme(root, theme, highContrast) {
  root.classList.toggle('dark', theme === 'dark');
  if (highContrast) {
    root.setAttribute('data-contrast', 'high');
  } else {
    root.removeAttribute('data-contrast');
  }
}

/**
 * Calls onChange(prefersDark) whenever the OS colour scheme changes.
 * @param {ThemeWindow} win
 * @param {(prefersDark: boolean) => void} onChange
 * @returns {() => void} removes the listener
 */
export function subscribeSystemTheme(win, onChange) {
  const mql = safely(() => matchDark(win), null);
  if (!mql || typeof mql.addEventListener !== 'function') return () => {};
  /** @param {MediaQueryListEvent} event */
  const listener = (event) => onChange(event.matches);
  mql.addEventListener('change', listener);
  return () => mql.removeEventListener('change', listener);
}
