import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  testIgnore: '**/*.perf.ts',
  fullyParallel: true,
  use: {
    browserName: 'chromium',
    viewport: { width: 1280, height: 800 },
    launchOptions: process.env.BORDJE_CHROMIUM_PATH
      ? { executablePath: process.env.BORDJE_CHROMIUM_PATH }
      : {},
    screenshot: 'only-on-failure',
  },
});
