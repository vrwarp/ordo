import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { portOf } from './ports.ts';
import { PRERENDER_ANCHORED, PRERENDER_ON } from '../packages/domain/src/prerender.ts';
import { probeMedia, WHOLE, wholeCentre, wholeColor, wholeDeck } from './pptxdecks.ts';
import { at, capture, settledOn } from './pptxlive.ts';

/**
 * The GitHub Pages demo's VM hub (docs/design/26-pages-demo.md, "The VM hub"): the real hub, in a Linux machine
 * (unkernel) in the operator tab, resumed from the build's snapshot. Served as Pages serves a project site, static
 * files under /ordo/, with range requests (the machine reads its system image by range, as from Pages).
 * Needs `pnpm build && pnpm build:pages` with the VM hub (CI builds it); skipped when site/vm/ is missing.
 * Its port: e2e/ports.ts row 'pages-demo-vm'.
 *
 * One visitor's path: the first visit resumes the build's snapshot signed in; the hub's diagnostics export, the VM
 * logs download and the hub console work; a ProPresenter import goes through the
 * relay into the real hub; the hub is saved and a reload resumes that save; Go live, the output window follows the
 * hub over its socket (bus 'hub', not the fallback bus); a change the hub had no time to save boots the machine on
 * the visitor's disk on the next load and keeps it; Reset demo starts again from the build's snapshot.
 *
 * A heavy deck in the demo (Q120, QD2): the VM hub has no LibreOffice and follows the one switch, so with
 * pictures on the import keeps the heavy slides whole with their pre-render record; the demo makes no pictures, so the
 * deck goes live with the W33 line, the output draws the slide itself (the fallback), and nothing writes a picture.
 * The VM sets no ORDO_PRERENDER_MOVING, so B2's moving switch follows `PRERENDER_ANCHORED` (apps/hub/test/demo-vm-prerender.test.ts):
 * with it on, the video slide (a looping clip as its motion background, its only anchor) is kept whole too, with the record
 * `{ why: ['count'], live: [] }` (ADR 0018 Decisions 1 and 4), and W33 names three slides; with it off, two.
 */
const SITE = resolve('site');
const PORT = portOf('pages-demo-vm');
const BASE = `http://localhost:${PORT}/ordo/`;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.map': 'application/json',
};

test.skip(
  !existsSync(join(SITE, 'vm/manifest.json')),
  'site/vm is not built (pnpm build && pnpm build:pages)',
);

let server: Server;
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', BASE);
    if (!url.pathname.startsWith('/ordo/')) {
      res.writeHead(404).end('not found');
      return;
    }
    let path = join(SITE, decodeURIComponent(url.pathname.slice('/ordo/'.length)));
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
    if (!path.startsWith(SITE) || !existsSync(path)) {
      res.writeHead(404).end('not found');
      return;
    }
    const st = statSync(path);
    const head = {
      'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
      'accept-ranges': 'bytes',
      etag: `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`,
    };
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (range) {
      const start = Number(range[1]);
      const end = range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      res.writeHead(206, {
        ...head,
        'content-range': `bytes ${start}-${end}/${st.size}`,
        'content-length': end - start + 1,
      });
      if (req.method === 'HEAD') return void res.end();
      createReadStream(path, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...head, 'content-length': st.size });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(path).pipe(res);
  });
  await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', () => r()));
});
test.afterAll(() => new Promise<void>((r) => server.close(() => r())));

type VmStatus = { lastWriteAt: number; checkpointAt: number; saving: boolean };
type VmWindow = { __ordoVm?: { started: string; status(): VmStatus } | null };

/** Wait until the operator app runs on the VM hub; returns how this load started it. */
async function vmUp(page: Page, timeout = 60_000): Promise<string> {
  await expect(page.locator('[data-demo-banner]')).toBeVisible({ timeout });
  return page.evaluate(() => (window as unknown as VmWindow).__ordoVm?.started ?? 'none');
}

/** Wait until the host saved every change the hub took (a checkpoint newer than the last write). */
async function saved(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const s = (window as unknown as VmWindow).__ordoVm!.status();
          return s.checkpointAt >= s.lastWriteAt && !s.saving;
        }),
      { timeout: 60_000 },
    )
    .toBe(true);
}

/** Channel difference allowed between a picture's colour and what the output draws (pptx-prerender-import's). */
const TOL = 12;
/** Pictures of the 300 the output must draw at least (the render clamp's share; pptx-prerender-import's). */
const MIN_DRAWN = 8;
const OUT = 'test-results/pages-demo-vm';
let deck = '';
test.beforeAll(() => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  deck = wholeDeck(join(OUT, 'deck'), probeMedia(join(OUT, 'media')));
});

/** A hub call through the page (the relay), as the operator app makes it. */
const hubCall = <T>(page: Page, path: string, init?: { method: string; body: unknown }) =>
  page.evaluate(
    async ({ path, init }) => {
      const r = await fetch(`api/v1/${path}`, {
        method: init?.method ?? 'GET',
        headers: init ? { 'content-type': 'application/json', 'x-ordo': '1' } : {},
        body: init ? JSON.stringify(init.body) : undefined,
      });
      if (!r.ok) throw new Error(`${init?.method ?? 'GET'} ${path}: ${r.status} ${await r.text()}`);
      return r.json();
    },
    { path, init },
  ) as Promise<T>;

const venueName = (page: Page) =>
  page.evaluate(
    async () =>
      ((await (await fetch('api/v1/settings/general')).json()) as { venueName?: string }).venueName ?? '',
  );

test('the Pages demo runs the real hub in the browser: resume, relay, save, live outputs, boot, reset', async ({
  context,
  page,
}) => {
  test.setTimeout(900_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The VM host's own steps (vm-host.ts logs them at debug level): what a failure shows of where the start stood.
  page.on('console', (m) => {
    if (/^\[vm\] (\d+ ms|checkpoint|the saved|the machine)/.test(m.text())) console.log(`  ${m.text()}`);
  });

  // First visit: the build's snapshot, signed in, the sample service, and the app's hub socket connected.
  await page.goto(BASE);
  expect(await vmUp(page)).toBe('snapshot');
  await expect(page.locator('.studio-statusbar')).toHaveAttribute('data-sb-hub-status', 'connected', {
    timeout: 30_000,
  });
  const health = await page.evaluate(async () => (await fetch('api/v1/health')).json());
  expect(health).toMatchObject({ ok: true, library: 'up' });
  // Q120 (one switch for all hubs): the VM hub is on `auto`, so it answers what the release's switch says.
  expect(health.prerender).toBe(PRERENDER_ON ? 'on' : 'off');
  await page.evaluate(() => {
    location.hash = '#/library';
  });
  await expect(page.getByText('Amazing Grace', { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  // Diagnostics. The hub's own export goes through the relay as on a server.
  const exported = await page.evaluate(async () => {
    const r = await fetch('api/v1/diagnostics/export');
    const b = new Uint8Array(await r.arrayBuffer());
    return { status: r.status, type: r.headers.get('content-type'), zip: b[0] === 0x50 && b[1] === 0x4b };
  });
  expect(exported).toMatchObject({ status: 200, zip: true });
  // The demo dialog's VM logs: one .tar.gz with the hub's log, the machine's and this page's side.
  await page.locator('[data-demo-banner]').click();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.getByRole('button', { name: 'Download VM logs' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^ordo-vm-logs-[0-9a-f]+-.+\.tar\.gz$/);
  const logs = test.info().outputPath('vm-logs.tar.gz');
  await download.saveAs(logs);
  const listed = execFileSync('tar', ['tzf', logs], { encoding: 'utf8' });
  for (const f of [
    'hub.log',
    'supervisor.json',
    'dmesg.txt',
    'ps.txt',
    'system.txt',
    'page.json',
    'host.log',
  ])
    expect(listed, `${f} in the VM logs`).toContain(`/${f}`);
  const pageJson = JSON.parse(
    execFileSync('tar', ['xzOf', logs, '--wildcards', '*/page.json'], { encoding: 'utf8' }),
  ) as { started: string; build: { id: string } };
  expect(pageJson.started).toBe('snapshot');
  const hubLog = execFileSync('tar', ['xzOf', logs, '--wildcards', '*/hub.log'], { encoding: 'utf8' });
  expect(hubLog).toContain('child process ready');
  expect(readFileSync(logs).byteLength).toBeGreaterThan(1000);
  // The hub console: a root shell in the machine.
  await page.getByRole('button', { name: 'Hub console' }).click();
  const consoleBox = page.locator('[data-vm-console]');
  await expect(consoleBox).toBeVisible();
  // The shell's prompt names its working directory, the hub's data folder.
  await expect(consoleBox.locator('.xterm-rows')).toContainText('/data/ordo', { timeout: 30_000 });
  await consoleBox.locator('.xterm').click();
  await page.keyboard.type('echo ordo-$((6*7)) $(whoami) $(test -f /data/ordo/ordo.db && echo db)\n');
  await expect(consoleBox.locator('.xterm-rows')).toContainText('ordo-42 root db', { timeout: 30_000 });
  await consoleBox.locator('[data-vm-console-close]').click();
  await expect(consoleBox).toHaveCount(0);

  // A ProPresenter bundle, uploaded through the relay and imported by the real hub.
  await page.evaluate(() => {
    location.hash = '#/library/import';
  });
  await page
    .locator('input[type=file][accept*=".zip"]')
    .setInputFiles(resolve('packages/importers/test-fixtures/pro7/RestBildExportFromPP.probundle'));
  await expect(page.getByText(/^Done$/).first()).toBeVisible({ timeout: 180_000 });
  await page.evaluate(() => {
    location.hash = '#/library';
  });
  await expect(page.getByText('TestBild', { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  // Saved once the hub is quiet; a reload resumes that save, with the import.
  await saved(page);
  await page.reload();
  expect(await vmUp(page)).toBe('checkpoint');
  await expect(page.locator('.studio-statusbar')).toHaveAttribute('data-sb-hub-status', 'connected', {
    timeout: 30_000,
  });
  await page.evaluate(() => {
    location.hash = '#/library';
  });
  await expect(page.getByText('TestBild', { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  // Go live on the hub (it prepares the service first), launch the outputs: the output follows the hub's socket.
  await page.evaluate(() => {
    location.hash = '#/playlists';
  });
  await page.getByText('Sample service').first().click();
  await page.getByRole('button', { name: 'Go live', exact: true }).click();
  await expect
    .poll(
      async () =>
        page.evaluate(async () => ((await (await fetch('api/v1/health')).json()) as { mode: string }).mode),
      { timeout: 180_000 },
    )
    .toBe('live');
  await page.getByRole('button', { name: 'Launch screens', exact: true }).click();
  const outs = () => context.pages().filter((p) => !p.isClosed() && p.url().includes('/ordo/output/'));
  await expect.poll(() => outs().length, { timeout: 30_000 }).toBe(1);
  const out = outs()[0]!;
  await expect
    .poll(
      () =>
        out
          .evaluate(
            () => (window as unknown as { __ordo?: { state(): { bus: string } } }).__ordo?.state().bus,
          )
          .catch(() => undefined),
      { timeout: 60_000 },
    )
    .toBe('hub');
  const showing = () =>
    out
      .evaluate(
        () =>
          (window as unknown as { __ordo: { state(): { held: { live: string }[] } } }).__ordo.state().held[1]
            ?.live ?? '',
      )
      .catch(() => '');
  await expect
    .poll(
      async () => {
        if (!(await showing())) {
          await page.bringToFront();
          await page.keyboard.press('Space');
        }
        return (await showing()).length > 0;
      },
      { timeout: 60_000, intervals: [3000] },
    )
    .toBe(true);
  await page.bringToFront();
  await page.getByRole('button', { name: 'End service' }).click();
  await page.locator('.backdrop button', { hasText: 'End service' }).click();
  await expect
    .poll(
      async () =>
        page.evaluate(async () => ((await (await fetch('api/v1/health')).json()) as { mode: string }).mode),
      { timeout: 60_000 },
    )
    .not.toBe('live');
  await out.close();

  // A heavy deck (Q120, QD2): kept whole with its record, live with the W33 line, drawn by the output, no picture written.
  if (PRERENDER_ON) {
    const pictureWrites: string[] = [];
    context.on('request', (r) => {
      if (r.method() !== 'GET' && /\/prerenders(\/|\?|$)/.test(new URL(r.url()).pathname))
        pictureWrites.push(`${r.method()} ${r.url()}`);
    });
    await page.evaluate(() => {
      location.hash = '#/library/import';
    });
    await page.locator('input[type=file][accept*=".pptx"]').setInputFiles(deck);
    type Stored = { id: string; backgroundMediaId?: string; prerender?: { why: string[]; live?: string[] } };
    const caps = await hubCall<{ prerender?: { state?: string; moving?: string } }>(page, 'capabilities');
    expect(caps.prerender?.moving, 'the VM hub\u2019s moving switch (auto)').toBe(
      PRERENDER_ANCHORED ? 'on' : 'off',
    );
    const moving = caps.prerender?.moving === 'on';
    let deckId = '';
    await expect
      .poll(
        async () => {
          const list = await hubCall<{ id: string; title?: string; name?: string }[]>(page, 'presentations');
          deckId = list.find((p) => (p.title ?? p.name) === 'Whole slides')?.id ?? '';
          return deckId;
        },
        { timeout: 300_000, message: 'the heavy deck in the VM hub' },
      )
      .not.toBe('');
    // The import's follow-ups done before Go live (a Go live while the library still stores the deck can be told
    // "The library did not answer", as a visitor would be: one run here went live before the jobs ended).
    await expect
      .poll(
        async () => {
          const r = await hubCall<{ state: string }[] | { jobs: { state: string }[] }>(page, 'jobs');
          const jobs = Array.isArray(r) ? r : r.jobs;
          return jobs.every((j) => j.state === 'done' || j.state === 'failed');
        },
        { timeout: 300_000, message: 'the import jobs of the heavy deck done' },
      )
      .toBe(true);
    const stored = await hubCall<{ sections: { slides: Stored[] }[] }>(page, `presentations/${deckId}`);
    const slides = stored.sections.flatMap((x) => x.slides);
    expect(slides).toHaveLength(WHOLE.slides.length);
    expect(slides[0]!.prerender, 'an ordinary slide has no record').toBeUndefined();
    expect(slides[1]!.prerender?.why, 'the 300-picture slide is kept whole').toContain('count');
    expect(slides[2]!.prerender?.why, 'the long-text slide is kept whole').toContain('bytes');
    expect(
      slides[3]!.backgroundMediaId,
      'the clip stays as the video slide\u2019s motion background',
    ).toBeTruthy();
    if (moving)
      expect(
        slides[3]!.prerender,
        'B2: the video slide is kept whole, its own background its own layer',
      ).toEqual({
        why: ['count'],
        live: [],
      });
    else expect(slides[3]!.prerender, 'a video keeps a slide out (moving off)').toBeUndefined();
    const pl = await hubCall<{ id: string }>(page, 'playlists', {
      method: 'POST',
      body: { name: 'Heavy deck', items: [{ id: 'deck', kind: 'presentation', presentationId: deckId }] },
    });
    await page.evaluate((id) => {
      location.hash = `#/playlists/${id}`;
    }, pl.id);
    await page.getByRole('button', { name: 'Go live', exact: true }).click();
    await expect
      .poll(async () => (await hubCall<{ mode: string }>(page, 'health')).mode, { timeout: 180_000 })
      .toBe('live');
    // W33: the hub's go-live check and the operator's banner say the slides kept whole have no picture yet (the video slide
    // too under B2, ADR 0018 Decisions 1 and 4): exactly 3 with moving on, 2 with it off.
    const n = moving ? 3 : 2;
    const degraded = (
      await hubCall<{ state: { resolved?: { degraded?: { reason: string }[] } } }>(page, 'live')
    ).state.resolved?.degraded?.map((d) => d.reason);
    const w33 = degraded?.find((r) => r.includes(' no picture yet. '));
    expect(w33, `W33 among ${JSON.stringify(degraded)}`).toBeDefined();
    expect(w33).toMatch(new RegExp(`^${n} slides of ".*" have no picture yet\\.`));
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    await expect(page.locator('[data-degraded]')).toContainText('no picture yet', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Launch screens', exact: true }).click();
    await expect.poll(() => outs().length, { timeout: 30_000 }).toBe(1);
    const heavyOut = outs()[0]!;
    const outErrors: string[] = [];
    heavyOut.on('pageerror', (e) => outErrors.push(e.message));
    await heavyOut.setViewportSize({ width: 1280, height: 720 });
    await hubCall(page, 'live/events', {
      method: 'POST',
      body: { id: `vm-heavy-${Date.now()}`, event: { k: 'go', cueIndex: 1, at: Date.now() } },
    });
    await settledOn(heavyOut, 1);
    // The output draws the slide itself: at least the render clamp's share of the 300 pictures.
    let drawn = 0;
    await expect
      .poll(
        async () => {
          const shot = await capture(heavyOut, join(OUT, 'heavy-output.png'));
          drawn = 0;
          for (let i = 0; i < WHOLE.pictures; i++) {
            const got = at(shot, wholeCentre(i));
            if (got.every((v, k) => Math.abs(v - wholeColor(i)[k]!) <= TOL)) drawn++;
          }
          return drawn;
        },
        { timeout: 60_000, message: 'pictures of the heavy slide the output draws' },
      )
      .toBeGreaterThanOrEqual(MIN_DRAWN);
    test.info().annotations.push({ type: 'heavy slide pictures drawn (of 300)', description: String(drawn) });
    // No picture: none written from any page, none stored on the hub. (That the demo never bakes is unit-held,
    // capabilities.test.ts C12: here a baking demo would not have written one yet, since the first sweep waits 15 s
    // and nothing is made during a service.)
    const listing = await hubCall<{ keys: { sizes: number[] }[]; failures: unknown[] }>(
      page,
      `presentations/${deckId}/prerenders`,
    );
    // One key per slide kept whole (n: the video slide too under B2), none with a picture size.
    expect(listing.keys.map((k) => k.sizes)).toEqual(Array.from({ length: n }, () => []));
    expect(pictureWrites).toEqual([]);
    expect(outErrors).toEqual([]);
    await page.bringToFront();
    await page.getByRole('button', { name: 'End service' }).click();
    await page.locator('.backdrop button', { hasText: 'End service' }).click();
    await expect
      .poll(async () => (await hubCall<{ mode: string }>(page, 'health')).mode, { timeout: 60_000 })
      .not.toBe('live');
    await heavyOut.close();
  }

  // A change the hub had no time to save: the next load boots the machine on the visitor's disk, and keeps it.
  await saved(page);
  await page.evaluate(async () => {
    const g = (await (await fetch('api/v1/settings/general')).json()) as Record<string, unknown>;
    const r = await fetch('api/v1/settings/general', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-ordo': '1' },
      body: JSON.stringify({ ...g, venueName: 'Booted on my disk' }),
    });
    if (!r.ok) throw new Error(`PUT settings: ${r.status}`);
  });
  await page.reload();
  expect(await vmUp(page, 600_000)).toBe('boot');
  expect(await venueName(page)).toBe('Booted on my disk');
  await page.evaluate(() => {
    location.hash = '#/library';
  });
  await expect(page.getByText('TestBild', { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  // Reset: the build's snapshot again, the visitor's work gone.
  await page.locator('[data-demo-banner]').click();
  await page.getByRole('button', { name: 'Reset demo' }).click();
  await Promise.all([
    page.waitForEvent('load', { timeout: 60_000 }),
    page.locator('.backdrop button', { hasText: 'Reset' }).click(),
  ]);
  expect(await vmUp(page)).toBe('snapshot');
  await page.evaluate(() => {
    location.hash = '#/library';
  });
  await expect(page.getByText('Amazing Grace', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('TestBild', { exact: true })).toHaveCount(0);
  expect(await venueName(page)).not.toBe('Booted on my disk');
  expect(errors).toEqual([]);
});

test('Decks in the Pages demo works on the real hub: a change, a comment and a show', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('ordo.myName', 'Maria');
  });
  await page.goto(BASE);
  await vmUp(page);
  await page.getByRole('link', { name: 'Decks' }).click();
  await page.getByRole('link', { name: 'Edit The Good Samaritan' }).click({ timeout: 120_000 });
  await expect(page.locator('[data-slide-id]')).toHaveCount(6, { timeout: 30_000 });
  await page.getByRole('button', { name: 'New slide', exact: true }).click();
  await page.getByRole('button', { name: 'Two columns' }).click();
  await expect(page.locator('[data-slide-id]')).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Comments', exact: true }).click();
  await page.getByLabel('Comment on this slide').fill('Hello');
  await page.locator('[data-comments]').getByRole('button', { name: 'Send' }).click();
  await expect(page.locator('.comment')).toHaveCount(1, { timeout: 30_000 });
  await page.locator('[data-slide-id]').first().click();
  await page.getByRole('button', { name: 'Where to present' }).click();
  const opened = page.context().waitForEvent('page');
  await page.getByRole('menuitem', { name: 'Present in a window for a video call' }).click();
  const show = await opened;
  await page.bringToFront();
  await expect(page.locator('[data-count]')).toHaveText('1 / 7', { timeout: 30_000 });
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-count]')).toHaveText('2 / 7');
  await page.getByRole('button', { name: 'End show' }).click();
  await expect.poll(() => show.isClosed()).toBe(true);
  expect(errors).toEqual([]);
});

test('the demo has people: a private deck, shared with Booth, and a booth that locks', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const DRAFT = 'Love your enemies (draft)';
  const titles = async (p: Page) =>
    (await hubCall<{ title: string }[]>(p, 'presentations')).map((d) => d.title);

  // Booth is the booth computer: Maria's draft and the team's deck are not there, her shared sermon is.
  await page.goto(BASE);
  await vmUp(page);
  const inBooth = await titles(page);
  expect(inBooth).toContain('The Good Samaritan');
  expect(inBooth).not.toContain(DRAFT);
  expect(inBooth).not.toContain('Youth night');

  // Decks, beside it in the same browser, is Maria: the draft is hers. She shares it with Booth.
  const decks = await page.context().newPage();
  decks.on('pageerror', (e) => errors.push(e.message));
  await decks.goto(`${BASE}decks.html`);
  await expect(decks.getByRole('link', { name: `Edit ${DRAFT}` })).toBeVisible({ timeout: 120_000 });
  const draft = (await hubCall<{ id: string; title: string }[]>(decks, 'presentations')).find(
    (d) => d.title === DRAFT,
  )!;
  await decks.getByRole('link', { name: `Edit ${DRAFT}` }).click();
  await decks
    .getByRole('button', { name: /^Share/ })
    .first()
    .click();
  await decks.getByRole('combobox', { name: 'Booth: what they can do' }).selectOption('edit');
  await expect.poll(() => titles(page), { timeout: 30_000 }).toContain(DRAFT);
  const seen = await hubCall<{ id: string }[]>(page, 'presentations');
  expect(seen.map((d) => d.id)).toContain(draft.id);

  // Lock: the PIN is on the page, and opens it again.
  await page.bringToFront();
  await page.locator('[data-lock]').first().click();
  await expect(page.locator('[data-demo-pin]')).toContainText('246810', { timeout: 30_000 });
  await page.locator('input.pin').fill('246810');
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('input.pin')).toHaveCount(0, { timeout: 30_000 });
  expect(errors).toEqual([]);
});
