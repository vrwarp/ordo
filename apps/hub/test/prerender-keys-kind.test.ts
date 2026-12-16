/**
 * B4 Convert to song x B2 keys (plan §6 "B4 songs (S)" deepen, correctness; spec-b4-songs §4.3): the hub's keys at
 * save read the kind the save carries, not the kind stored before it. Converting a deck to a song changes the lyric
 * rule of a live-set record (a song's lyric box must be live, `liveSetHolds`), so a row computed while the deck was
 * 'slides' must never be reused once it is a song, and the other way round. B1 records (no live set) keep their key
 * whatever the kind (the kind never joins a B1 key: B1's keys are unchanged).
 */
import {
  convertToSlides,
  convertToSong,
  DEFAULT_LYRIC_STYLE,
  newId,
  type Presentation,
  type Slide,
} from '@ordo/domain';
import { liveSetHolds, pictureSource, planRecord, prerenderKey } from '@ordo/domain/prerender.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { prerenderConfig, prerenderMovingConfig } from '../src/config.ts';
import { PrerenderKeys } from '../src/prerenderkeys.ts';
import { cpuPool } from '../src/pool.ts';
import { EDIT_PIN, login, startHub, type TestHub } from './helpers.ts';
import { presentationOf } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
const rects = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    type: 'shape' as const,
    box: box((i % 40) * 40, Math.floor(i / 40) * 40, 30, 30),
    shape: 'rect' as const,
    fill: { r: 200, g: 0, b: 0, a: 1 },
    opacity: 1,
    radius: 0,
  }));
const words = {
  id: 'words',
  type: 'text' as const,
  box: box(100, 700, 1200, 200),
  text: 'Chorus\nAmazing grace',
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
};
const steps = {
  id: 'steps',
  type: 'text' as const,
  box: box(100, 950, 600, 100),
  text: 'one\ntwo',
  paras: [{}, { hidden: true }],
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
};
/** A heavy slide with a lyric box and a stepping text, recorded as a 'slides' deck plans it (B2 on). */
const heavy = (): Slide =>
  planRecord({ id: 'h', objects: [...rects(300), words, steps], lyricObjectId: 'words' } as Slide, {
    anchored: true,
    kind: 'slides',
  });
/** A heavy slide with nothing moving: a B1 record (no live set). */
const still = (): Slide => planRecord({ id: 's', objects: rects(300) } as Slide, { anchored: true });

const inputs = { mediaFile: () => undefined, fonts: [] };
const keyOf = (s: Slide) => prerenderKey(pictureSource(s, s.prerender!.live, inputs));
const pairs = (rows: readonly { slideId: string; key: string }[]) =>
  rows.map((r) => [r.slideId, r.key] as const).sort((a, b) => a[0].localeCompare(b[0]));

describe('the keys at save read the saved kind', () => {
  it('the fixture: as slides the lyric box is in the still part; as a song that record no longer holds', () => {
    const h = heavy();
    expect(h.prerender!.live).toEqual(['steps']);
    expect(liveSetHolds(h, h.prerender!.live, { kind: 'slides' })).toBe(true);
    expect(liveSetHolds(h, h.prerender!.live, { kind: 'song' })).toBe(false);
  });

  it('a row computed while the deck was slides is never reused for the song (nor back)', async () => {
    hub = await startHub();
    const p = hub.lib.savePresentation(
      { ...presentationOf([heavy(), still()]), id: newId(), rev: 1, kind: 'slides' },
      { create: true },
    );
    const pk = new PrerenderKeys(hub.lib, hub.store, () => cpuPool(), {
      live: () => 'idle',
      log: hub.log,
      moving: () => true,
    });
    const asSlides = await pk.keysFor(p);
    expect(pairs(asSlides)).toEqual([
      ['h', keyOf(heavy())],
      ['s', keyOf(still())],
    ]);
    const saved = hub.lib.savePresentation(p, { expectedRev: p.rev, keys: asSlides });
    // The same slides as a song (the record not planned again): the lyric rule refuses the live set, so no key, and
    // the slides row (same slide JSON) is not taken.
    const song = { ...saved, kind: 'song' as const };
    const asSong = await pk.keysFor(song);
    expect(pairs(asSong)).toEqual([['s', keyOf(still())]]);
    const saved2 = hub.lib.savePresentation(song, { expectedRev: saved.rev, keys: asSong });
    // Back to slides: keyed again as slides.
    const back = await pk.keysFor({ ...saved2, kind: 'slides' });
    expect(pairs(back)).toEqual([
      ['h', keyOf(heavy())],
      ['s', keyOf(still())],
    ]);
  });

  it('Convert to song through the API (B2 on): the save plans the record as a song and keys it so', async () => {
    hub = await startHub({
      prerender: prerenderConfig('on'),
      prerenderMoving: prerenderMovingConfig('on', false),
    });
    const ed = await login(hub.url, EDIT_PIN);
    const p = await ed.json<Presentation>('/presentations', {
      method: 'POST',
      json: { ...presentationOf([heavy(), still()]), kind: 'slides' },
    });
    const rowsOf = (rev: number) => pairs(hub!.lib.prerenderIndex.keysAt(p.id, rev));
    expect(rowsOf(p.rev)).toEqual([
      ['h', keyOf(heavy())],
      ['s', keyOf(still())],
    ]);
    const converted = convertToSong(p, newId);
    const q = await ed.json<Presentation>(`/presentations/${p.id}`, { method: 'PUT', json: converted });
    expect(q.kind).toBe('song');
    const h = q.sections.flatMap((s) => s.slides).find((s) => s.id === 'h')!;
    // Planned again as a song: the lyric box joined the live set, and the record holds for a song.
    expect(h.prerender!.live).toEqual(expect.arrayContaining(['steps', 'words']));
    expect(liveSetHolds(h, h.prerender!.live, { kind: 'song' })).toBe(true);
    expect(rowsOf(q.rev)).toEqual([
      ['h', keyOf(h)],
      ['s', keyOf(still())],
    ]);
    expect(keyOf(h)).not.toBe(keyOf(heavy()));
    // Treat as slides again: the record and its key stay valid for slides (a live lyric box is fine there).
    const r = await ed.json<Presentation>(`/presentations/${p.id}`, {
      method: 'PUT',
      json: convertToSlides(q),
    });
    const h2 = r.sections.flatMap((s) => s.slides).find((s) => s.id === 'h')!;
    expect(liveSetHolds(h2, h2.prerender!.live, { kind: 'slides' })).toBe(true);
    expect(rowsOf(r.rev).map(([id]) => id)).toEqual(['h', 's']);
    expect(rowsOf(r.rev)).toContainEqual(['h', keyOf(h2)]);
  });
});
