// Purpose: Every text/background pair the design tokens define meets WCAG AA (7:1 for body text in high contrast), read straight from index.css.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../../src/index.css'), 'utf8');

/** @param {string} selector @returns {Record<string, string>} */
function block(selector) {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`missing block ${selector}`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]])
  );
}

const light = block(':root');
const dark = { ...light, ...block(':root.dark') };
const THEMES = {
  light,
  dark,
  'light high contrast': { ...light, ...block(":root:not(.dark)[data-contrast='high']") },
  'dark high contrast': { ...dark, ...block(":root.dark[data-contrast='high']") },
};

/** @param {string} hex */
function luminance(hex) {
  const [r, g, b] = (hex.slice(1).match(/../g) ?? []).map((part) => {
    const v = parseInt(part, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

/** @param {string} a @param {string} b */
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

const SURFACES = ['background', 'card'];
const STATUSES = ['primary', 'success', 'warning', 'danger', 'info'];

/** @returns {Array<[string, string, number]>} text token, surface token, minimum ratio */
function textPairs(high) {
  const body = high ? 7 : 4.5;
  return [
    ...SURFACES.map((s) => /** @type {[string, string, number]} */ (['foreground', s, body])),
    ['card-foreground', 'card', body],
    ['popover-foreground', 'popover', body],
    ...SURFACES.map((s) => /** @type {[string, string, number]} */ (['muted-foreground', s, 4.5])),
    ...STATUSES.flatMap((st) =>
      [...SURFACES, `${st}-soft`].map(
        (s) => /** @type {[string, string, number]} */ ([`${st}-strong`, s, 4.5])
      )
    ),
    ['primary-foreground', 'primary-solid', 4.5],
    ['primary-foreground', 'primary-solid-hover', 4.5],
    ['success-foreground', 'success-solid', 4.5],
    ['success-foreground', 'success-solid-hover', 4.5],
    ['danger-foreground', 'danger-solid', 4.5],
    ['danger-foreground', 'danger-solid-hover', 4.5],
    ['warning-foreground', 'warning', 4.5],
  ];
}

describe('design token contrast', () => {
  for (const [name, tokens] of Object.entries(THEMES)) {
    const high = name.includes('high');
    it(`${name}: every text pair meets its minimum`, () => {
      const failures = textPairs(high)
        .map(([text, surface, min]) => ({
          text,
          surface,
          min,
          ratio: contrast(tokens[text], tokens[surface]),
        }))
        .filter((p) => !(p.ratio >= p.min));
      expect(failures).toEqual([]);
    });

    it(`${name}: the focus ring stands out from the page (3:1)`, () => {
      expect(contrast(tokens.ring, tokens.background)).toBeGreaterThanOrEqual(3);
      expect(contrast(tokens.ring, tokens.card)).toBeGreaterThanOrEqual(3);
    });
  }

  it('high contrast: borders and input outlines reach 3:1 against their surface', () => {
    for (const name of ['light high contrast', 'dark high contrast']) {
      const t = THEMES[name];
      expect(contrast(t.border, t.card)).toBeGreaterThanOrEqual(3);
      expect(contrast(t.input, t.field)).toBeGreaterThanOrEqual(3);
      expect(contrast(t.input, t.card)).toBeGreaterThanOrEqual(3);
    }
  });

  it('high contrast uses a thicker focus ring than the default themes', () => {
    expect(css).toMatch(/:root \{[^}]*--focus-width: 2px;/);
    expect(css).toMatch(/:root:not\(\.dark\)\[data-contrast='high'\] \{[^}]*--focus-width: 3px;/);
    expect(css).toMatch(/:root\.dark\[data-contrast='high'\] \{[^}]*--focus-width: 3px;/);
  });

  it('high contrast underlines content links and keeps disabled controls legible, outside the layers', () => {
    const fromBase = css.slice(css.lastIndexOf('@layer base'));
    const afterBase = fromBase.slice(fromBase.indexOf('\n}\n'));
    expect(afterBase).toMatch(
      /\[data-contrast='high'\] a:not\(nav a\) \{[^}]*text-decoration-line: underline;/
    );
    expect(afterBase).toMatch(/\[data-contrast='high'\] :disabled \{[^}]*opacity: 0\.7;/);
  });

  it('measures known WCAG reference pairs correctly', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#4f46e5', '#ffffff')).toBeCloseTo(6.29, 2);
    expect(contrast('#ffffff', '#ffffff')).toBe(1);
  });
});
