import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { go } from './linkhelpers.ts';
import { portOf } from './ports.ts';
import { EMBEDDED_FONT, embeddedFontDeck } from './pptxdecks.ts';
import { shows } from './roomshelpers.ts';
import { capture } from './pptxlive.ts';
import type { Pixels } from './png.ts';
import { contents, playlist, songs, Venue } from './venue.ts';

/** Fonts, videos and the records of services, with no hub (design/40 steps 10 and 11). */

test.setTimeout(240_000);

async function away(k: number) {
  const v = await new Venue(portOf('venue-files', 2 * k), portOf('venue-files', 2 * k + 1)).open();
  const s = await songs(v.api, { Grace: ['Amazing grace', 'How sweet'] });
  const id = await playlist(v.api, 'Sunday', [s.Grace!]);
  const l = await v.laptop();
  await l.booth();
  await l.getReady();
  await v.internet.cut();
  await l.sees('away');
  return { v, s, id, l };
}
/** Columns with ink (any channel darker than 128) in the middle of a capture, between the bars of a window that is not 16:9. */
function inkColumns(px: Pixels): number {
  let n = 0;
  for (let x = 0; x < px.width; x++)
    for (let y = px.height >> 2; y < (px.height * 3) >> 2; y++) {
      const i = (y * px.width + x) * 4;
      if (Math.min(px.data[i]!, px.data[i + 1]!, px.data[i + 2]!) < 128) {
        n++;
        break;
      }
    }
  return n;
}
type FontRow = { family: string; weight: number; scope?: string; file: { hash: string } };

test('T10.1 the font in a PowerPoint and one from a stick are on the screens, and the hub has both afterwards', async ({
  browserName: _,
}, info) => {
  const { v, l, id } = await away(0);
  try {
    const { page } = l;
    const notes = await l.importDeck(embeddedFontDeck(info.outputPath('deck')));
    expect(notes).toContain(EMBEDDED_FONT.missing);
    expect(notes).not.toContain(EMBEDDED_FONT.family);
    // The other one is on a stick.
    const stick = info.outputPath('Retreat-Bold.ttf');
    copyFileSync('/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf', stick);
    await page.evaluate(() => {
      location.hash = '#/library/fonts';
    });
    await page.locator('input[type=file][accept*=".ttf"]').setInputFiles(contents(stick));
    await expect(page.getByText(/Added .* as DejaVu Serif 700/)).toBeVisible();
    await l.addToPlaylist(id, 'Embedded font');
    // Both are still there after a night without power.
    await l.signInKept();
    await l.powerOff();
    await l.on();
    await l.booth();
    await l.openPlaylist(id);
    await l.goLive('here');
    const out = await l.launch();
    for (let i = 0; i < 3; i++) await go(l.page);
    await shows(out, 2);
    // The deck's ten i's in its own monospaced font are far wider than in any other.
    const own = inkColumns(await capture(out, info.outputPath('own.png')));
    await go(l.page);
    await shows(out, 3);
    expect(own).toBeGreaterThan(2 * inkColumns(await capture(out, info.outputPath('other.png'))));
    await l.page.bringToFront();
    await l.endService();
    await v.internet.restore();
    const fonts = async () => (await (await v.api.get('fonts')).json()) as FontRow[];
    await expect
      .poll(async () => (await fonts()).filter((f) => f.family === EMBEDDED_FONT.family && f.scope).length, {
        timeout: 90_000,
      })
      .toBe(1);
    expect((await fonts()).filter((f) => f.family === 'DejaVu Serif' && f.weight === 700)).toHaveLength(1);
    await expect.poll(() => l.changes(), { timeout: 30_000 }).toBeNull();
  } finally {
    await v.close();
  }
});

test('T10.2 a 4K video is made smaller before the service, waits for nothing during one, and a format nobody plays is refused', async ({
  browserName: _,
}, info) => {
  const { v, l, id } = await away(1);
  const clip = (name: string, args: string[]) => {
    const file = info.outputPath(name);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', ...args, file]);
    return file;
  };
  const large = [
    'testsrc2=s=3840x2160:r=15:d=2',
    '-c:v',
    'libvpx-vp9',
    '-deadline',
    'realtime',
    '-cpu-used',
    '8',
  ];
  type Item = { name: string; width?: number; height?: number; state: string };
  try {
    const { page } = l;
    const add = async (file: string) => {
      await page.bringToFront();
      await page.evaluate(() => {
        location.hash = '#/library/media';
      });
      await page.locator('input[type=file][accept*="video"]').first().setInputFiles(contents(file));
    };
    await add(clip('Before.webm', large));
    await expect(page.getByText('1920×1080').or(page.getByText('1920 × 1080')).first()).toBeVisible({
      timeout: 60_000,
    });
    await add(clip('Old.wmv', ['testsrc2=s=320x240:r=15:d=1', '-c:v', 'wmv2']));
    await expect(page.getByText(/this computer cannot play its format/).first()).toBeVisible();
    await l.openPlaylist(id);
    await l.goLive('here');
    await l.launch();
    await add(clip('During.webm', large));
    await expect(page.getByText('During').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/3840 ?× ?2160/).first()).toBeVisible();
    await page.evaluate(() => {
      location.hash = '#/live';
    });
    await l.endService();
    await v.internet.restore();
    await expect
      .poll(
        async () =>
          ((await (await v.api.get('media')).json()) as Item[])
            .filter((m) => ['Before', 'During'].includes(m.name) && m.state === 'ready')
            .map((m) => m.name)
            .sort(),
        { timeout: 90_000 },
      )
      .toEqual(['Before', 'During']);
  } finally {
    await v.close();
  }
});

test('T11.1 the sessions that ran here are in Past services at church, with their times and what was fixed', async () => {
  const { v, l, id } = await away(2);
  type Past = { id: string; name: string; startedAt: number; endedAt?: number };
  const past = async () => (await (await v.api.get('services')).json()) as Past[];
  try {
    const t0 = Date.now();
    await l.openPlaylist(id);
    await l.goLive('here');
    const out = await l.launch();
    await go(l.page);
    await shows(out, 0);
    await l.fixWords(0, 'Amazing love');
    await l.endService();
    const t1 = Date.now();
    // A second one, and the computer is off in between.
    await l.signInKept();
    await l.powerOff();
    await l.on();
    await l.booth();
    await l.openPlaylist(id);
    await l.goLive('here');
    await l.endService();
    expect(await past()).toEqual([]);
    await v.internet.restore();
    await expect.poll(async () => (await past()).length, { timeout: 60_000 }).toBe(2);
    const first = (await past()).at(-1)!;
    expect(first.name).toBe('Sunday');
    expect(first.startedAt).toBeGreaterThanOrEqual(t0);
    expect(first.endedAt).toBeLessThanOrEqual(t1);
    const copy = await (await v.api.get(`services/${first.id}`)).text();
    expect(copy).toContain('Amazing love');
    expect(copy).not.toContain('Amazing grace"');
  } finally {
    await v.close();
  }
});
