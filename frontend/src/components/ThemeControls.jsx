// Purpose: Compact top-bar controls for the theme preference (Light / Dark / System) and the high-contrast switch.
// @ts-check
import { useTheme } from '../context/hooks.js';

/** @typedef {import('../context/themePreference.js').ThemePreference} ThemePreference */

/** @type {Array<{ value: ThemePreference, label: string, name: string }>} */
const OPTIONS = [
  { value: 'light', label: 'Light', name: 'Light mode' },
  { value: 'dark', label: 'Dark', name: 'Dark mode' },
  { value: 'system', label: 'System', name: 'System theme' },
];

export function ThemeControls() {
  const { preference, highContrast, setPreference, setHighContrast } = useTheme();

  return (
    <div className="flex items-center gap-2">
      <div
        role="group"
        aria-label="Theme"
        className="inline-flex rounded-lg border border-input p-0.5 text-xs font-medium"
      >
        {OPTIONS.map((option) => {
          const active = preference === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-label={option.name}
              aria-pressed={active}
              onClick={() => setPreference(option.value)}
              className={`rounded-md px-2.5 py-1 ${
                active
                  ? 'bg-primary-soft text-primary-strong'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={highContrast}
        aria-label="High contrast"
        onClick={() => setHighContrast(!highContrast)}
        className="inline-flex items-center gap-2 rounded-lg border border-input px-2.5 py-1.5 text-xs font-medium hover:bg-accent"
      >
        <span
          aria-hidden="true"
          className={`relative h-3.5 w-6 rounded-full border border-input ${
            highContrast ? 'bg-primary-solid' : 'bg-muted'
          }`}
        >
          <span
            className={`absolute top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full ${
              highContrast ? 'right-0.5 bg-primary-foreground' : 'left-0.5 bg-muted-foreground'
            }`}
          />
        </span>
        Contrast
      </button>
    </div>
  );
}
