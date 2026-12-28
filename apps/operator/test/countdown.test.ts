import type { CountdownSpec, ImageObject, Media, Presentation, Slide } from '@ordo/domain';
import { ALL_COUNTDOWNS, stillMoment } from '@ordo/renderer/countdown/list.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { itemSubtitle, itemTitle } from '../src/lib/playlistItems.ts';
import { countdownMedia, findCountdown } from '../src/services/countdown.ts';
import { mediaForm } from '../src/services/upload.ts';
import { useLibrary } from '../src/state/library.ts';
import { countdownItem, timerFor, whenOfTimer } from '../src/views/countdown/item.ts';
import { PreviewRun } from '../src/views/countdown/previewRun.ts';
import { nextHalfHour, WhenField } from '../src/views/countdown/when.tsx';
import {
  clearSlideBackground,
  putCountdown,
  removeCountdown,
  replaceBackground,
} from '../src/views/editor/ops/slides.ts';

/** Drawn countdowns in the operator (design/38): on a slide, in the library and in a playlist. */

const box = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
const picture = (id: string, role?: string): ImageObject =>
  ({
    id,
    type: 'image',
    mediaId: `m-${id}`,
    box,
    fit: 'cover',
    opacity: 1,
    radius: 0,
    ...(role ? { origin: { src: 'pptx', role } } : {}),
  }) as ImageObject;
const words = { id: 'words', type: 'shape', shape: 'rect', box, opacity: 1 } as unknown as ImageObject;
const deck = (slide: Partial<Slide>): Presentation =>
  ({
    id: 'p',
    rev: 1,
    title: 'Deck',
    kind: 'slides',
    meta: { tags: [] },
    arrangements: [],
    sections: [{ id: 's', label: 'Slides', short: '', slides: [{ id: 'one', objects: [words], ...slide }] }],
  }) as unknown as Presentation;
const slideOf = (p: Presentation) => p.sections[0]!.slides[0]!;
const isCountdown = (id: string) => id.startsWith('cd');
const has = () => true;

describe('a countdown on a slide', () => {
  it('lies behind what is on it, and gives the slide back as it was', () => {
    const start = deck({ backgroundMediaId: 'hill' });
    const on = putCountdown(start, 'one', 'cd1', isCountdown);
    expect(slideOf(on)).toMatchObject({ backgroundMediaId: 'cd1', backgroundBefore: { mediaId: 'hill' } });
    expect(slideOf(on).objects).toEqual([words]);
    expect(removeCountdown(on, 'one', has)).toEqual(start);
    expect(removeCountdown(putCountdown(deck({}), 'one', 'cd1', isCountdown), 'one', has)).toEqual(deck({}));
  });

  it('puts an imported background aside and brings it back under the rest', () => {
    const bg = picture('bg', 'bg');
    const start = deck({ objects: [bg, words] });
    const on = putCountdown(start, 'one', 'cd1', isCountdown);
    expect(slideOf(on).objects).toEqual([words]);
    expect(removeCountdown(on, 'one', has)).toEqual(start);
    // What the library lost since does not come back as a hole.
    expect(slideOf(removeCountdown(on, 'one', () => false)).objects).toEqual([words]);
  });

  it('keeps what was before the first one when it is changed', () => {
    const start = deck({ backgroundMediaId: 'hill' });
    const twice = putCountdown(putCountdown(start, 'one', 'cd1', isCountdown), 'one', 'cd2', isCountdown);
    expect(slideOf(twice)).toMatchObject({ backgroundMediaId: 'cd2', backgroundBefore: { mediaId: 'hill' } });
    expect(putCountdown(twice, 'one', 'cd2', isCountdown)).toEqual(twice);
  });

  it('is replaced by a background for good', () => {
    const on = putCountdown(deck({ backgroundMediaId: 'hill' }), 'one', 'cd1', isCountdown);
    const lake = { id: 'lake', kind: 'image' as const, width: 1920, height: 1080 };
    expect(slideOf(replaceBackground(on, 'one', lake, 'slide'))).toEqual({
      id: 'one',
      objects: [words],
      backgroundMediaId: 'lake',
    });
    expect(slideOf(clearSlideBackground(on, 'one'))).toEqual({ id: 'one', objects: [words] });
  });
});

describe('a countdown in the library', () => {
  const spec: CountdownSpec = { v: 1, scene: 'tide', seed: 1, lengthMs: 300_000 };
  const item = { id: 'cd', name: 'Tide line, 5:00', state: 'ready', kind: 'image', countdown: spec } as Media;
  beforeEach(() => {
    const { data } = useLibrary.getState();
    useLibrary.setState({ data: { ...data, media: [item] } });
  });

  it('is used again for the same settings, and only then', async () => {
    const draw = vi.fn(() => Promise.reject(new Error('drawn')));
    expect((await countdownMedia({ ...spec }, draw)).id).toBe('cd');
    expect(draw).not.toHaveBeenCalled();
    await expect(countdownMedia({ ...spec, lengthMs: 60_000 }, draw)).rejects.toThrow('drawn');
    expect(findCountdown([item], { v: 1, scene: 'tide', seed: 2, lengthMs: 300_000 })).toBeUndefined();
  });

  it('is sent with its recipe and the picture without numerals', () => {
    const base = new Blob(['base']);
    const form = mediaForm(new File(['still'], 'Tide line, 5-00.png'), { countdown: spec }, base);
    expect(JSON.parse(String(form.get('countdown')))).toEqual(spec);
    expect((form.get('raster') as File).size).toBe(4);
  });
});

describe('a countdown in a playlist', () => {
  const spec: CountdownSpec = { v: 1, scene: 'tide', seed: 1, timeOfDay: '10:00' };
  const m = { id: 'cd', name: 'Tide line, until 10:00', countdown: spec } as Media;
  const op = { presentation: () => undefined, media: () => m };

  it('says what it counts and which one it is', () => {
    const it_ = countdownItem(m);
    expect(it_).toMatchObject({
      kind: 'timer',
      mediaId: 'cd',
      timer: { kind: 'countdownTo', timeOfDay: '10:00' },
    });
    expect(itemTitle(it_, op)).toBe('Countdown to 10:00');
    expect(itemSubtitle(it_, op)).toBe('Tide line');
    expect(itemTitle(countdownItem(m, 'Welcome'), op)).toBe('Welcome');
  });

  it('keeps its label and place when what it counts changes', () => {
    const was = { kind: 'countdownTo', timeOfDay: '09:30', label: 'Soon', corner: 'topLeft' } as const;
    const next = timerFor({ lengthMs: 60_000 }, was);
    expect(next).toEqual({ kind: 'countdownFor', lengthMs: 60_000, label: 'Soon', corner: 'topLeft' });
    expect(whenOfTimer(next)).toEqual({ lengthMs: 60_000 });
    expect(whenOfTimer({ kind: 'elapsed' })).toBeUndefined();
  });
});

describe('what is asked and shown', () => {
  it('starts a time of day at the next half hour that is not upon us', () => {
    const at = (h: number, m: number) => nextHalfHour(new Date(2026, 11, 27, h, m));
    expect([at(9, 10), at(9, 24), at(9, 26), at(9, 50), at(23, 58)]).toEqual([
      '09:30',
      '09:30',
      '10:00',
      '10:00',
      '00:30',
    ]);
  });

  it('asks for minutes and seconds, or for a time', () => {
    const html = (value: Parameters<typeof WhenField>[0]['value']) =>
      renderToStaticMarkup(createElement(WhenField, { value, onChange: () => {} }));
    expect(html({ lengthMs: 330_000 })).toMatch(/aria-label="Minutes"[^>]*value="5"/);
    expect(html({ lengthMs: 330_000 })).toMatch(/aria-label="Seconds"[^>]*value="30"/);
    expect(html({ timeOfDay: '10:00' })).toMatch(/type="time"[^>]*value="10:00"/);
  });

  it('shows the time it counts to as the numerals of its still', () => {
    expect(stillMoment({ lengthMs: 300_000 }).leftMs).toBe(300_000);
    expect(stillMoment({ timeOfDay: '09:30' }).leftMs).toBe(570_000);
    expect(stillMoment({ timeOfDay: '00:00' }).leftMs).toBeGreaterThan(0);
    expect(new Set(ALL_COUNTDOWNS.map((c) => c.id)).size).toBe(20);
  });
});

describe('the preview of a countdown in its settings', () => {
  const at = Date.UTC(2026, 11, 27, 19, 5);
  const spec = (when: Partial<CountdownSpec>): CountdownSpec => ({ v: 1, scene: 'line', seed: 1, ...when });

  it('shows the time that is left until a time of day, in the time zone of the venue', () => {
    const run = new PreviewRun(spec({ timeOfDay: '19:30' }), 'UTC', at);
    expect(run.moment(at)).toEqual({ leftMs: 25 * 60_000, totalMs: 25 * 60_000, sinceMs: 0 });
    expect(run.moment(at + 60_000).leftMs).toBe(24 * 60_000);
    const abroad = new PreviewRun(spec({ timeOfDay: '19:30' }), 'America/Los_Angeles', at);
    expect(abroad.moment(at).leftMs).toBe((8 * 60 + 25) * 60_000);
  });

  it('plays the ending, then goes back to the time that is left', () => {
    const run = new PreviewRun(spec({ timeOfDay: '19:30' }), 'UTC', at);
    run.toEnd(at + 1000);
    expect(run.moment(at + 1000).leftMs).toBe(4000);
    expect(run.moment(at + 8000)).toMatchObject({ leftMs: 0, sinceMs: 3000 });
    expect(run.again).toBe(0);
    expect(run.moment(at + 60_000).leftMs).toBe(24 * 60_000);
    expect(run.again).toBe(1);
  });

  it('counts a length from its beginning, and again after its ending', () => {
    const run = new PreviewRun(spec({ lengthMs: 10_000 }), 'UTC', at);
    expect(run.moment(at + 3000)).toEqual({ leftMs: 7000, totalMs: 10_000, sinceMs: 0 });
    expect(run.moment(at + 40_000).leftMs).toBe(10_000);
  });
});
