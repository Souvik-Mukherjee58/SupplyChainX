// @ts-check
import { useEffect, useState } from 'react';
import { ThemeContext } from './hooks.js';

/** @param {{ children: import('react').ReactNode }} props */
export function ThemeProvider({ children }) {
  /** @type {['light' | 'dark', import('react').Dispatch<import('react').SetStateAction<'light' | 'dark'>>]} */
  const [theme, setTheme] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.localStorage.getItem('scx-theme') === 'dark' ? 'dark' : 'light';
    }
    return 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('scx-theme', theme);
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>;
}
