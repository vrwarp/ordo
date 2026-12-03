import { defineConfig, devices } from '@playwright/test';
import { CHROMIUM_ARGS } from '../../e2e/chromiumargs.ts';

/**
 * B1 Phase 0 measurements (measure.spec.ts), outside the e2e suite: not in any CI shard. The suite's Chromium
 * arguments, one worker, no retries. The hub is started by the spec itself (LibreOffice hub, ORDO_PRERENDER=on).
 */
export default defineConfig({
  testDir: '.',
  testMatch: /measure\.spec\.ts$/,
  timeout: 1_800_000,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1920, height: 1080 },
    launchOptions: { args: CHROMIUM_ARGS },
  },
});
