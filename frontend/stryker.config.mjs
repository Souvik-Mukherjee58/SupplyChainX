// Purpose: Mutation-test the frontend data layer (API client and query hooks), where a silent logic slip corrupts every page.
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'npm',
  testRunner: 'vitest',
  vitest: {
    configFile: 'vitest.mutation.config.js',
  },
  mutate: ['src/api/**/*.js', 'src/hooks/**/*.js'],
  reporters: ['clear-text', 'progress', 'json'],
  jsonReporter: {
    fileName: 'reports/mutation/mutation.json',
  },
  coverageAnalysis: 'perTest',
  incremental: true,
  incrementalFile: 'reports/mutation/stryker-incremental.json',
  thresholds: {
    high: 85,
    low: 75,
    break: 75,
  },
};
