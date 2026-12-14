import { defineConfig } from '@playwright/test';
import browser from './playwright.config.mjs';

export default defineConfig({
  ...browser,
  testIgnore: [],
  testMatch: '**/*.perf.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  repeatEach: 3,
  timeout: 180_000,
  outputDir: 'test-results/performance',
  reporter: [
    ['list'],
    ['./tests/browser/performance-report.ts'],
    ['json', { outputFile: 'test-results/performance-results.json' }],
  ],
});
