// Purpose: The inline theme-boot script in index.html sets the dark class and high-contrast attribute before React loads, with the same rules as the provider.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync(join(import.meta.dirname, '../../index.html'), 'utf8');
const source = html.match(/<script id="theme-boot">([\s\S]*?)<\/script>/)?.[1] ?? '';

const root = document.documentElement;

/**
 * Runs the boot script against a fresh <html> state.
 * @param {{ stored?: Record<string, string>, osDark?: boolean, storageThrows?: boolean, noMatchMedia?: boolean }} opts
 */
function boot({ stored = {}, osDark = false, storageThrows = false, noMatchMedia = false } = {}) {
  root.classList.remove('dark');
  root.removeAttribute('data-contrast');
  window.localStorage.clear();
  for (const [k, v] of Object.entries(stored)) window.localStorage.setItem(k, v);
  if (storageThrows) {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
  }
  window.matchMedia = noMatchMedia ? undefined : vi.fn(() => ({ matches: osDark }));
  new Function(source)();
  return { dark: root.classList.contains('dark'), contrast: root.getAttribute('data-contrast') };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete window.matchMedia;
  root.classList.remove('dark');
  root.removeAttribute('data-contrast');
});

describe('theme boot script', () => {
  it('is present, runs before the app bundle and keeps the provider keys', () => {
    expect(source).toContain("'scx-theme'");
    expect(source).toContain("'scx-contrast'");
    expect(source).toContain("'(prefers-color-scheme: dark)'");
    expect(html.indexOf('id="theme-boot"')).toBeLessThan(html.indexOf('/src/main.jsx'));
  });

  it('applies explicit light and dark regardless of the OS', () => {
    expect(boot({ stored: { 'scx-theme': 'dark' }, osDark: false }).dark).toBe(true);
    expect(boot({ stored: { 'scx-theme': 'light' }, osDark: true }).dark).toBe(false);
  });

  it('follows the OS for system, nothing stored and invalid values', () => {
    expect(boot({ stored: { 'scx-theme': 'system' }, osDark: true }).dark).toBe(true);
    expect(boot({ stored: { 'scx-theme': 'system' }, osDark: false }).dark).toBe(false);
    expect(boot({ osDark: true }).dark).toBe(true);
    expect(boot({ stored: { 'scx-theme': 'sepia' }, osDark: true }).dark).toBe(true);
  });

  it('sets high contrast only for scx-contrast high', () => {
    expect(boot({ stored: { 'scx-contrast': 'high' } }).contrast).toBe('high');
    expect(boot({ stored: { 'scx-contrast': 'normal' } }).contrast).toBeNull();
    expect(boot().contrast).toBeNull();
    expect(boot({ stored: { 'scx-theme': 'dark', 'scx-contrast': 'high' } })).toEqual({
      dark: true,
      contrast: 'high',
    });
  });

  it('falls back to the OS theme and normal contrast when storage throws', () => {
    expect(boot({ storageThrows: true, osDark: true })).toEqual({ dark: true, contrast: null });
    expect(boot({ storageThrows: true, osDark: false })).toEqual({ dark: false, contrast: null });
  });

  it('stays light without matchMedia', () => {
    expect(boot({ noMatchMedia: true })).toEqual({ dark: false, contrast: null });
  });
});
