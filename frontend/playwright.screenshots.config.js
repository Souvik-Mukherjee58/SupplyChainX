// Purpose: Runs only the design-system screenshot script (e2e/screenshots), reusing the e2e servers; never part of the CI e2e suite.
import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

export default defineConfig({
  ...base,
  testDir: './e2e/screenshots',
  testMatch: '**/*.screens.js',
  fullyParallel: false,
  workers: 1,
});
