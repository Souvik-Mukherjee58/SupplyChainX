// Purpose: The theme provider and top-bar controls: each preference, OS change events, persistence, invalid and unreadable storage, and the high-contrast switch.
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeControls } from '../../src/components/ThemeControls.jsx';
import { ThemeProvider } from '../../src/context/ThemeContext.jsx';
import { useTheme } from '../../src/context/hooks.js';

const root = document.documentElement;

/** Installs a controllable matchMedia on window. */
function installMedia(initialDark) {
  const listeners = new Set();
  const query = {
    matches: initialDark,
    addEventListener: vi.fn((_type, fn) => listeners.add(fn)),
    removeEventListener: vi.fn((_type, fn) => listeners.delete(fn)),
  };
  window.matchMedia = vi.fn(() => query);
  return {
    listeners,
    change(next) {
      query.matches = next;
      act(() => listeners.forEach((fn) => fn({ matches: next })));
    },
  };
}

function Probe() {
  const { preference, theme, highContrast } = useTheme();
  return <output data-testid="probe">{`${preference}|${theme}|${highContrast}`}</output>;
}

function renderControls() {
  return render(
    <ThemeProvider>
      <ThemeControls />
      <Probe />
    </ThemeProvider>
  );
}

const probe = () => screen.getByTestId('probe').textContent;
const isDark = () => root.classList.contains('dark');

afterEach(() => {
  vi.restoreAllMocks();
  delete window.matchMedia;
  root.classList.remove('dark');
  root.removeAttribute('data-contrast');
});

describe('ThemeProvider', () => {
  it('defaults a new user to system and follows the OS, live', () => {
    const media = installMedia(true);
    renderControls();
    expect(probe()).toBe('system|dark|false');
    expect(isDark()).toBe(true);
    expect(screen.getByRole('button', { name: 'System theme' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    media.change(false);
    expect(probe()).toBe('system|light|false');
    expect(isDark()).toBe(false);
    media.change(true);
    expect(isDark()).toBe(true);
    expect(window.localStorage.getItem('scx-theme')).toBeNull();
  });

  it('keeps stored light and dark from the old toggle, ignoring the OS', () => {
    const media = installMedia(true);
    window.localStorage.setItem('scx-theme', 'light');
    const { unmount } = renderControls();
    expect(probe()).toBe('light|light|false');
    media.change(true);
    expect(isDark()).toBe(false);
    unmount();

    window.localStorage.setItem('scx-theme', 'dark');
    installMedia(false);
    renderControls();
    expect(probe()).toBe('dark|dark|false');
    expect(isDark()).toBe(true);
  });

  it('treats an invalid stored value as system', () => {
    installMedia(true);
    window.localStorage.setItem('scx-theme', 'midnight');
    renderControls();
    expect(probe()).toBe('system|dark|false');
  });

  it('switches and persists each preference from the selector', async () => {
    installMedia(false);
    const user = userEvent.setup();
    renderControls();

    await user.click(screen.getByRole('button', { name: 'Dark mode' }));
    expect(probe()).toBe('dark|dark|false');
    expect(isDark()).toBe(true);
    expect(window.localStorage.getItem('scx-theme')).toBe('dark');
    expect(screen.getByRole('button', { name: 'Dark mode' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Light mode' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );

    await user.click(screen.getByRole('button', { name: 'Light mode' }));
    expect(isDark()).toBe(false);
    expect(window.localStorage.getItem('scx-theme')).toBe('light');

    await user.click(screen.getByRole('button', { name: 'System theme' }));
    expect(probe()).toBe('system|light|false');
    expect(window.localStorage.getItem('scx-theme')).toBe('system');
  });

  it('is operable from the keyboard', async () => {
    installMedia(false);
    const user = userEvent.setup();
    renderControls();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Light mode' })).toHaveFocus();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(isDark()).toBe(true);
    await user.tab();
    await user.tab();
    expect(screen.getByRole('switch', { name: 'High contrast' })).toHaveFocus();
    await user.keyboard(' ');
    expect(root.getAttribute('data-contrast')).toBe('high');
  });

  it('turns high contrast on and off, persists it, and restores it on load', async () => {
    installMedia(false);
    const user = userEvent.setup();
    const { unmount } = renderControls();
    const toggle = screen.getByRole('switch', { name: 'High contrast' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(root.getAttribute('data-contrast')).toBe('high');
    expect(window.localStorage.getItem('scx-contrast')).toBe('high');
    expect(probe()).toBe('system|light|true');
    unmount();
    root.removeAttribute('data-contrast');

    renderControls();
    expect(root.getAttribute('data-contrast')).toBe('high');
    await user.click(screen.getByRole('switch', { name: 'High contrast' }));
    expect(root.hasAttribute('data-contrast')).toBe(false);
    expect(window.localStorage.getItem('scx-contrast')).toBe('normal');
  });

  it('keeps working in memory when localStorage throws', async () => {
    installMedia(true);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const user = userEvent.setup();
    renderControls();
    expect(probe()).toBe('system|dark|false');

    await user.click(screen.getByRole('button', { name: 'Light mode' }));
    await user.click(screen.getByRole('switch', { name: 'High contrast' }));
    expect(probe()).toBe('light|light|true');
    expect(isDark()).toBe(false);
    expect(root.getAttribute('data-contrast')).toBe('high');
  });

  it('works without matchMedia, as light', () => {
    renderControls();
    expect(probe()).toBe('system|light|false');
  });

  it('removes the OS listener on unmount', () => {
    const media = installMedia(false);
    const { unmount } = renderControls();
    expect(media.listeners.size).toBe(1);
    unmount();
    expect(media.listeners.size).toBe(0);
  });
});
