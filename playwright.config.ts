import { existsSync } from 'node:fs';
import { defineConfig, devices, webkit } from '@playwright/test';
import { CHROMIUM_ARGS } from './e2e/chromiumargs.ts';
import { SHARED_PORT } from './e2e/ports.ts';

// The shared web server's port: ORDO_E2E_PORT, else the port table's row (e2e/ports.ts, design/23 "Ports").
const PORT = SHARED_PORT;
// The iPad and iPhone projects need WebKit (`npx playwright install webkit`, which CI does). Without it they
// are left out so a plain `pnpm e2e` after `playwright install chromium` still runs; ORDO_E2E_WEBKIT=1 insists.
const haveWebKit = process.env.ORDO_E2E_WEBKIT === '1' || existsSync(webkit.executablePath());
if (!haveWebKit)
  console.warn('playwright: WebKit is not installed; the iPad and iPhone projects are skipped');

/** A device descriptor for a project that names its browser itself (the Chromium projects below). */
function chromiumDevice(name: string) {
  const { defaultBrowserType: _browser, ...rest } = devices[name]!;
  return rest;
}
// `screen` reaches a context only through contextOptions (the test runner does not pass a descriptor's
// `screen`); the phone class reads it (lib/layout.ts isPhone).
const PHONE_SPECS = /e2e\/phone\/.*\.spec\.ts/;
// The B1 picture arms run in their own CI job at retries 0 (ci.yml "picture-arms"), never in a retried shard: the
// shards set ORDO_E2E_NO_PICTURE_ARMS and leave both files out (pptx-prerender-import.spec.ts stays in).
const NO_ARMS = process.env.ORDO_E2E_NO_PICTURE_ARMS ? [/e2e\/prerender(-lo)?\.spec\.ts$/] : [];
const TABLET_SPECS = /e2e\/ipad\/.*\.spec\.ts/;
// 0.16.0 SO-2/SO-5: rows for a build made with ORDO_E2E_SWITCHES (tools/e2e-switches.mjs); set it for the run too.
const SWITCH_SPECS = /e2e\/switches\/.*\.spec\.ts/;
const SWITCHES_BUILD = !!process.env.ORDO_E2E_SWITCHES;
export const E2E = {
  port: PORT,
  pin: '246810',
  op: `http://op.localhost:${PORT}`,
  out: (k: number) => `http://out${k}.localhost:${PORT}`,
  stage: `http://stage.localhost:${PORT}`,
};

export default defineConfig({
  testDir: 'e2e',
  // Specs only: e2e/*.test.ts are vitest checks of the suite itself (the port table, e2e/ports.test.ts).
  testMatch: /.*\.spec\.ts$/,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.ORDO_CI ? 1 : 0,
  // A test.only left in a spec would run one test and report green.
  forbidOnly: !!process.env.CI,
  reporter: process.env.ORDO_CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 720 },
    trace: 'retain-on-failure',
    launchOptions: { args: CHROMIUM_ARGS },
  },
  projects: [
    // The venue PC: Chromium desktop, every spec except the iPad and phone ones. 0.16.0 SO-2/SO-5: e2e/switches/ holds
    // the rows that need a build with a service-order switch on (tools/e2e-switches.mjs, TEST-ONLY); with
    // ORDO_E2E_SWITCHES set (the build was made with it), the project runs those rows only, else never.
    SWITCHES_BUILD
      ? { name: 'chromium', testMatch: SWITCH_SPECS }
      : { name: 'chromium', testIgnore: [/e2e\/(ipad|phone|electron)\//, SWITCH_SPECS, ...NO_ARMS] },
    // The Electron shell (apps/shell, design/23 "Projects"): the specs start the shell themselves with
    // Playwright's Electron driver, on a hub of their own; no browser of the suite is used. They skip without
    // the Electron binary or a display (CI's job has both and they run or fail there).
    { name: 'electron-shell', testMatch: /e2e\/electron\/.*\.spec\.ts/ },
    // iPad editing (design/15): WebKit with the iPad Pro 11 descriptor (touch, coarse pointer), both
    // orientations. Each spec starts its own hub; the shared webServer below is not used by them.
    ...(haveWebKit
      ? [
          {
            name: 'webkit-ipad',
            testMatch: TABLET_SPECS,
            use: { ...devices['iPad Pro 11 landscape'], launchOptions: {} },
          },
          {
            name: 'webkit-ipad-portrait',
            testMatch: TABLET_SPECS,
            use: { ...devices['iPad Pro 11'], launchOptions: {} },
          },
          // Phones (design/28 §8): WebKit with the iPhone 13 descriptor, the whole screen as the viewport.
          {
            name: 'webkit-iphone',
            testMatch: PHONE_SPECS,
            use: {
              ...devices['iPhone 13'],
              viewport: { width: 390, height: 844 },
              contextOptions: { screen: { width: 390, height: 844 } },
              launchOptions: {},
            },
          },
        ]
      : []),
    // Android (design/28 §8, design/23 "Projects"): Chromium with touch, modelled as Android Chrome by
    // e2e/touchdevice.ts (an init script without WebHID and Window Management, which desktop Chromium has).
    {
      name: 'chromium-android',
      testMatch: PHONE_SPECS,
      use: {
        ...chromiumDevice('Pixel 5'),
        viewport: { width: 360, height: 800 },
        contextOptions: { screen: { width: 360, height: 800 } },
      },
    },
    // An Android tablet (and an unfolded foldable) gets the regular layout: the iPad specs in Chromium.
    {
      name: 'chromium-tablet',
      testMatch: TABLET_SPECS,
      use: {
        ...chromiumDevice('Galaxy Tab S4'),
        viewport: { width: 800, height: 1280 },
        contextOptions: { screen: { width: 800, height: 1280 } },
      },
    },
  ],
  webServer: {
    // Per-port data so concurrent runs on different ports never wipe each other's hub (not under test-results,
    // which Playwright clears at the start of a run, possibly after the hub has started).
    command: `rm -rf .e2e-data/web-${PORT} && node apps/hub/dist/main.js`,
    url: `http://localhost:${PORT}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      ORDO_DATA: `.e2e-data/web-${PORT}`,
      ORDO_DOMAIN: 'localhost',
      ORDO_PORT: String(PORT),
      ORDO_HOST: '127.0.0.1',
      ORDO_DEV_PIN: '246810',
      ORDO_TZ: 'UTC',
      // The free-space floor is off: it would refuse every upload on a CI or dev volume with less free than the
      // floor (5 % of the volume, 5 to 25 GiB), whatever the spec is about; the floor has its own tests.
      ORDO_MIN_FREE_GB: '0',
    },
  },
});
