import { type APIRequestContext, type BrowserContext, expect, type Page } from '@playwright/test';
import type { LiveState, Look, Playlist, ServicePart } from '../packages/domain/src/index.ts';
import { json, type OutputRec } from './helpers.ts';
import { openBooth } from './roomshelpers.ts';

/*
 * A church with lights, for the specs of sections and triggers (design/47). The lights are a pretend desk in the booth's
 * browser that keeps every note it gets: what matters is what was sent, how often and in which order.
 */

type Desk = { __desk?: string[] };
/** The notes of its scenes, by name; `next` and `prev` move it one scene on and back. */
export const SCENES = { before: 10, worship: 11, talk: 12, response: 13, house: 14, next: 72, prev: 73 };
const NAMES = new Map(Object.entries(SCENES).map(([name, note]) => [note, name]));

/** A MIDI output in every page of this browser. */
export async function plugInDesk(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
    const w = window as unknown as Desk;
    w.__desk = [];
    const out = {
      id: 'desk',
      name: 'Lighting desk',
      state: 'connected',
      send: (b: Uint8Array) => {
        if (b[2]) w.__desk!.push(String(b[1]));
      },
    };
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: async () => ({
        inputs: new Map(),
        outputs: new Map([['desk', out]]),
        onstatechange: null,
        sysexEnabled: false,
      }),
    });
  });
}
/** The scenes the desk was sent since the page was loaded, in order. */
export const desk = async (booth: Page): Promise<string[]> =>
  (await booth.evaluate(() => (window as unknown as Desk).__desk ?? [])).map(
    (n) => NAMES.get(Number(n)) ?? n,
  );
/** Those and no others: also after a moment in which a second one would have come. */
export async function deskGot(booth: Page, want: string[]): Promise<void> {
  await expect.poll(() => desk(booth), { timeout: 15_000 }).toEqual(want);
  await booth.waitForTimeout(400);
  expect(await desk(booth)).toEqual(want);
}

const COLORS = { worship: { r: 20, g: 60, b: 160, a: 1 }, talk: { r: 20, g: 110, b: 50, a: 1 } };
/** The colour behind the words of a stage screen, by the name of its layout. */
export const STAGE_COLORS = { worship: 'rgb(20, 60, 160)', talk: 'rgb(20, 110, 50)' };

/** The church's settings: MIDI on, a preset for each scene, two stage layouts, a service on the clock of UTC. */
export async function setUpChurch(
  api: APIRequestContext,
  parts?: (own: ServicePart[]) => ServicePart[],
): Promise<void> {
  const get = <T>(k: string) => json<T>(api.get(`settings/${k}`));
  const put = (k: string, data: unknown) => json(api.put(`settings/${k}`, { data }));
  const names: Record<string, string> = {
    before: 'Before',
    worship: 'Worship',
    talk: 'Talk',
    response: 'Response',
    house: 'House lights',
    next: 'Next scene',
    prev: 'Previous scene',
  };
  await put('surfaces', {
    ...(await get<object>('surfaces')),
    midiEnabled: true,
    midiPresets: Object.entries(SCENES).map(([id, number]) => ({
      id,
      name: names[id],
      cues: [{ id: `c-${id}`, channel: 1, type: 'noteOn', number, value: 127 }],
      ...(id === 'next' || id === 'prev' ? { step: id } : {}),
    })),
  });
  const looks = await get<Look[]>('looks');
  const stage = looks.find((l) => l.kind === 'stage')!;
  await put('looks', [
    ...looks,
    ...(['worship', 'talk'] as const).map((id) => ({
      ...stage,
      id: `stage-${id}`,
      name: id === 'talk' ? 'Notes for the speaker' : 'Lyrics and chords',
      clearColor: COLORS[id],
    })),
  ]);
  await put('general', { ...(await get<object>('general')), timeZone: 'UTC' });
  if (parts) await put('serviceParts', parts(PARTS.map((p) => ({ ...p }))));
}

/** The sections as this church has them. */
export const PARTS: readonly ServicePart[] = [
  { id: 'part-before', name: 'Pre-service', kind: 'before', presetId: 'before' },
  {
    id: 'part-worship',
    name: 'Worship',
    kind: 'worship',
    presetId: 'worship',
    stageLookId: 'stage-worship',
    minutes: 20,
  },
  { id: 'part-announcements', name: 'Announcements', kind: 'announcements' },
  {
    id: 'part-sermon',
    name: 'Sermon',
    kind: 'sermon',
    presetId: 'talk',
    stageLookId: 'stage-talk',
    minutes: 35,
  },
  { id: 'part-after', name: 'Post-service', kind: 'after', presetId: 'house' },
];
/** Every section moves the lights one scene on, as with a desk that takes only that. */
export const STEPPING = (own: ServicePart[]): ServicePart[] =>
  own.map((p) => (p.kind === 'announcements' ? p : { ...p, presetId: 'next' }));

const deck = async (api: APIRequestContext, title: string, slides: readonly string[]) =>
  (
    await json<{ id: string }>(
      api.post('presentations', {
        data: {
          title,
          kind: 'slides',
          sections: [
            {
              id: `s-${title}`,
              label: title,
              short: title.slice(0, 2),
              slides: slides.map((words, i) => ({
                id: `${title.replace(/\W/g, '')}-${i}`,
                notes: `Notes of ${words}`,
                objects: [
                  {
                    id: 'words',
                    type: 'text',
                    text: words,
                    box: { x: 160, y: 340, w: 1600, h: 400, rotation: 0 },
                    style: {
                      fontFamily: 'Inter',
                      fontSizePx: 96,
                      fontWeight: 600,
                      italic: false,
                      color: { r: 255, g: 255, b: 255, a: 1 },
                      align: 'center',
                      vAlign: 'middle',
                      lineHeight: 1.2,
                      letterSpacingPx: 0,
                    },
                  },
                ],
              })),
            },
          ],
        },
      }),
    )
  ).id;

/** The cues of `sunday`, by what they show. */
export const CUE = {
  welcome: 0,
  welcome2: 1,
  praise: 2,
  praise2: 3,
  grace: 4,
  grace2: 5,
  news: 6,
  talk: 7,
  talk2: 8,
  talk3: 9,
  response: 10,
  bye: 11,
};
/** A Sunday with five kinds of sections, one of them twice. */
export async function sunday(
  api: APIRequestContext,
  change: (items: Playlist['items']) => unknown[] = (x) => x,
): Promise<Playlist> {
  const of = async (id: string, title: string, slides: string[]) => ({
    id,
    kind: 'presentation' as const,
    presentationId: await deck(api, title, slides),
  });
  const part = (id: string, title: string, typeId: string, more = {}) => ({
    id,
    kind: 'header' as const,
    title,
    part: { typeId, ...more },
  });
  const items = [
    part('h-before', 'Pre-service', 'part-before'),
    await of('welcome', 'Welcome', ['Welcome', 'Find a seat']),
    part('h-worship', 'Worship', 'part-worship'),
    await of('praise', 'Praise', ['Praise him', 'All creatures']),
    await of('grace', 'Grace', ['Amazing grace', 'How sweet']),
    part('h-news', 'Announcements', 'part-announcements'),
    await of('news', 'News', ['Camp in July']),
    part('h-talk', 'Sermon', 'part-sermon'),
    await of('talk', 'The good shepherd', ['The good shepherd', 'He knows us', 'He leads us']),
    part('h-response', 'Response', 'part-worship', { presetId: 'response', minutes: 10 }),
    await of('response', 'Response song', ['Take my life']),
    part('h-after', 'Post-service', 'part-after'),
    await of('bye', 'Goodbye', ['See you next week']),
  ] as Playlist['items'];
  return json<Playlist>(
    api.post('playlists', { data: { name: 'Sunday', serviceTime: '23:59', items: change(items) } }),
  );
}

export const live = async (api: APIRequestContext) =>
  (await json<{ state: LiveState }>(api.get('live'))).state;
let n = 0;
export const send = (api: APIRequestContext, event: { k: string } & Record<string, unknown>) => {
  const at = event.k === 'endService' ? { at: Date.now() } : {};
  return json(
    api.post('live/events', { data: { id: `trg-${Date.now()}-${n++}`, event: { ...at, ...event } } }),
  );
};
export const go = (api: APIRequestContext, cueIndex: number) =>
  send(api, { k: 'go', cueIndex, at: Date.now() });
/** What ran, and how often. */
export const ran = async (api: APIRequestContext): Promise<Record<string, number>> =>
  Object.fromEntries(Object.entries((await live(api)).ran?.by ?? {}).map(([id, r]) => [id, r.times]));

/** The booth at the live page, with the desk on. */
export async function boothLive(ctx: BrowserContext, port: number): Promise<Page> {
  await plugInDesk(ctx);
  const page = await ctx.newPage();
  await openBooth(page, port);
  await page.evaluate(() => {
    location.hash = '#/live';
  });
  return page;
}

export const outputsOf = (api: APIRequestContext) => json<OutputRec[]>(api.get('settings/outputs'));
/** A stage screen's page. */
export async function openStage(ctx: BrowserContext, api: APIRequestContext, port: number): Promise<Page> {
  const st = (await outputsOf(api)).find((o) => o.kind === 'stage')!;
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(
    `http://stage.localhost:${port}/?output=${encodeURIComponent(st.id)}&token=${encodeURIComponent(st.token ?? '')}&test=1`,
  );
  await expect(page.locator('.viewport')).toBeVisible({ timeout: 20_000 });
  return page;
}
export const stageColor = (stage: Page) =>
  stage.locator('.viewport').evaluate((el) => getComputedStyle(el).backgroundColor);

/** SHOTS=<folder> keeps pictures. */
export async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}
/** Picks from one of ordo's menus of choices. */
export async function choose(
  where: { getByLabel: Page['getByLabel'] },
  page: Page,
  label: string,
  to: string,
) {
  await where.getByLabel(label, { exact: true }).first().click();
  await page.getByRole('option', { name: to, exact: true }).click();
}

/** A row of the running playlist, by its name. */
export const liveRow = (booth: Page, name: string) => booth.locator('.pl-item', { hasText: name }).first();
