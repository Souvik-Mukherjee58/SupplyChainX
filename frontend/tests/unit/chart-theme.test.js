// Purpose: Chart colours reference design tokens that exist in every theme, and the chart components hold no hard-coded colours.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as chartTheme from '../../src/utils/chartTheme.js';

const src = (rel) => readFileSync(join(import.meta.dirname, '../../src', rel), 'utf8');
const css = src('index.css');

/** @param {string} selector */
function declared(selector) {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf('}', start));
  return new Set([...body.matchAll(/(--[\w-]+):/g)].map((m) => m[1]));
}

const themeBlocks = {
  light: declared(':root'),
  dark: declared(':root.dark'),
};

const referenced = [
  ...new Set([...JSON.stringify(chartTheme).matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1] ?? '')),
];

describe('chart theme', () => {
  it('references the chart, popover, border and muted tokens', () => {
    expect(referenced).toEqual(
      expect.arrayContaining([
        '--chart-1',
        '--chart-grid',
        '--chart-axis',
        '--popover',
        '--popover-foreground',
        '--border',
        '--muted',
      ])
    );
  });

  it('only references tokens defined for both light and dark', () => {
    for (const [theme, names] of Object.entries(themeBlocks)) {
      const missing = referenced.filter((name) => !names.has(name));
      expect({ theme, missing }).toEqual({ theme, missing: [] });
    }
  });

  it('leaves no hex colour in the chart components', () => {
    for (const file of [
      'components/DashboardWidgets.jsx',
      'components/ForecastResultSection.jsx',
    ]) {
      expect({ file, hex: src(file).match(/#[0-9a-fA-F]{3,8}\b/g) }).toEqual({ file, hex: null });
    }
  });
});
