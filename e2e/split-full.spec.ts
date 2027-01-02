import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { budgetMs } from '../packages/domain/src/timing.test-util.ts';
import { builtFiles, decksOnlyFiles, holds, operatorAssets } from './bundlefiles.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, hubLive, liveService, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';

/**
 * Phones P0, the code split, on the venue PC (design/28 §3.1, principle 1: the full profile behaves as today).
 * Its pages come from the registry and are preloaded at startup, so: the live keys work right after sign-in
 * (the operate services are installed synchronously), the editor's first open and the settings' first open
 * show no "Loading…" (no React.lazy fallback), every regular chunk is loaded before the Shell's first paint,
 * and the service worker still precaches every built file. Chromium; its own hub (row 'split-full').
 */
const PORT = portOf('split-full');
const op = `http://op.localhost:${PORT}`;

let hub: HubProcess;
let api: APIRequestContext;
let songId: string;

test.beforeAll(async () => {
  hub = HubProcess.fresh(PORT);
  await hub.start();
  api = await hubApi(PORT);
  await liveService(api, 1);
  const list = (await (await api.get('presentations')).json()) as { id: string }[];
  songId = list[0]!.id;
});

test.afterAll(async () => {
  await api?.dispose();
  hub?.kill();
});

/**
 * Record, from before the first script, every registry "Loading…" ([data-page-loading]) and React.lazy fallback
 * (d0f49cb's `.page > .center.muted`, the direct child) a page shows, and the registry at the Shell's paint. A
 * page's own loading line (the editor's while it opens the presentation) is not the registry's.
 */
async function watchLoading(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __loading?: string[];
      __pagesAtShell?: unknown;
      __ordo?: { pages?: () => unknown };
    };
    w.__loading = [];
    new MutationObserver(() => {
      for (const el of document.querySelectorAll('[data-page-loading], .page > .center.muted')) {
        const t = el.textContent?.trim() ?? '';
        const what = `${el.hasAttribute('data-page-loading') ? 'registry' : 'page'} ${location.hash} ${t}`;
        if (t === 'Loading…' && !w.__loading!.includes(what)) w.__loading!.push(what);
      }
      if (w.__pagesAtShell === undefined && document.querySelector('.app'))
        w.__pagesAtShell = w.__ordo?.pages ? w.__ordo.pages() : null;
    }).observe(document, { childList: true, subtree: true });
  });
}
const loadingSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __loading?: string[] }).__loading ?? []);

test('(a) the live keys work right after sign-in: Space takes the next cue', async ({ page }) => {
  await login(page, op);
  const before = await hubLive(api);
  await page.bringToFront();
  await page.keyboard.press('Space');
  await expect.poll(() => hubLive(api), { timeout: 15_000 }).not.toBe(before);
});

test('(b) the editor opens at once from the live view, with no Loading…', async ({ page }) => {
  await watchLoading(page);
  await login(page, op);
  const ms = await page.evaluate(
    (id) =>
      new Promise<number>((resolve) => {
        const t0 = performance.now();
        const done = () => {
          if (document.querySelector('[aria-label="Presentation title"]')) {
            obs.disconnect();
            resolve(performance.now() - t0);
          }
        };
        const obs = new MutationObserver(done);
        obs.observe(document, { childList: true, subtree: true });
        location.hash = `#/edit/${id}`;
      }),
    songId,
  );
  // The editor's own line while it opens the presentation is today's; the registry's never shows.
  expect((await loadingSeen(page)).filter((l) => l.startsWith('registry'))).toEqual([]);
  expect(ms).toBeLessThan(budgetMs(1_000));
});

test('(c) the first open of the settings shows no Loading…', async ({ page }) => {
  await watchLoading(page);
  await login(page, op);
  await page.evaluate(() => {
    location.hash = '#/settings/general';
  });
  await expect(page.locator('.settings-body')).toBeVisible();
  await page.evaluate(() => {
    location.hash = '#/setup';
  });
  await expect(page.getByRole('heading', { name: 'Screens', exact: true })).toBeVisible();
  await page.waitForTimeout(200);
  expect(await loadingSeen(page)).toEqual([]);
});

test('(d) every regular chunk has loaded before the Shell first paints', async ({ page }) => {
  await watchLoading(page);
  await login(page, op);
  const at = (await page.evaluate(
    () => (window as unknown as { __pagesAtShell?: unknown }).__pagesAtShell,
  )) as { name: string; status: string }[] | null | undefined;
  expect(at, '__ordo.pages() at the Shell’s first paint').toBeTruthy();
  const names = (at ?? []).map((p) => p.name).sort();
  expect(names).toEqual(
    [
      'after',
      'bible',
      'compact',
      'edit',
      'find',
      'fonts',
      'fromTemplate',
      'hubSetup',
      'import',
      'live',
      'media',
      'music',
      'newSong',
      'operate',
      'plans',
      'previews',
      'settings',
      'setup',
      'themes',
      'trash',
      'words',
    ].sort(),
  );
  // Every regular chunk loaded; the phone's own (its frame, a song's words) never requested on the venue PC.
  const phones = ['compact', 'words'];
  expect((at ?? []).filter((p) => !phones.includes(p.name) && p.status !== 'loaded')).toEqual([]);
  expect((at ?? []).filter((p) => phones.includes(p.name)).map((p) => p.status)).toEqual(['idle', 'idle']);
  const now = await page.evaluate(() =>
    (window as unknown as { __ordo: { pages(): { name: string; status: string }[] } }).__ordo.pages(),
  );
  expect(now.filter((p) => phones.includes(p.name)).map((p) => p.status)).toEqual(['idle', 'idle']);
});

/**
 * B2 lazy, deepen 2: the build merges chunks under 2,000 B (apps/operator/vite.config.ts), so the venue PC fetches
 * no tiny script before its Shell. Before, the first-load split's shared chunks (keys 182 B, demo 98 B and five
 * more under 1,000 B) were each a request; the scripts fetched before the Shell went from 56 to 45. Sizes are of
 * the built files, so a script the service worker serves counts the same.
 */
test('(j) the venue PC fetches no script under 1,000 B before the Shell first paints', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __shellAt?: number };
    new MutationObserver((_, o) => {
      if (w.__shellAt === undefined && document.querySelector('.app')) {
        w.__shellAt = performance.now();
        o.disconnect();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await login(page, op);
  const fetched = await page.evaluate(() => {
    const at = (window as unknown as { __shellAt?: number }).__shellAt ?? Number.POSITIVE_INFINITY;
    return performance
      .getEntriesByType('resource')
      .filter((e) => e.startTime < at)
      .map((e) => new URL(e.name).pathname)
      .filter((p) => /\/assets\/[^/]+\.js$/.test(p))
      .map((p) => p.slice(p.lastIndexOf('/') + 1));
  });
  const sized = fetched.map((f) => ({ f, size: statSync(join(operatorAssets(), f)).size }));
  test.info().annotations.push({ type: 'scripts before the Shell', description: String(sized.length) });
  expect(sized.length, 'the scripts the venue PC fetched before its Shell').toBeGreaterThan(10);
  expect(sized.filter((s) => s.size < 1_000)).toEqual([]);
});

/** The service worker's precache, as paths under the app (`assets/<file>`, `index.html`), sorted. */
const precached = (page: Page) =>
  page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const names = (await caches.keys()).filter((k) => k.startsWith('ordo-shell-'));
    if (!names.length) return [];
    const c = await caches.open(names[0]!);
    return (await c.keys()).map((r) => new URL(r.url).pathname.replace(/^\//, '')).sort();
  });

/** The model of the background finder, 10 MB that few venues use: kept from its first use on (src/sw/sets.ts). */
const AT_FIRST_USE = ['ideaVectors', 'meaning.worker', 'tern_engine_bg'];
/** Every built file (no source maps) and index.html: what the venue PC's service worker precaches. */
/** But what only Decks' page opens (design/31): its own service worker set holds that. And AT_FIRST_USE's three. */
const everyBuiltFile = () => {
  const decks = decksOnlyFiles();
  const later = readdirSync(operatorAssets()).filter(
    (f) => !f.endsWith('.map') && AT_FIRST_USE.some((n) => f.startsWith(`${n}-`)),
  );
  expect(later, 'the files left for their first use').toHaveLength(AT_FIRST_USE.length);
  return [
    ...readdirSync(operatorAssets())
      .filter((f) => !f.endsWith('.map') && !decks.has(f) && !later.includes(f) && !/^decks-.*\.css$/.test(f))
      .map((f) => `assets/${f}`),
    'index.html',
  ].sort();
};

/** The pages that left the first load (B2 Q99.a, ADR 0018 "As built"): each built chunk named by its source. */
const SPLIT_PAGES = [
  'views/library/MediaTab.tsx',
  'views/library/NewSongDialog.tsx',
  'views/auth/SetupView.tsx',
] as const;
function chunkOf(source: string): string {
  const files = [...builtFiles(operatorAssets()).values()].filter(
    (f) => f.file.endsWith('.js') && holds(f, `src/${source}`),
  );
  expect(
    files.map((f) => f.file),
    `the built chunk of ${source}`,
  ).toHaveLength(1);
  return `assets/${files[0]!.file}`;
}

test('(e) the service worker precaches every built file of the booth but the finder’s model', async ({
  page,
}) => {
  await login(page, op);
  const expected = everyBuiltFile();
  await expect.poll(() => precached(page), { timeout: 30_000 }).toEqual(expected);
  // Named, not only counted: the three pages that left the first load are precached on the venue PC.
  const cached = await precached(page);
  for (const source of SPLIT_PAGES) expect(cached, source).toContain(chunkOf(source));
  expect(
    await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL ?? '',
    ),
  ).toMatch(/\/sw\.js$/);
});

/**
 * B2 Q99.a deepen: the pages that left the first load open from the precache with the network gone for every built
 * file. The context aborts every request for a built file that reaches the network (the page's own and the service
 * worker's), so after a reload the app, the Media tab and the New song dialog can only come from the service
 * worker's cache. The hub's API stays up (the venue PC's hub is on the same computer; only the files are offline).
 */
test('(h) offline from the precache: a reload opens the Media tab and New song with no built file from the network', async ({
  page,
  context,
}) => {
  await login(page, op);
  await expect.poll(() => precached(page), { timeout: 30_000 }).toEqual(everyBuiltFile());
  const fromNetwork: string[] = [];
  await context.route(/\/assets\/[^/?#]+$/, (route) => {
    fromNetwork.push(new URL(route.request().url()).pathname);
    return route.abort('internetdisconnected');
  });
  const chunks = new Map<string, boolean>();
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname.replace(/^\//, '');
    if (SPLIT_PAGES.some((s) => chunkOf(s) === path)) chunks.set(path, r.fromServiceWorker());
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Launch screens', exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('link', { name: 'Library' }).click();
  await page.locator('.lib-subbar a', { hasText: 'Media' }).click();
  await expect(page.getByPlaceholder('Search media…')).toBeVisible();
  await page.locator('.lib-subbar a', { hasText: 'Presentations' }).click();
  await page.getByRole('button', { name: 'New song' }).click();
  await expect(page.locator('textarea')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('[data-page-error]')).toHaveCount(0);
  expect(fromNetwork, 'built files the reload asked the network for').toEqual([]);
  // The venue PC preloads all three at startup: the reload fetched each, from the service worker.
  expect(Object.fromEntries(chunks)).toEqual(Object.fromEntries(SPLIT_PAGES.map((s) => [chunkOf(s), true])));
});

/**
 * A chunk that fails to load on the venue PC (review of P0): the live view waited on every regular page, so one
 * failed Import tab fetch showed "Part of ordo could not be loaded" instead of the live view, and in Chromium its
 * Try again could never succeed (a failed dynamic import stays failed for the document in Chromium 153, the suite's pinned
 * browser; WebKit, and Chromium 158, fetch again: refetchesFailedImport). Now a
 * page the live view does not need fails on its own page only, and the gate's Try again reloads the page when
 * importing again cannot work. Service workers are blocked, as on a first visit (the worker would serve the
 * chunk from its cache).
 */
test.describe('a chunk that fails once', () => {
  test.use({ serviceWorkers: 'block' });

  /** Abort the first fetch of a built chunk (by its file name's start); count every fetch of it. */
  async function failOnce(page: Page, name: string): Promise<{ fetches: () => number }> {
    let fetches = 0;
    await page.route(new RegExp(`/assets/${name}-[^/]+\\.js$`), (route) => {
      fetches++;
      if (fetches === 1) return route.abort('connectionreset');
      return route.continue();
    });
    return { fetches: () => fetches };
  }

  /** Abort every fetch of a built chunk until `mend`; `fetches` counts those after it. */
  async function failUntilMended(page: Page, name: string): Promise<{ mend(): void; fetches: () => number }> {
    let mended = false;
    let fetches = 0;
    await page.route(new RegExp(`/assets/${name}-[^/]+\\.js$`), (route) => {
      if (!mended) return route.abort('connectionreset');
      fetches++;
      return route.continue();
    });
    return { mend: () => (mended = true), fetches: () => fetches };
  }

  test('(f) the Import tab fails: the live view comes up at once; the tab shows its own error and loads on Try again', async ({
    page,
    browser,
  }) => {
    const imp = await failOnce(page, 'ImportTab');
    await login(page, op);
    expect(imp.fetches()).toBe(1);
    await expect(page.locator('[data-gate-error]')).toHaveCount(0);
    // The live keys work.
    const before = await hubLive(api);
    await page.bringToFront();
    await page.keyboard.press('Space');
    await expect.poll(() => hubLive(api), { timeout: 15_000 }).not.toBe(before);
    // The tab itself: its error, and Try again brings it (Chromium: by a reload, the service not live here).
    await json(
      api.post('live/events', { data: { id: 'end-f', event: { k: 'endService', at: Date.now() } } }),
    );
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    await expect(page.locator('[data-page-error="import"]')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('[data-pptx-import-mode]')).toBeVisible({ timeout: 30_000 });
    // Fetched again (by a reload where the browser keeps the failed import, by the import itself where it does not).
    // Before a reload it is asked for once more: WebKit would keep the failure else (pages.ts `forgetFailures`).
    expect(imp.fetches()).toBe((await refetchesFailedImport(browser)) ? 2 : 3);
    await liveService(api, 1);
  });

  /**
   * Whether this browser fetches a dynamic import again after it failed once in the same document: Chromium 153 (the
   * suite's pinned browser, CI's) keeps the failure, so the gate's Try again must reload; Chromium 158 (a container's own
   * build) and WebKit fetch again, so its import itself succeeds and no reload is needed. Measured on a page of
   * its own (a routed origin, a module that fails once), in the browser the test runs in.
   */
  async function refetchesFailedImport(browser: Browser): Promise<boolean> {
    const ctx = await browser.newContext();
    try {
      const p = await ctx.newPage();
      let n = 0;
      await p.route('http://refetch.localhost/**', (r) => {
        const path = new URL(r.request().url()).pathname;
        if (path === '/')
          return r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>r</title>' });
        if (path !== '/m.js') return r.abort();
        n++;
        if (n === 1) return r.abort('connectionreset');
        return r.fulfill({ contentType: 'text/javascript', body: 'export const x = 1;' });
      });
      await p.goto('http://refetch.localhost/');
      const second = await p.evaluate(async (url) => {
        await import(url).catch(() => undefined);
        return import(url).then(
          () => true,
          () => false,
        );
      }, '/m.js');
      // Both answers are whole: fetched again and loaded, or not fetched again and failed again.
      expect([second, n], 'the probe module').toEqual(second ? [true, 2] : [false, 1]);
      return second;
    } finally {
      await ctx.close();
    }
  }

  test('(g) the live view’s chunk fails: the error card, and Try again brings up the live view', async ({
    page,
    browser,
  }) => {
    const refetches = await refetchesFailedImport(browser);
    // Not once: the build preloads this chunk beside importing it, and where the browser fetches a failed one again the
    // import gets over a preload that failed, with no card to show.
    const live = await failUntilMended(page, 'LiveView');
    let loads = 0;
    page.on('load', () => {
      loads++;
    });
    await page.goto(`${op}/`);
    await page.locator('input.pin').fill('246810');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(page.locator('[data-gate-error]')).toBeVisible({ timeout: 20_000 });
    live.mend();
    await page.getByRole('button', { name: 'Try again' }).click();
    // Before: it imported again, Chromium answered from its failed import, and the card stayed (3 tries).
    await expect(page.getByRole('button', { name: 'Launch screens', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    expect(live.fetches()).toBe(refetches ? 1 : 2);
    // A browser that keeps the failed import (Chromium 153): by a reload; the Shell had not mounted, so no output
    // window or service was there to lose. A browser that fetches again: its own import, and no reload.
    expect(loads).toBe(refetches ? 1 : 2);
  });

  /**
   * B2 Q99.a deepen: the New song dialog left the first load, so its chunk can fail on the venue PC (a first visit,
   * no service worker). It is not one the live view needs: the live view comes up, and New song shows the page's
   * error in its dialog (never a silent close). Try again during the service never unmounts the Shell (before, the
   * gate shut while the chunk loaded again, stopping the controller and closing the dialog); it brings the dialog where
   * the browser fetches again, and where it keeps the failed import it waits for the service's end, then reloads.
   */
  test('(i) the New song chunk fails: the live view comes up; New song shows its error; Try again during the service keeps the Shell', async ({
    page,
    browser,
  }) => {
    const refetches = await refetchesFailedImport(browser);
    const dialog = await failOnce(page, 'NewSongDialog');
    // The Shell's gate words after the Shell first painted: the Shell was unmounted (its controller stopped).
    await page.addInitScript(() => {
      const w = window as unknown as { __regated?: number };
      w.__regated = 0;
      let shell = false;
      new MutationObserver(() => {
        if (document.querySelector('.app')) shell = true;
        else if (shell && document.body?.textContent?.includes('Connecting to the hub…')) {
          w.__regated!++;
          shell = false;
        }
      }).observe(document, { childList: true, subtree: true });
    });
    const regated = () => page.evaluate(() => (window as unknown as { __regated?: number }).__regated ?? 0);
    let loads = 0;
    page.on('load', () => {
      loads++;
    });
    await login(page, op);
    expect(dialog.fetches()).toBe(1);
    await expect(page.locator('[data-gate-error]')).toHaveCount(0);
    // The service is live (beforeAll): New song's error, and Try again during the service.
    await page.getByRole('link', { name: 'Library' }).click();
    await page.getByRole('button', { name: 'New song' }).click();
    await expect(page.locator('[data-page-error="newSong"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    if (refetches) {
      // A browser that fetches again: the dialog comes, with no reload and the Shell (and the keys) never unmounted.
      await expect(page.locator('textarea')).toBeVisible({ timeout: 20_000 });
      expect(loads).toBe(1);
    } else {
      // Chromium 153 keeps the failed import: never a reload during a service; the error says it comes back after.
      await expect(page.locator('[data-page-held]')).toBeVisible({ timeout: 20_000 });
      expect(loads).toBe(1);
      await json(
        api.post('live/events', { data: { id: 'end-i', event: { k: 'endService', at: Date.now() } } }),
      );
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => loads).toBe(2);
      await expect(page.getByRole('link', { name: 'Library' })).toBeVisible({ timeout: 20_000 });
      await page.getByRole('link', { name: 'Library' }).click();
      await page.getByRole('button', { name: 'New song' }).click();
      await expect(page.locator('textarea')).toBeVisible({ timeout: 20_000 });
    }
    await expect(page.locator('[data-page-error]')).toHaveCount(0);
    expect(await regated(), 'the Shell unmounted for a page’s Try again').toBe(0);
    expect(dialog.fetches()).toBe(refetches ? 2 : 3);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    if (!refetches) await liveService(api, 1);
    // The live keys still work from this window (its controller was never stopped).
    const before = await hubLive(api);
    await page.bringToFront();
    await page.keyboard.press('Space');
    await expect.poll(() => hubLive(api), { timeout: 15_000 }).not.toBe(before);
  });
});

async function json<T>(p: Promise<import('@playwright/test').APIResponse>): Promise<T> {
  const r = await p;
  if (!r.ok()) throw new Error(`${r.url()} -> ${r.status()} ${await r.text()}`);
  return (await r.json()) as T;
}
