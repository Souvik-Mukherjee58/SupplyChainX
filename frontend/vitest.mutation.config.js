// Purpose: Fast test set for frontend mutation testing: the focused api/ and hooks/ unit tests, so each mutant runs in seconds.
import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.js';

export default mergeConfig(
  base,
  defineConfig({
    test: {
      include: ['tests/unit/**/*.test.{js,jsx}'],
    },
  })
);
