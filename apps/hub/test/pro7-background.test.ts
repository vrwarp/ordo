import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Cue,
  expandCues,
  type LiveState,
  type Playlist,
  type PlaylistItem,
  type ResolvedPlaylist,
} from '@ordo/domain';
import type { Job } from '@ordo/protocol';
import { initialState, reduceAll } from '@ordo/live-state';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  type Pro7Doc,
  type Pro7List,
  pro7Settings,
  proPlaylist,
} from '../../../packages/importers/src/pro7-file.test-util.ts';
import { type Client, login, OPERATE_PIN, startHub, type TestHub, tempDir } from './helpers.ts';
import { makePng } from './prerender-helpers.ts';

/**
 * ProPresenter plays media on a layer of its own: a slide without a background leaves the running one on. What an
 * imported playlist shows behind each of its slides, from the file to the live state (design/20).
 */

const SONG: Pro7Doc = {
  id: 'SONG',
  title: 'First song',
  sections: { 'Verse 1': ['Amazing grace'], Chorus: ['My chains are gone'] },
  pages: { 1: { background: 'sea.png' } },
};
/** One empty slide: on a Mac it only tells the lights something. */
const LIGHTS: Pro7Doc = { id: 'LIGHTS', title: 'Light Trigger', sections: { Slides: [''] } };
/** White, without the alpha that proto3 leaves out. */
const OFFERING: Pro7Doc = {
  id: 'OFFERING',
  title: 'Offering',
  sections: { Slides: ['Give online', 'Or in the box'] },
  pages: { 1: { color: { red: 1, green: 1, blue: 1 } }, 2: { color: { red: 1, green: 1, blue: 1 } } },
};
const PRAYER: Pro7Doc = {
  id: 'PRAYER',
  title: 'Prayer',
  sections: { Slides: ['Let us pray', 'Amen'] },
  pages: { 1: { clears: true } },
};
const LAST: Pro7Doc = {
  id: 'LAST',
  title: 'Last song',
  sections: { 'Verse 1': ['Praise God'] },
  pages: { 1: { background: 'hills.png' } },
};
const FILES = {
  'sea.png': new Uint8Array(makePng(16, 9, { seed: 1 })),
  'hills.png': new Uint8Array(makePng(16, 9, { seed: 2 })),
};

let hub: TestHub;
let c: Client;
beforeEach(async () => {
  hub = await startHub({ dataDir: tempDir() });
  c = await login(hub.url, OPERATE_PIN);
});
afterEach(() => hub.cleanup());

let n = 0;
async function bringFile(name: string, bytes: Uint8Array): Promise<void> {
  const dir = join(hub.dir, 'import');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${++n}${name}`);
  writeFileSync(path, bytes);
  const job = await c.json<Job>('/import/pro7', { method: 'POST', json: { path } });
  await hub.jobs.idle();
  const done = await c.json<Job>(`/jobs/${job.id}`);
  expect(done.state, done.error).toBe('done');
}
const bring = async (...items: Pro7List['items']) =>
  bringFile('.proPlaylist', await proPlaylist([{ id: 'PL', name: 'Sunday', items }], FILES));
const sunday = (): Playlist => hub.lib.playlists.list().find((p) => p.name === 'Sunday')!;
type Deck = Extract<PlaylistItem, { kind: 'presentation' }>;
const keeps = () => sunday().items.map((it) => (it as Deck).keepBackground);

/** The name of the background on the screens after a GO to each slide, in order (or to those given). */
function backgrounds(only?: number[]): (string | undefined)[] {
  const media = Object.fromEntries(hub.lib.media.list().map((m) => [m.id, m]));
  const resolved = {
    playlist: sunday(),
    presentations: Object.fromEntries(hub.lib.presentations.list().map((p) => [p.id, p])),
    media,
  } as unknown as ResolvedPlaylist;
  const cues: Cue[] = expandCues(resolved);
  let s: LiveState = reduceAll(initialState(), [{ k: 'goLive', resolved, at: 0 }]);
  return (only ?? cues.map((x) => x.index)).map((cueIndex, i) => {
    s = reduceAll(s, [{ k: 'go', cueIndex, at: (i + 1) * 1000 }]);
    const id = s.layers.background.content?.mediaId;
    return id && media[id]!.name;
  });
}

it('a slide without a background keeps the running one, until a slide clears it or starts another', async () => {
  await bring(SONG, LIGHTS, OFFERING, PRAYER, LAST);
  // The page of the offering is see-through: its words alone are drawn.
  const give = hub.lib.presentations.list().find((p) => p.title === 'Offering')!;
  expect(give.sections[0]!.slides.map((s) => s.objects.map((o) => o.type))).toEqual([['text'], ['text']]);
  // Only where it can matter: the songs have a background on every slide.
  expect(keeps()).toEqual([undefined, true, true, true, undefined]);
  expect(backgrounds()).toEqual([
    'sea',
    'sea',
    'sea', // Light Trigger
    'sea',
    'sea', // Offering
    undefined,
    undefined, // Prayer
    'hills',
  ]);
  // Started in the middle there is nothing to keep, and a jump past the clear leaves the background on.
  expect(backgrounds([2, 3])).toEqual([undefined, undefined]);
  expect(backgrounds([1, 6])).toEqual(['sea', 'sea']);
});

it('a macro that clears the background still does', async () => {
  await bringFile('.zip', await pro7Settings({ macros: { Quiet: { clearsBackground: true } }, music: {} }));
  await bring(SONG, { ...LIGHTS, macro: 'Quiet' }, OFFERING);
  expect(backgrounds()).toEqual(['sea', 'sea', undefined, undefined, undefined]);
});

it('imported again: what was set in ordo stays, and the rest is as in ProPresenter', async () => {
  await bring(SONG, LIGHTS, OFFERING);
  const p = sunday();
  const items = p.items.map((it, i) => {
    const { keepBackground: _k, ...rest } = it as Deck;
    // Off for the lights, and on for the song, which did not have it.
    return i === 1 ? rest : i === 0 ? { ...rest, keepBackground: true } : it;
  });
  await c.json(`/playlists/${p.id}`, { method: 'PUT', json: { ...p, items } });
  expect(keeps()).toEqual([true, undefined, true]);
  await bring(SONG, LIGHTS, OFFERING, PRAYER);
  expect(keeps()).toEqual([true, undefined, true, true]);
});
