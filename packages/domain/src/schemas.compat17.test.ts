/**
 * 0.17.0 stored field (follow-up 0.17.0 "Data change"): the object `lock` ('all', 'position' or 'none'), against
 * 0.16.1's schema (`schemas.prev16.test-util.ts`): (a) the current schema keeps it on every object type; (b) a row
 * without it parses unchanged; (c) a malformed value is dropped and the object kept; (d) 0.16.1 strips it and keeps
 * the object; (e) what 0.17.0 saves round-trips through parse.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { Slide, SlideObject, PlaylistItem } from './schemas.ts';
import { validatePlaylistWith } from './goLive.ts';
import * as prev from './schemas.prev16.test-util.ts';

const box = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
const text = {
  id: 't',
  type: 'text',
  box,
  text: 'Hello',
  style: DEFAULT_LYRIC_STYLE,
  opacity: 1,
};
const image = { id: 'i', type: 'image', box, mediaId: 'M', fit: 'cover', opacity: 1, radius: 0 };
const shape = {
  id: 'b',
  type: 'shape',
  box,
  shape: 'rect',
  fill: { r: 10, g: 20, b: 30, a: 1 },
  opacity: 1,
  radius: 0,
  origin: { src: 'pptx', role: 'bg' },
  locked: true,
};
const OBJECTS = [text, image, shape] as const;
const LOCKS = ['all', 'position', 'none'] as const;

describe('a loop in a playlist (design/37)', () => {
  const loop = {
    id: 'l',
    kind: 'loop',
    title: 'Welcome',
    defaultSlideMs: 6000,
    entries: [
      { id: 'e1', kind: 'presentation', presentationId: 'P', hiddenSlides: ['s1'] },
      { id: 'e2', kind: 'media', mediaId: 'M', durationMs: 3000 },
    ],
  };
  const pres = { id: 'p1', kind: 'presentation', presentationId: 'P' };
  it('is kept here, and by 0.16.1 left out without the rest of the playlist', () => {
    expect(PlaylistItem.parse(loop)).toEqual(loop);
    const raw = { id: 'pl', name: 'Sunday', items: [loop, pres] };
    const { playlist, problems } = validatePlaylistWith(prev, raw);
    expect(playlist.items).toEqual([pres]);
    expect(problems.map((p) => p.reason)).toEqual([
      expect.stringMatching(/^playlist item 1 is invalid .*; skipped$/),
    ]);
  });
});

describe('0.17.0 object lock', () => {
  it('(a) the current schema keeps each value on every object type, beside `locked`', () => {
    for (const o of OBJECTS)
      for (const lock of LOCKS) {
        const r = SlideObject.parse({ ...o, lock });
        expect(r).toEqual({ ...SlideObject.parse(o), lock });
      }
  });

  it('(b) a row without it parses unchanged (no lock key)', () => {
    for (const o of OBJECTS) {
      const r = SlideObject.parse(o);
      expect(r).not.toHaveProperty('lock');
      expect(r).toEqual(prev.SlideObject.parse(o));
    }
  });

  it('(c) a malformed value is dropped and the object kept', () => {
    for (const o of OBJECTS)
      for (const bad of ['yes', 3, null, true, { all: true }]) {
        const r = SlideObject.safeParse({ ...o, lock: bad });
        expect(r.success).toBe(true);
        // Dropped as the other caught fields are: no value (`.catch(undefined)`), never stringified.
        expect((r.data as { lock?: unknown }).lock).toBeUndefined();
        expect(JSON.stringify(r.data)).not.toContain('"lock"');
        expect(r.data).toEqual(SlideObject.parse(o));
      }
    const s = Slide.parse({ id: 's', objects: [{ ...shape, lock: 'yes' }, text] });
    expect(s.objects).toHaveLength(2);
    expect((s.objects[0] as { lock?: unknown }).lock).toBeUndefined();
  });

  it('(d) 0.16.1 strips it and keeps the object; what it saves back parses here', () => {
    for (const o of OBJECTS)
      for (const lock of LOCKS) {
        const old = prev.SlideObject.parse({ ...o, lock });
        expect(old).not.toHaveProperty('lock');
        expect(old).toEqual(prev.SlideObject.parse(o));
        expect(SlideObject.parse(old)).toEqual(SlideObject.parse(o));
      }
    const old = prev.Slide.parse({
      id: 's',
      objects: [
        { ...shape, lock: 'none' },
        { ...text, lock: 'all' },
      ],
    });
    expect(old.objects.map((o) => o.id)).toEqual(['b', 't']);
    expect(Slide.safeParse(old).success).toBe(true);
  });

  it('(e) the 0.17.0 output round-trips through parse', () => {
    const s = Slide.parse({
      id: 's',
      objects: [
        { ...shape, lock: 'none' },
        { ...image, lock: 'position' },
        { ...text, lock: 'all' },
      ],
    });
    expect(s.objects.map((o) => (o as { lock?: string }).lock)).toEqual(['none', 'position', 'all']);
    expect(Slide.parse(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});
