/**
 * Generated backgrounds in the hub (design/32, ADR 0023): the item is an ordinary picture that keeps its recipe, the
 * recipe comes with the upload, and `settings.motion` is a switch that is off by default and reaches the outputs.
 */
import { readFileSync } from 'node:fs';
import type { GeneratedSpec, Media } from '@ordo/domain';
import type { OutputConfigRes } from '@ordo/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { ffmpeg } from './fixtures.ts';
import { type Client, EDIT_PIN, login, OPERATE_PIN, startHub, type TestHub, tempDir } from './helpers.ts';
import { type TwoProcesses, twoProcesses } from './phones-helpers.ts';

const spec: GeneratedSpec = {
  v: 1,
  preset: 'The Hill',
  field: 'fall',
  light: 'hill',
  symbol: 'cross',
  colors: ['#0b1020', '#23345c', '#ffe9c4'],
  energy: 0.2,
  sun: 0.4,
  x: 0.25,
  seed: 7,
};
const fx = tempDir('ordo-generated-');
const still = (name = 'still.png') =>
  readFileSync(ffmpeg(fx, name, ['-f', 'lavfi', '-i', 'color=c=navy:s=1920x1080', '-frames:v', '1']));

async function upload(c: Client, generated: string | undefined, files = 1, name = 'hill.png', title = '') {
  const fd = new FormData();
  for (let i = 0; i < files; i++) fd.append('file', new Blob([new Uint8Array(still())]), `${i}-${name}`);
  fd.append('isBackground', 'true');
  if (title) fd.append('name', title);
  if (generated !== undefined) fd.append('generated', generated);
  return c.fetch('/media', { method: 'POST', body: fd });
}

describe('a generated background’s item', () => {
  let hub: TestHub | undefined;
  afterEach(async () => {
    await hub?.cleanup();
    hub = undefined;
  });

  it('has the name its maker wrote, whatever is in it', async () => {
    hub = await startHub();
    const ed = await login(hub.url, EDIT_PIN);
    const named = async (title: string, files = 1) => {
      const made = (await (await upload(ed, undefined, files, 'mix.png', title)).json()) as Media | Media[];
      return [made].flat().map((m) => m.name);
    };
    expect(await named('Verse 1/2 – John 3.16')).toEqual(['Verse 1/2 – John 3.16']);
    expect(await named('  ')).toEqual(['0-mix']);
    // One name is not for two files.
    expect(await named('Both', 2)).toEqual(['0-mix', '1-mix']);
  });

  it('is a ready picture with the recipe it was sent with, through processing and edits', async () => {
    hub = await startHub();
    const ed = await login(hub.url, EDIT_PIN);
    const res = await upload(ed, JSON.stringify(spec));
    expect(res.status, await res.clone().text()).toBe(201);
    const made = (await res.json()) as Media;
    expect(made.generated).toEqual(spec);
    await hub.jobs.idle();
    const m = hub.lib.media.must(made.id);
    expect(m).toMatchObject({ kind: 'image', state: 'ready', isBackground: true, width: 1920, height: 1080 });
    expect(m.generated).toEqual(spec);
    const renamed = await ed.json<Media>(`/media/${m.id}`, { method: 'PUT', json: { name: 'Our hill' } });
    expect(renamed).toMatchObject({ name: 'Our hill', generated: spec });
    // The recipe is the still's: an edit of the item cannot change it apart from the picture.
    const other = { ...spec, seed: 8 };
    expect((await ed.fetch(`/media/${m.id}`, { method: 'PUT', json: { generated: other } })).status).toBe(
      400,
    );
    expect(hub.lib.media.must(m.id).generated).toEqual(spec);
  });

  it('refuses a recipe that does not read, and one for several files, and stores nothing', async () => {
    hub = await startHub();
    const ed = await login(hub.url, EDIT_PIN);
    const before = hub.lib.media.list().length;
    for (const bad of [
      'not json',
      '{}',
      JSON.stringify({ ...spec, field: 'DROP TABLE' }),
      JSON.stringify({ ...spec, energy: 7 }),
      JSON.stringify({ ...spec, colors: ['red', 'green', 'blue'] }),
    ])
      expect((await upload(ed, bad)).status, bad).toBe(400);
    expect((await upload(ed, JSON.stringify(spec), 2)).status).toBe(400);
    expect(hub.lib.media.list()).toHaveLength(before);
  });

  it('an ordinary picture has none', async () => {
    hub = await startHub();
    const ed = await login(hub.url, EDIT_PIN);
    const m = (await (await upload(ed, undefined)).json()) as Media;
    expect(m).not.toHaveProperty('generated');
  });
});

describe('settings.motion', () => {
  let hub: TestHub | undefined;
  let two: TwoProcesses | undefined;
  afterEach(async () => {
    await hub?.cleanup();
    await two?.close();
    hub = undefined;
    two = undefined;
  });

  it('is off by default, moving once on; edit reads it, operate writes it', async () => {
    hub = await startHub();
    const op = await login(hub.url, OPERATE_PIN);
    const ed = await login(hub.url, EDIT_PIN);
    expect(await ed.json('/settings/motion')).toEqual({ enabled: false, moving: true });
    const on = { enabled: true, moving: true };
    expect((await ed.fetch('/settings/motion', { method: 'PUT', json: on })).status).toBe(403);
    expect(await op.json('/settings/motion', { method: 'PUT', json: on })).toEqual(on);
    const odd = { ...on, speed: 9 };
    expect((await op.fetch('/settings/motion', { method: 'PUT', json: odd })).status).toBe(400);
    const snap = await ed.json<{ settings: { motion?: unknown } }>('/library/snapshot');
    expect(snap.settings.motion).toEqual(on);
  });

  /** What an output window is told, with its own token. */
  const told = async (base: string, token: string) => {
    const r = await fetch(`${base}/api/v1/output/config`, { headers: { 'x-ordo-token': token } });
    return ((await r.json()) as OutputConfigRes).motion;
  };

  it('reaches the outputs, in one process', async () => {
    hub = await startHub();
    const { token } = hub.lib.getSetting('outputs')[0]!;
    expect(await told(hub.url, token!)).toEqual({ enabled: false, moving: true });
    const op = await login(hub.url, OPERATE_PIN);
    await op.json('/settings/motion', { method: 'PUT', json: { enabled: true, moving: true } });
    expect(await told(hub.url, token!)).toEqual({ enabled: true, moving: true });
  });

  it('reaches the outputs through the live process, in two', async () => {
    two = await twoProcesses();
    const { token } = two.lib.lib.getSetting('outputs')[0]!;
    const op = await login(two.base, OPERATE_PIN);
    expect(await told(two.base, token!)).toEqual({ enabled: false, moving: true });
    await op.json('/settings/motion', { method: 'PUT', json: { enabled: true, moving: false } });
    expect(await told(two.base, token!)).toEqual({ enabled: true, moving: false });
  });
});
