// Purpose: Fast test set for frontend mutation testing: the focused api/ and hooks/ unit tests, so each mutant runs in seconds.
import { defineConfig } from 'vitest/config';
import base from './vitest.config.js';

// Spread rather than mergeConfig: mergeConfig concatenates arrays, which silently added every
// page test back into `include` and made each mutant run the whole suite.
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['tests/unit/**/*.test.{js,jsx}'],
  },
});
