// Purpose: The theme-preference rules on their own: stored values, 'system' resolution, safe storage, the <html> class and attribute, and the OS listener.
import { describe, expect, it, vi } from 'vitest';
import {
  applyTheme,
  browserStorage,
  CONTRAST_KEY,
  contrastValue,
  DARK_QUERY,
  readHighContrast,
  readThemePreference,
  resolveTheme,
  subscribeSystemTheme,
  systemPrefersDark,
  THEME_KEY,
  THEME_PREFERENCES,
  writeKey,
} from '../../src/context/themePreference.js';

/** @param {Record<string, string>} values */
function memoryStorage(values = {}) {
  const data = new Map(Object.entries(values));
  return {
    getItem: vi.fn((key) => (data.has(key) ? data.get(key) : null)),
    setItem: vi.fn((key, value) => void data.set(key, String(value))),
    data,
  };
}

const throwingStorage = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('quota');
  },
};

/** A matchMedia double whose 'change' listeners can be fired by the test. */
function fakeMedia(matches) {
  const listeners = new Set();
  const query = {
    matches,
    addEventListener: vi.fn((type, fn) => type === 'change' && listeners.add(fn)),
    removeEventListener: vi.fn((type, fn) => type === 'change' && listeners.delete(fn)),
  };
  return {
    win: { matchMedia: vi.fn(() => query) },
    query,
    listeners,
    fire: (next) => listeners.forEach((fn) => fn({ matches: next })),
  };
}

describe('constants', () => {
  it('keep the storage keys and the media query the boot script in index.html uses', () => {
    expect(THEME_KEY).toBe('scx-theme');
    expect(CONTRAST_KEY).toBe('scx-contrast');
    expect(DARK_QUERY).toBe('(prefers-color-scheme: dark)');
    expect(THEME_PREFERENCES).toEqual(['light', 'dark', 'system']);
  });
});

describe('readThemePreference', () => {
  it('keeps stored light and dark from the old toggle and accepts system', () => {
    expect(readThemePreference(memoryStorage({ 'scx-theme': 'light' }))).toBe('light');
    expect(readThemePreference(memoryStorage({ 'scx-theme': 'dark' }))).toBe('dark');
    expect(readThemePreference(memoryStorage({ 'scx-theme': 'system' }))).toBe('system');
  });

  it('defaults new users, invalid values and broken storage to system', () => {
    expect(readThemePreference(memoryStorage())).toBe('system');
    expect(readThemePreference(memoryStorage({ 'scx-theme': 'DARK' }))).toBe('system');
    expect(readThemePreference(memoryStorage({ 'scx-theme': '' }))).toBe('system');
    expect(readThemePreference(memoryStorage({ 'scx-theme': 'sepia' }))).toBe('system');
    expect(readThemePreference(throwingStorage)).toBe('system');
    expect(readThemePreference(null)).toBe('system');
  });

  it('reads only the theme key', () => {
    const storage = memoryStorage({ 'scx-theme': 'dark' });
    readThemePreference(storage);
    expect(storage.getItem).toHaveBeenCalledWith('scx-theme');
  });
});

describe('readHighContrast and contrastValue', () => {
  it('is on only for the stored value high', () => {
    expect(readHighContrast(memoryStorage({ 'scx-contrast': 'high' }))).toBe(true);
    expect(readHighContrast(memoryStorage({ 'scx-contrast': 'normal' }))).toBe(false);
    expect(readHighContrast(memoryStorage({ 'scx-contrast': 'HIGH' }))).toBe(false);
    expect(readHighContrast(memoryStorage({ 'scx-theme': 'high' }))).toBe(false);
    expect(readHighContrast(memoryStorage())).toBe(false);
    expect(readHighContrast(throwingStorage)).toBe(false);
    expect(readHighContrast(null)).toBe(false);
  });

  it('stores high or normal', () => {
    expect(contrastValue(true)).toBe('high');
    expect(contrastValue(false)).toBe('normal');
  });
});

describe('writeKey', () => {
  it('stores the value and reports success', () => {
    const storage = memoryStorage();
    expect(writeKey(storage, 'scx-theme', 'dark')).toBe(true);
    expect(storage.setItem).toHaveBeenCalledWith('scx-theme', 'dark');
    expect(storage.data.get('scx-theme')).toBe('dark');
  });

  it('reports failure without throwing when storage throws or is missing', () => {
    expect(writeKey(throwingStorage, 'scx-theme', 'dark')).toBe(false);
    expect(writeKey(null, 'scx-theme', 'dark')).toBe(false);
  });
});

describe('browserStorage', () => {
  it('returns the window storage, or null when reading it throws', () => {
    const storage = memoryStorage();
    expect(browserStorage({ localStorage: storage })).toBe(storage);
    expect(browserStorage(undefined)).toBeNull();
    const blocked = {};
    Object.defineProperty(blocked, 'localStorage', {
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    expect(browserStorage(blocked)).toBeNull();
  });
});

describe('systemPrefersDark', () => {
  it('asks the dark-scheme media query', () => {
    const dark = fakeMedia(true);
    expect(systemPrefersDark(dark.win)).toBe(true);
    expect(dark.win.matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
    expect(systemPrefersDark(fakeMedia(false).win)).toBe(false);
  });

  it('is false without matchMedia, with a non-boolean answer, or when it throws', () => {
    expect(systemPrefersDark(undefined)).toBe(false);
    expect(systemPrefersDark({})).toBe(false);
    expect(systemPrefersDark({ matchMedia: () => ({ matches: 'yes' }) })).toBe(false);
    expect(
      systemPrefersDark({
        matchMedia: () => {
          throw new Error('unsupported');
        },
      })
    ).toBe(false);
  });
});

describe('resolveTheme', () => {
  it('uses explicit preferences as they are and resolves system from the OS', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });
});

describe('applyTheme', () => {
  it('sets and clears the dark class and the high-contrast attribute independently', () => {
    const root = document.createElement('html');
    root.classList.add('other');
    applyTheme(root, 'dark', true);
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.getAttribute('data-contrast')).toBe('high');
    applyTheme(root, 'dark', false);
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.hasAttribute('data-contrast')).toBe(false);
    applyTheme(root, 'light', true);
    expect(root.classList.contains('dark')).toBe(false);
    expect(root.getAttribute('data-contrast')).toBe('high');
    applyTheme(root, 'light', false);
    expect(root.className).toBe('other');
    expect(root.hasAttribute('data-contrast')).toBe(false);
  });
});

describe('subscribeSystemTheme', () => {
  it('reports each OS change and stops after cleanup', () => {
    const media = fakeMedia(false);
    const onChange = vi.fn();
    const stop = subscribeSystemTheme(media.win, onChange);
    expect(media.win.matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
    expect(media.query.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    media.fire(true);
    media.fire(false);
    expect(onChange.mock.calls).toEqual([[true], [false]]);

    stop();
    const added = media.query.addEventListener.mock.calls[0][1];
    expect(media.query.removeEventListener).toHaveBeenCalledWith('change', added);
    expect(media.listeners.size).toBe(0);
    media.fire(true);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('returns a harmless cleanup when the OS setting cannot be watched', () => {
    const onChange = vi.fn();
    const legacy = { matchMedia: () => ({ matches: false }) };
    const throwing = {
      matchMedia: () => {
        throw new Error('unsupported');
      },
    };
    for (const win of [undefined, {}, legacy, throwing]) {
      const stop = subscribeSystemTheme(win, onChange);
      expect(stop).toBeTypeOf('function');
      expect(stop()).toBeUndefined();
    }
    expect(onChange).not.toHaveBeenCalled();
  });
});
