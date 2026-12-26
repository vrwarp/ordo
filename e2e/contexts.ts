import type { Browser, BrowserContext, test as base } from '@playwright/test';

/**
 * Close, after each test of the file, every browser context the test opened with `browser.newContext()` and left open.
 * Playwright closes only the contexts of its own fixtures: one a spec opens itself lives until the worker's browser
 * ends, and a CI shard runs nearly all its specs in one browser. Each such page keeps its renderer (and its service
 * worker's) for the rest of the shard, looking for a hub that is gone: the accounts and Decks specs left so many that a
 * runner of 16 GB was lost later on, in a spec that needs memory (docs/design/23 "CI").
 * A context opened in a `beforeAll` stays.
 */
export function closeContextsAfterEach(test: typeof base): void {
  let kept = new Set<BrowserContext>();
  test.beforeEach(({ browser }: { browser: Browser }) => {
    kept = new Set(browser.contexts());
  });
  test.afterEach(async ({ browser }: { browser: Browser }) => {
    await Promise.all(
      browser
        .contexts()
        .filter((c) => !kept.has(c))
        .map((c) => c.close()),
    );
  });
}
