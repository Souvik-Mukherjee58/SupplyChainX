import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    isolate: false,
    testTimeout: 45000,
    hookTimeout: 60000,
    include: ['tests/integration-redis/**/*.test.js'],
    globalSetup: ['./tests/globalSetup.js'],
    setupFiles: ['./tests/setup.js'],
  },
});
