import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  editorHub,
  editorState,
  openEditor,
  openPanel,
  openSlide,
  type PresentationRec,
  save,
  slidesOf,
} from './editorhelpers.ts';
import { uploadMedia } from './helpers.ts';
import { hubApi } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { ffmpeg } from './pptxdecks.ts';
import {
  apiJson,
  at,
  cacheReady,
  capture,
  liveEvent,
  type OutputRec,
  roleWindow,
  settledOn,
} from './pptxlive.ts';

/**
 * Backgrounds run on, and a slide can show the next one's (ADR 0042), from the editor to the screen:
 * - the Slide panel's Background is a switch of three (same as before, same as next, its own), and "Same as next" is
 *   saved with the deck;
 * - in a service that slide shows the background of the first slide of the next item, before that item comes, and the
 *   background is not started again when it does;
 * - a deck without a background after it shows the same one still: entering an item clears nothing.
 */
const PORT = portOf('next-background');
const OUT = 'test-results/next-background';

type RGB = [number, number, number];
const RED: RGB = [221, 34, 34];
const BLACK: RGB = [0, 0, 0];
const near = (c: RGB, want: RGB, tol = 40) => c.every((v, i) => Math.abs(v - want[i]!) <= tol);

type Live = {
  state: {
    live?: number;
    cues: { backgroundMediaId?: string; backgroundFromNext?: true }[];
    layers: { background: { content: { mediaId: string } | null; at: number } };
  };
};

test('a lead-in set to Same as next slide brings the next background up early, and it runs on after', async ({
  context,
  page,
}) => {
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });
  const hub = await editorHub(PORT);
  try {
    const a = await hubApi(PORT);
    const picture = join(OUT, 'sea-red.png');
    ffmpeg(['-f', 'lavfi', '-i', 'color=c=0xdd2222:s=1920x1080', '-frames:v', '1', picture]);
    const sea = await uploadMedia(a, picture, 'image/png', true);
    const style = { fontFamily: 'Inter', fontSizePx: 96, color: { r: 255, g: 255, b: 255, a: 1 } };
    const words = (id: string, text: string) => ({
      id,
      objects: [
        {
          id: `${id}-t`,
          type: 'text',
          box: { x: 160, y: 400, w: 1600, h: 200, rotation: 0 },
          text,
          style,
          opacity: 1,
        },
      ],
    });
    const deck = (title: string, slides: object[], over: object = {}) =>
      apiJson<PresentationRec>(a, 'presentations', {
        post: {
          title,
          kind: 'slides',
          sections: [{ id: 'main', label: 'Main', short: 'M', slides }],
          ...over,
        },
      });
    const lead = await deck('Welcome', [words('w1', 'Welcome'), words('w2', 'Please stand')]);
    const song = await deck('Song', [words('s1', 'Amazing grace')], { backgroundMediaId: sea.id });
    const notices = await deck('Notices', [words('n1', 'Coffee after the service')]);

    // The editor: the lead-in's last slide, its Slide panel, the switch of where its background comes from.
    await openEditor(page, PORT, lead.id);
    await openSlide(page, 2);
    await openPanel(page, 'Slide');
    const section = page.locator('[data-slide-background]');
    const choice = (name: string) => section.getByRole('radio', { name, exact: true });
    // Said now, where it was silent: a slide with no background shows the one before it.
    await expect(choice('Same as before')).toHaveAttribute('aria-checked', 'true');
    await expect(section).toContainText('It shows the background that is running when it comes up');
    await choice('Same as next').click();
    await expect(choice('Same as next')).toHaveAttribute('aria-checked', 'true');
    await expect
      .poll(async () => slidesOf((await editorState(page)).draft!)[1]!.backgroundFromNext)
      .toBe(true);
    await expect(section).toContainText(
      'After the last slide of the deck, that is the next item of the playlist.',
    );
    // Back and forth is the switch alone.
    await choice('Same as before').click();
    await expect
      .poll(async () => slidesOf((await editorState(page)).draft!)[1]!.backgroundFromNext)
      .toBeUndefined();
    await choice('Same as next').click();
    // Its own is a picture or a colour to choose: both are offered, and the slide is as it was until one is chosen.
    await expect(section.getByRole('button', { name: 'Background color' })).toHaveCount(0);
    await choice('Its own').click();
    await expect(choice('Its own')).toHaveAttribute('aria-checked', 'true');
    await expect(section.getByRole('button', { name: 'Choose…' })).toBeVisible();
    await expect(section.getByRole('button', { name: 'Background color' })).toBeVisible();
    expect(slidesOf((await editorState(page)).draft!)[1]!.backgroundFromNext).toBe(true);
    await choice('Same as next').click();
    await expect(choice('Same as next')).toHaveAttribute('aria-checked', 'true');
    await expect(section.getByRole('button', { name: 'Background color' })).toHaveCount(0);
    await save(page);
    const stored = await apiJson<PresentationRec>(a, `presentations/${lead.id}`);
    expect(slidesOf(stored).map((s) => s.backgroundFromNext)).toEqual([undefined, true]);

    // The service: the lead-in, the song with its background, and a deck without one.
    const pl = await apiJson<{ id: string }>(a, 'playlists', {
      post: {
        name: 'Sunday',
        items: [
          { id: 'i-lead', kind: 'presentation', presentationId: lead.id },
          { id: 'i-song', kind: 'presentation', presentationId: song.id },
          { id: 'i-notices', kind: 'presentation', presentationId: notices.id },
        ],
      },
    });
    await liveEvent(a, { k: 'goLive', playlistId: pl.id });
    const live = async () => (await apiJson<Live>(a, 'live')).state;
    expect((await live()).cues.map((c) => c.backgroundMediaId)).toEqual([
      undefined,
      sea.id,
      sea.id,
      undefined,
    ]);
    const outs = await apiJson<OutputRec[]>(a, 'settings/outputs');
    const audience = outs.find((o) => o.hostIndex === 1 && o.kind !== 'stage')!;
    const w = await roleWindow(context, PORT, audience, { width: 1920, height: 1080 }, 'renderer=2d');
    await cacheReady(w);
    const corner = async (name: string) => at(await capture(w, join(OUT, `${name}.png`)), [40, 40]);

    // Its first slide has no background and nothing runs yet.
    await liveEvent(a, { k: 'go', cueIndex: 0, at: Date.now() });
    await settledOn(w, 0);
    expect((await live()).layers.background.content).toBeNull();
    expect(near(await corner('first'), BLACK), 'the first slide is on black').toBe(true);

    // Its last slide shows the song's picture before the song comes.
    await liveEvent(a, { k: 'next', at: Date.now() });
    await settledOn(w, 1);
    const up = (await live()).layers.background;
    expect(up.content?.mediaId).toBe(sea.id);
    await expect.poll(async () => near(await corner('lead-in'), RED), { timeout: 20_000 }).toBe(true);

    // The song comes over the same background: it is not started again.
    await liveEvent(a, { k: 'next', at: Date.now() });
    await settledOn(w, 2);
    expect((await live()).layers.background).toEqual(up);

    // A deck without a background after it: the song's runs on.
    await liveEvent(a, { k: 'next', at: Date.now() });
    await settledOn(w, 3);
    expect((await live()).layers.background).toEqual(up);
    expect(near(await corner('runs-on'), RED), 'the background runs on behind the next item').toBe(true);

    // And back into the lead-in from there, by a jump: the same as on the way forward.
    await liveEvent(a, { k: 'go', cueIndex: 1, at: Date.now() });
    await settledOn(w, 1);
    expect((await live()).layers.background).toEqual(up);
    await w.close();
  } finally {
    hub.kill();
  }
});
