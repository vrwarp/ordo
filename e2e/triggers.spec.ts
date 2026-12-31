import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type APIRequestContext, type BrowserContext, expect, type Page, test } from '@playwright/test';
import type { Playlist, PlaylistItem, TriggerItem } from '../packages/domain/src/index.ts';
import { json } from './helpers.ts';
import { HubProcess } from './hubproc.ts';
import { portOf } from './ports.ts';
import { apiIn } from './roomshelpers.ts';
import {
  boothLive,
  CUE,
  choose,
  deskGot,
  go,
  live,
  liveRow,
  openStage,
  ran,
  STAGE_COLORS,
  STEPPING,
  send,
  setUpChurch,
  shot,
  stageColor,
  sunday,
} from './triggerhelpers.ts';

/*
 * The hard parts of triggers (design/47 §5 to §7): a desk that only knows "next scene", where one note too many or too few
 * puts every later scene wrong; a booth that loses its hub or is loaded again in a service; MIDI that is off; and the
 * way out, a trigger row. The desk is a pretend one that keeps every note (triggerhelpers.ts).
 */
test.use({ viewport: { width: 1440, height: 900 } });
const PORTS = {
  steps: portOf('triggers', 0),
  link: portOf('triggers', 1),
  row: portOf('triggers', 2),
  off: portOf('triggers', 3),
  old: portOf('triggers', 4),
  rehearsal: portOf('triggers', 5),
};

async function withHub(
  port: number,
  context: BrowserContext,
  parts: Parameters<typeof setUpChurch>[1],
  body: (h: { hub: HubProcess; api: APIRequestContext; booth: Page }) => Promise<void>,
) {
  const hub = HubProcess.fresh(port);
  await hub.start();
  const api = await apiIn(port);
  try {
    await setUpChurch(api, parts);
    await body({ hub, api, booth: await boothLive(context, port) });
  } finally {
    await api.dispose();
    hub.kill();
  }
}
const shown = (booth: Page) => expect(liveRow(booth, 'Sermon')).toBeVisible({ timeout: 20_000 });

test('a desk that only takes "next scene": one for each section, and none on the way back', async ({
  context,
}) => {
  test.setTimeout(150_000);
  await withHub(PORTS.steps, context, STEPPING, async ({ api, booth }) => {
    const plan = await sunday(api, (items) =>
      items.map((it) =>
        it.id === 'h-response' && it.kind === 'header' ? { ...it, part: { typeId: 'part-worship' } } : it,
      ),
    );
    await send(api, { k: 'goLive', playlistId: plan.id });
    await shown(booth);
    const strip = booth.getByRole('region', { name: 'Lights' });

    // Quicker than anybody presses it: every section still counts once.
    for (let i = 0; i <= CUE.praise2; i++) await booth.keyboard.press('ArrowRight');
    await deskGot(booth, ['next', 'next']);
    await expect(strip).toBeHidden();

    // Back to the first section: the desk is a scene ahead, and ordo says so and leaves it.
    await go(api, CUE.welcome2);
    await deskGot(booth, ['next', 'next']);
    await expect(strip).toContainText('Lights are 1 light change ahead');
    await shot(booth, 'lights-ahead');
    // On again as before: right by itself, with nothing sent.
    await go(api, CUE.praise);
    await deskGot(booth, ['next', 'next']);
    await expect(strip).toBeHidden();

    // Over the sermon to the response: one note goes, one is missing, and there is a button for it.
    await go(api, CUE.response);
    await deskGot(booth, ['next', 'next', 'next']);
    await expect(strip).toContainText('1 light change not sent');
    await expect(strip).toContainText('Sermon was jumped over');
    await shot(booth, 'lights-behind');
    await strip.getByRole('button', { name: 'Next scene' }).click();
    await deskGot(booth, ['next', 'next', 'next', 'next']);
    await expect(strip).toBeHidden();

    // Back to the sermon, which runs for the first time only now: its scene is one more, and one back is right.
    await go(api, CUE.talk);
    await deskGot(booth, ['next', 'next', 'next', 'next', 'next']);
    await expect(strip).toContainText('2 light changes ahead');
    await strip.getByRole('button', { name: 'Previous scene' }).click();
    await strip.getByRole('button', { name: 'Previous scene' }).click();
    await deskGot(booth, ['next', 'next', 'next', 'next', 'next', 'prev', 'prev']);
    await expect(strip).toBeHidden();

    // Somebody has set it at the desk.
    await go(api, CUE.bye);
    await expect(strip).toContainText('1 light change not sent');
    await strip.getByRole('button', { name: 'The lights are right' }).click();
    await expect(strip).toBeHidden();
    await deskGot(booth, ['next', 'next', 'next', 'next', 'next', 'prev', 'prev', 'next']);
    expect((await ran(api))['h-talk']).toBe(1);
  });
});

test('a booth that is loaded again or loses its hub sends nothing twice, and nothing late', async ({
  context,
}) => {
  test.setTimeout(180_000);
  await withHub(PORTS.link, context, STEPPING, async ({ hub, api, booth }) => {
    const plan = await sunday(api);
    await send(api, { k: 'goLive', playlistId: plan.id });
    await shown(booth);
    await go(api, CUE.welcome);
    await go(api, CUE.praise);
    await deskGot(booth, ['next', 'next']);

    // Loaded again (its pretend desk begins empty): what ran before is not sent again.
    await booth.reload();
    await shown(booth);
    await deskGot(booth, []);
    await booth.keyboard.press('ArrowRight');
    await deskGot(booth, []);
    await go(api, CUE.talk);
    await deskGot(booth, ['next']);

    // The hub is gone: the booth goes on by itself, lights and all. Once it is back, that was that.
    hub.kill();
    await expect(booth.locator('body')).toContainText(/Starting again|Not connected|hub/i, {
      timeout: 20_000,
    });
    for (let i = CUE.talk; i < CUE.response; i++) await booth.keyboard.press('ArrowRight');
    await deskGot(booth, ['next', 'response']);
    await hub.start();
    await expect.poll(async () => (await live(api)).live, { timeout: 30_000 }).toBe(CUE.response);
    await deskGot(booth, ['next', 'response']);
    expect(await ran(api)).toMatchObject({ 'h-talk': 1, 'h-response': 1 });
    await booth.keyboard.press('ArrowRight');
    await deskGot(booth, ['next', 'response', 'next']);
  });
});

test('a rehearsal: the service after it does everything anew', async ({ context }) => {
  test.setTimeout(120_000);
  await withHub(
    PORTS.rehearsal,
    context,
    (own) => own,
    async ({ api, booth }) => {
      const plan = await sunday(api);
      await send(api, { k: 'goLive', playlistId: plan.id });
      await shown(booth);
      await send(api, { k: 'rehearse', on: true, at: Date.now() });
      await go(api, CUE.praise);
      await go(api, CUE.talk);
      await deskGot(booth, ['worship', 'talk']);
      await send(api, { k: 'rehearse', on: false, at: Date.now() });
      await deskGot(booth, ['worship', 'talk']);
      await go(api, CUE.praise);
      await deskGot(booth, ['worship', 'talk', 'worship']);
      expect(await ran(api)).toMatchObject({ 'h-worship': 1 });
    },
  );
});

test('a custom trigger: made in the playlist, a stop of its own, or done as the next item starts', async ({
  context,
}) => {
  test.setTimeout(150_000);
  await withHub(
    PORTS.row,
    context,
    (own) => own,
    async ({ api, booth }) => {
      const plan = await sunday(api, (items) => items.filter((it) => it.id === 'news' || it.id === 'talk'));
      const items = async () => (await json<Playlist>(api.get(`playlists/${plan.id}`))).items;
      await booth.evaluate((id) => {
        location.hash = `#/playlists/${id}`;
      }, plan.id);
      await booth.locator('[data-playlist-item="news"]').click();
      await booth.getByRole('button', { name: 'Add to playlist' }).first().click();
      await booth.getByRole('button', { name: 'More', exact: true }).click();
      await booth.getByRole('menuitem', { name: 'Custom trigger' }).click();
      await expect.poll(async () => (await items()).map((it) => it.kind)).toContain('trigger');
      const settings = booth.locator('[data-trigger-settings]');
      const made = (await items()).find((it) => it.kind === 'trigger')!;
      const row = booth.locator(`[data-playlist-item="${made.id}"]`);
      await expect(row).toContainText('Does nothing yet');
      if (!(await settings.isVisible())) {
        await row.click();
        await booth.getByRole('button', { name: 'Item options' }).click();
      }
      await settings.getByPlaceholder('Custom trigger').fill('Candles');
      await settings.getByPlaceholder('Custom trigger').press('Enter');
      await choose(settings, booth, 'Add an action', 'Lights');
      await choose(settings, booth, 'Lights', 'House lights');
      await choose(settings, booth, 'Add an action', 'Stage layout');
      await choose(settings, booth, 'Stage layout', 'Lyrics and chords');
      await choose(settings, booth, 'Add an action', 'Clear the words');
      await expect(row).toContainText('Candles');
      await expect(row.locator('[data-item-does]')).toHaveText(
        'Lights: House lights · Stage: Lyrics and chords · Clears the words',
      );
      await shot(booth, 'custom-trigger');
      const want: Partial<TriggerItem> = {
        title: 'Candles',
        actions: [
          { do: 'lights', presetId: 'house' },
          { do: 'stageLook', lookId: 'stage-worship' },
          { do: 'clear', what: 'words' },
        ],
      };
      await expect.poll(async () => (await items()).find((it) => it.id === made.id)).toMatchObject(want);

      // Between the two, as it runs in a service: a stop of its own that takes the words off.
      const [news, talk] = ['news', 'talk'].map((id) => plan.items.find((it) => it.id === id)!);
      const now = await json<Playlist>(api.get(`playlists/${plan.id}`));
      const trigger = now.items.find((it) => it.id === made.id)!;
      await json(api.put(`playlists/${plan.id}`, { data: { ...now, items: [news, trigger, talk] } }));
      const stage = await openStage(context, api, PORTS.row);
      await booth.bringToFront();
      await booth.evaluate(() => {
        location.hash = '#/live';
      });
      await send(api, { k: 'goLive', playlistId: plan.id });
      await expect(liveRow(booth, 'The good shepherd')).toBeVisible({ timeout: 20_000 });
      await booth.keyboard.press('ArrowRight');
      await expect(stage.locator('.current')).toContainText('Camp in July');
      await deskGot(booth, []);
      await booth.keyboard.press('ArrowRight');
      await deskGot(booth, ['house']);
      await expect.poll(() => stageColor(stage)).toBe(STAGE_COLORS.worship);
      await expect(stage.locator('.current')).not.toContainText('Camp in July');
      await booth.keyboard.press('ArrowRight');
      await expect(stage.locator('.current')).toContainText('The good shepherd');
      await deskGot(booth, ['house']);
      await send(api, { k: 'endService' });

      // Without a stop: the next item does it as it starts. An item cannot take words off, so that goes first.
      await booth.evaluate((id) => {
        location.hash = `#/playlists/${id}`;
      }, plan.id);
      await row.click();
      if (!(await settings.isVisible())) await booth.getByRole('button', { name: 'Item options' }).click();
      const onto = settings.getByRole('button', { name: 'Do it as the next item starts' });
      await expect(onto).toHaveCount(0);
      await settings.getByRole('button', { name: 'Remove: Clear the words' }).click();
      await onto.click();
      await expect
        .poll(async () =>
          (await items()).map((it) => [it.id, (it as { trigger?: unknown[] }).trigger?.length]),
        )
        .toEqual([
          ['news', undefined],
          ['talk', 2],
        ]);
      await send(api, { k: 'goLive', playlistId: plan.id });
      await go(api, 0);
      await deskGot(booth, ['house']);
      await go(api, 1);
      await deskGot(booth, ['house', 'house']);
      await go(api, 2);
      await deskGot(booth, ['house', 'house']);
    },
  );
});

test('MIDI that is off: said before the service, and nothing is sent when it comes on', async ({
  context,
}) => {
  test.setTimeout(120_000);
  await withHub(
    PORTS.off,
    context,
    (own) => own,
    async ({ api, booth }) => {
      const midi = async (midiEnabled: boolean) =>
        json(
          api.put('settings/surfaces', {
            data: { ...(await json<object>(api.get('settings/surfaces'))), midiEnabled },
          }),
        );
      const plan = await sunday(api);
      await midi(false);
      await booth.evaluate((id) => {
        location.hash = `#/playlists/${id}`;
      }, plan.id);
      await expect(booth.locator('[data-playlist-item="h-talk"]')).toBeVisible({ timeout: 15_000 });
      await booth.evaluate(() => {
        location.hash = '#/live';
      });
      await expect(booth.locator('[data-readiness]')).toContainText('MIDI is off on this computer');
      await shot(booth, 'midi-off');
      await send(api, { k: 'goLive', playlistId: plan.id });
      await shown(booth);
      await go(api, CUE.praise);
      await expect.poll(async () => (await ran(api))['h-worship']).toBe(1);
      await midi(true);
      await deskGot(booth, []);
      await go(api, CUE.talk);
      await deskGot(booth, ['talk']);
    },
  );
});

test('a playlist from before sections opens, is saved and goes live, without its old lights', async ({
  context,
}) => {
  test.setTimeout(120_000);
  await withHub(PORTS.old, context, undefined, async ({ hub, api, booth }) => {
    const plan = await sunday(api, (items) => items.filter((it) => it.kind !== 'header').slice(0, 3));
    const [welcome, praise] = plan.items as (PlaylistItem & { presentationId: string })[];
    // As 0.47 stored them, written past the API as an old database has them.
    hub.kill();
    await expect
      .poll(() =>
        fetch(`http://localhost:${PORTS.old}/api/v1/health`).then(
          () => 'up',
          () => 'down',
        ),
      )
      .toBe('down');
    const old = { midi: { kind: 'preset', presetId: 'house' } };
    const db = new DatabaseSync(join(hub.dataDir, 'ordo.db'));
    const rewrite = (table: string, id: string, change: (x: Record<string, unknown>) => void) => {
      const row = db.prepare(`SELECT json FROM ${table} WHERE id = ?`).get(id) as { json: string };
      const doc = JSON.parse(row.json);
      change(doc);
      db.prepare(`UPDATE ${table} SET json = ? WHERE id = ?`).run(JSON.stringify(doc), id);
    };
    rewrite('playlists', plan.id, (p) => {
      p.items = [
        { ...welcome, ...old, music: { fade: true } },
        { id: 'act', kind: 'action', action: 'midiPreset', arg: 'house' },
        { ...praise, stageTimer: { lengthMs: 60_000, startSlideId: 'Praise-1' } },
        plan.items[2],
      ];
    });
    rewrite('presentations', welcome!.presentationId, (p) => {
      const [section] = p.sections as { slides: object[] }[];
      Object.assign(section!, old);
      Object.assign(section!.slides[0]!, old, { onShow: { music: { fade: true } } });
    });
    db.close();
    await hub.start();
    await booth.reload();
    await booth.evaluate((id) => {
      location.hash = `#/playlists/${id}`;
    }, plan.id);
    await expect(booth.locator('[data-playlist-item="praise"]')).toBeVisible({ timeout: 30_000 });
    await expect(booth.locator('[data-playlist-item="act"]')).toHaveCount(0);
    const now = await json<Playlist>(api.get(`playlists/${plan.id}`));
    expect(now.items.map((it) => it.id)).toEqual(['welcome', 'praise', 'grace']);
    await json(api.put(`playlists/${plan.id}`, { data: { ...now, name: 'Sunday again' } }));
    await booth.evaluate(() => {
      location.hash = '#/live';
    });
    await send(api, { k: 'goLive', playlistId: plan.id });
    await go(api, 0);
    await go(api, 2);
    await expect.poll(async () => (await live(api)).live).toBe(2);
    await deskGot(booth, []);
  });
});
