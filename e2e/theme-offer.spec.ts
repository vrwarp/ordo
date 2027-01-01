import { expect, type Page, test } from '@playwright/test';
import { type OutputRec, outputs, json, shownSlideCue, waitCacheReady } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { hubApi, liveService, login } from './linkhelpers.ts';
import { portOf } from './ports.ts';

/**
 * A theme saved with another look is offered to the songs that use it (docs/prd/03-editor.md "Themes"), on a hub of its
 * own (e2e/ports.ts row 'theme-offer'), with a service running: the songs change only once the person says so, and what
 * the screens show does not change with them.
 */
const PORT = portOf('theme-offer');
const OP = `http://op.localhost:${PORT}`;
const SIZE = 132;
let hub: HubProcess;

test.beforeAll(async () => {
  hub = HubProcess.fresh(PORT);
  await hub.start();
});
test.afterAll(() => {
  hub?.kill();
});

type Song = {
  id: string;
  rev: number;
  kind: string;
  sections: {
    slides: { overrides?: string[]; objects: { text: string; style: { fontSizePx: number } }[] }[];
  }[];
};
const sizes = (p: Song) => p.sections.flatMap((s) => s.slides.map((x) => x.objects[0]!.style.fontSizePx));

async function typeSize(page: Page, n: number): Promise<void> {
  const size = page.getByLabel('Size', { exact: true }).first();
  await size.fill(String(n));
  await size.press('Enter');
}

test('Save of a theme offers its new look to the songs that use it, and a running service stays as it is', async ({
  page,
  context,
}) => {
  const a = await hubApi(PORT);
  // One song in the service that runs, and one with a slide whose size was set by hand.
  await liveService(a, 1);
  const two = await json<Song>(
    a.post('import/songselect', {
      data: {
        text: 'Second Placeholder Song\n\nVerse 1\nPlaceholder line one\n\nVerse 2\nPlaceholder line two\n',
      },
    }),
  );
  two.sections[1]!.slides[0]!.overrides = ['style.fontSizePx'];
  two.sections[1]!.slides[0]!.objects[0]!.style.fontSizePx = 61;
  await json(a.put(`presentations/${two.id}`, { data: two }));
  const songs = async () =>
    (await json<Song[]>(a.get('presentations')))
      .filter((p) => p.kind === 'song')
      .map((p) => ({ p, s: sizes(p) }));
  const before = await songs();
  expect(before).toHaveLength(2);

  const out: OutputRec = (await outputs(a)).find((o) => o.kind !== 'stage' && o.enabled)!;
  const screen = await context.newPage();
  await screen.goto(
    `http://out${out.hostIndex}.localhost:${PORT}/?output=${out.id}&token=${encodeURIComponent(out.token ?? '')}&test=1&renderer=2d`,
  );
  await waitCacheReady(screen);
  await json(a.post('live/events', { data: { id: 'sel', event: { k: 'select', cue: 1 } } })).catch(
    () => undefined,
  );
  const resolved = async () =>
    JSON.stringify(
      (await json<{ state: { resolved: { presentations: unknown } } }>(a.get('live'))).state.resolved,
    );
  const shown = await resolved();
  const cue = await shownSlideCue(screen);

  await page.bringToFront();
  await login(page, OP);
  await page.goto(`${OP}/#/library/themes`);
  const offer = page.locator('[data-theme-offer]');
  const save = page.getByRole('button', { name: /^Saved?$/ });
  await expect(save).toBeVisible();

  // A new name alone offers nothing.
  await page.getByLabel('Theme name').fill('Sunday');
  await save.click();
  await expect(page.getByText('Theme saved.')).toBeVisible();
  await expect(offer).toHaveCount(0);

  await typeSize(page, SIZE);
  await save.click();
  await expect(offer).toContainText('2 songs use this theme');
  await expect(offer).toContainText('The service that is live keeps its look');
  await page.screenshot({ path: 'test-results/theme-offer/offer.png' });
  expect(await songs()).toEqual(before);

  // Left: nothing changes.
  await offer.getByRole('button', { name: 'Leave them' }).click();
  await expect(offer).toHaveCount(0);
  expect(await songs()).toEqual(before);

  await typeSize(page, SIZE + 4);
  await save.click();
  await offer.getByRole('button', { name: 'Update 2 songs' }).click();
  await expect(page.getByText('2 songs updated to “Sunday”.')).toBeVisible();
  await expect(offer).toHaveCount(0);
  const after = await songs();
  for (const { p, s } of after) {
    const hand = p.id === two.id;
    expect(s).toEqual(s.map((_, i) => (hand && i === 1 ? 61 : SIZE + 4)));
    // Saved once each, so the version before is in its history.
    expect(p.rev).toBe(before.find((b) => b.p.id === p.id)!.p.rev + 1);
  }

  // The service has the versions it began with.
  expect(await resolved()).toBe(shown);
  expect(await shownSlideCue(screen)).toBe(cue);
  await a.dispose();
});

test('a song that someone else edits is left, named, and can be tried again', async ({ page }) => {
  const a = await hubApi(PORT);
  const songs = (await json<Song[]>(a.get('presentations'))).filter((p) => p.kind === 'song');
  const held = songs[0]! as Song & { title: string };
  const editing = (leave: boolean) =>
    json(
      a.post(`presentations/${held.id}/editing`, {
        data: {
          client: 'kim-page',
          name: 'Kim',
          holds: (held.sections[0]!.slides[0] as { id?: string }).id,
          leave,
        },
      }),
    );
  await login(page, OP);
  await page.goto(`${OP}/#/library/themes`);
  const offer = page.locator('[data-theme-offer]');
  await typeSize(page, 90);
  await editing(false);
  await page.getByRole('button', { name: /^Saved?$/ }).click();
  await offer.getByRole('button', { name: `Update ${songs.length} songs` }).click();
  await expect(offer).toContainText(`1 song updated. 1 song still has the look from before.`);
  await expect(offer).toContainText(`Kim is editing “${held.title}”.`);
  await page.screenshot({ path: 'test-results/theme-offer/left.png' });
  await editing(true);
  await offer.getByRole('button', { name: 'Try again' }).click();
  await expect(offer).toHaveCount(0);
  expect(new Set(sizes(await json<Song>(a.get(`presentations/${held.id}`))))).toEqual(new Set([90]));
  await a.dispose();
});
