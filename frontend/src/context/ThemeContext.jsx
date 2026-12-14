// Purpose: Light/dark theme provider persisted per browser.
// @ts-check
import { useEffect, useState } from 'react';
import { ThemeContext } from './hooks.js';

/** @returns {'light' | 'dark'} */
function readInitialTheme() {
  if (typeof window !== 'undefined' && window.localStorage.getItem('scx-theme') === 'dark') {
    return 'dark';
  }
  return 'light';
}

/** @param {{ children: import('react').ReactNode }} props */
export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(readInitialTheme);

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
