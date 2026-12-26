// Purpose: Mutation-test the frontend data layer (API client and query hooks), where a silent logic slip corrupts every page.
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  packageManager: 'npm',
  testRunner: 'vitest',
  vitest: {
    configFile: 'vitest.mutation.config.js',
  },
  // The theme preference rules (DS2) run on every page load, so they are mutation-tested too.
  mutate: ['src/api/**/*.js', 'src/hooks/**/*.js', 'src/context/themePreference.js'],
  reporters: ['clear-text', 'progress', 'json'],
  jsonReporter: {
    fileName: 'reports/mutation/mutation.json',
  },
  coverageAnalysis: 'perTest',
  // Full runs only: incremental reuse kept stale results for static (module-level) mutants
  // (docs/quality/mutation-survivors.md).
  incremental: false,
  thresholds: {
    high: 95,
    low: 90,
    break: 90,
  },
};
