/**
 * Drawn countdowns in the hub (design/38, ADR 0033): an ordinary picture with a recipe and a second picture, the same
 * without numerals, which the screens get; and a playlist whose countdowns have no deck.
 */
import { readFileSync } from 'node:fs';
import { type CountdownSpec, type Media, type Playlist, playableFile, stillFile } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { ffmpeg } from './fixtures.ts';
import { type Client, EDIT_PIN, login, OPERATE_PIN, startHub, type TestHub, tempDir } from './helpers.ts';

const spec: CountdownSpec = { v: 1, scene: 'tide', seed: 1, lengthMs: 300_000 };
const fx = tempDir('ordo-countdown-');
const png = (color: string, size = '1920x1080') =>
  new Blob([
    new Uint8Array(
      readFileSync(
        ffmpeg(fx, `${color}-${size}.png`, [
          '-f',
          'lavfi',
          '-i',
          `color=c=${color}:s=${size}`,
          '-frames:v',
          '1',
        ]),
      ),
    ),
  ]);

async function upload(c: Client, countdown: unknown, base?: Blob) {
  const fd = new FormData();
  fd.append('file', png('navy'), 'tide.png');
  if (base) fd.append('raster', base, 'tide-base.png');
  fd.append('countdown', typeof countdown === 'string' ? countdown : JSON.stringify(countdown));
  return c.fetch('/media', { method: 'POST', body: fd });
}

describe('a drawn countdown’s item', () => {
  let hub: TestHub | undefined;
  afterEach(async () => {
    await hub?.cleanup();
    hub = undefined;
  });

  it('keeps its recipe and both pictures: numerals in lists, none under the moving one', async () => {
    hub = await startHub();
    const ed = await login(hub.url, EDIT_PIN);
    const res = await upload(ed, spec, png('teal'));
    expect(res.status, await res.clone().text()).toBe(201);
    const { id } = (await res.json()) as Media;
    await hub.jobs.idle();
    const m = hub.lib.media.must(id);
    expect(m).toMatchObject({ kind: 'image', state: 'ready', width: 1920, height: 1080, countdown: spec });
    expect(m.delivery!.hash).not.toBe(m.original.hash);
    expect(playableFile(m)).toEqual(m.delivery);
    expect(stillFile(m)).toEqual(m.original);
  });

  it('refuses a recipe that does not read and one without its second picture, and stores nothing', async () => {
    hub = await startHub();
    const ed = await login(hub.url, EDIT_PIN);
    const before = hub.lib.media.list().length;
    for (const bad of [
      'not json',
      { ...spec, lengthMs: undefined },
      { ...spec, timeOfDay: '10:00' },
      { ...spec, lengthMs: undefined, timeOfDay: 'ten' },
      { ...spec, lengthMs: 90_000_000 },
      { ...spec, scene: '../x' },
    ])
      expect((await upload(ed, bad, png('teal'))).status, JSON.stringify(bad)).toBe(400);
    expect((await upload(ed, spec)).status).toBe(400);
    expect((await upload(ed, spec, png('teal', '640x360'))).status).toBe(400);
    expect(hub.lib.media.list()).toHaveLength(before);
  });

  it('stands in a playlist without a deck, for a length of its own', async () => {
    hub = await startHub();
    const ed = await login(hub.url, EDIT_PIN);
    const op = await login(hub.url, OPERATE_PIN);
    const made = (await (await upload(ed, spec, png('teal'))).json()) as Media;
    await hub.jobs.idle();
    const pl = await op.json<Playlist>('/playlists', { method: 'POST', json: { name: 'Sunday' } });
    const item = {
      id: 'count',
      kind: 'timer',
      timer: { kind: 'countdownFor', lengthMs: 300_000, label: 'Tide line, 5:00' },
      mediaId: made.id,
    };
    const put = await op.fetch(`/playlists/${pl.id}`, { method: 'PUT', json: { ...pl, items: [item] } });
    expect(put.status, await put.clone().text()).toBe(200);
    expect(((await put.json()) as Playlist).items[0]).toMatchObject(item);
  });
});
