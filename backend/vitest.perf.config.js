// Purpose: Timing-budget tests, run on their own and never under coverage, whose instrumentation would distort the timings.
import { defineConfig } from 'vitest/config';
import base from './vitest.config.js';

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['tests/perf/**/*.test.js'],
    exclude: ['node_modules/**'],
  },
});
