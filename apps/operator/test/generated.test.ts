import type { GeneratedSpec, Media } from '@ordo/domain';
import { GeneratedSpec as SpecSchema } from '@ordo/domain';
import { MOTION_SCENES, motionScene, presetSpec } from '@ordo/renderer/motion/index.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Generated backgrounds in the operator (design/32, ADR 0023): the picker offers them only where the venue uses them
 * and a background is picked; a scene or a mix of one's own opens in the mixer (its rules: mixer.test.ts), is drawn
 * once and is kept as a picture with its recipe; Settings has the two
 * switches. The drawing itself is checked in a browser (packages/renderer scenes.browser.test.ts, e2e).
 */

const sent: FormData[] = [];
let answer: (fd: FormData) => unknown = () => ({ id: 'new' });
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  upload: vi.fn(async (_path: string, fd: FormData) => {
    sent.push(fd);
    const a = answer(fd);
    if (a instanceof Error) throw a;
    return a;
  }),
}));

const { findGenerated, movesNote, sameRecipe } = await import('../src/lib/generated.ts');
const { NEW_MIX } = await import('../src/lib/mixer.ts');
const { generatedBackground, STILL_FAILED } = await import('../src/services/generated.ts');
const { withDefaults } = await import('../src/core/libraryStore.ts');
const { SETTINGS_KEYS } = await import('../src/lib/libraryData.ts');
const { useLibrary } = await import('../src/state/library.ts');
const { startApp } = await import('../src/state/session.ts');
const { BackgroundPicker, MediaPickerDialog } = await import('../src/views/editor/BackgroundPicker.tsx');
const { default: GeneratedMixer } = await import('../src/views/editor/GeneratedMixer.tsx');
const {
  default: GeneratedScenes,
  ownMixes,
  scenesFor,
} = await import('../src/views/editor/GeneratedScenes.tsx');
const { GeneralPage, MotionSwitches } = await import('../src/views/settings/GeneralPage.tsx');

const hill = presetSpec(MOTION_SCENES.find((s) => s.name === 'The Hill')!);
const media = (id: string, m: Partial<Media> = {}): Media => ({
  id,
  rev: 1,
  name: id,
  tags: [],
  kind: 'image',
  original: { hash: `${id}-h`, bytes: 10, mime: 'image/png', path: `files/${id}-h` },
  state: 'ready',
  loop: false,
  isBackground: true,
  width: 1920,
  height: 1080,
  ...m,
});

function store(items: Media[], motion?: { enabled: boolean; moving: boolean }): void {
  const was = useLibrary.getState().data;
  const state = { ...was, media: items, settings: withDefaults({ ...was.settings, motion }) };
  // A static render reads the initial state.
  Object.assign(useLibrary.getInitialState(), { data: state });
  useLibrary.setState({ data: state });
}
const png = () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });

beforeEach(() => {
  sent.length = 0;
  // What the hub answers before it has read the picture: no size yet.
  const { width: _w, height: _h, ...unread } = media('new', { state: 'processing', generated: hill });
  answer = () => unread;
  store([]);
});

describe('the scene list', () => {
  it('holds recipes the hub takes and the engine knows, each name once', () => {
    expect(MOTION_SCENES).toHaveLength(74);
    expect(new Set(MOTION_SCENES.map((s) => s.name)).size).toBe(74);
    for (const s of MOTION_SCENES) {
      const spec = presetSpec(s);
      // Nothing is added or dropped on the way through the hub: the item is found by its recipe afterwards.
      expect(sameRecipe(SpecSchema.parse(JSON.parse(JSON.stringify(spec))), spec), s.name).toBe(true);
      expect(motionScene(spec), s.name).toBeDefined();
    }
  });

  it('is searched by name, family and description, every word', () => {
    expect(scenesFor('')).toHaveLength(74);
    expect(scenesFor('the hill').map((s) => s.scene.name)).toContain('The Hill');
    expect(scenesFor('CROSS').length).toBeGreaterThanOrEqual(7);
    expect(scenesFor('dark water').every((s) => /dark/i.test(JSON.stringify(s.scene)))).toBe(true);
    expect(scenesFor('zebra')).toEqual([]);
    // One word is also looked for by what it is about.
    expect(scenesFor('river').map((s) => s.scene.name)).toContain('Still Waters');
    // The place in the thumbnail sheet is the place in the whole list, whatever is filtered out.
    const one = scenesFor('first light')[0]!;
    expect(MOTION_SCENES[one.at]).toBe(one.scene);
  });

  it('shows a button per scene under its family, after the finder and the way to make one', () => {
    const draw = (q: string) => renderToStaticMarkup(createElement(GeneratedScenes, { q, onPick: () => {} }));
    expect(draw('').match(/<button/g)).toHaveLength(76);
    expect(draw('').indexOf('Help me find one')).toBeGreaterThan(-1);
    expect(draw('').indexOf('Help me find one')).toBeLessThan(draw('').indexOf('Make your own'));
    expect(draw('')).toContain('aria-label="Water"');
    expect(draw('')).toContain('Make your own');
    expect(draw('zebra')).toContain('No generated background matches');
    expect(draw('zebra')).not.toContain('<button');
    // Who searches by a name knows what for; who names something of which there is more gets the finder for it.
    expect(draw('sixth')).toContain('<button');
    expect(draw('sixth')).not.toContain('Help me find one');
    expect(draw('river')).toContain('Help me find one: Water');
  });

  it('shows the mixes made here first, and not the scenes used before', () => {
    const { preset: _, ...own } = { ...hill, shade: 'gothic' };
    const items = [
      media('photo'),
      media('hill', { name: 'The Hill', generated: hill }),
      media('b', { name: 'Vigil at night', generated: own }),
      media('a', { name: 'Harvest', generated: { ...own, seed: 9 } }),
      media('bad', { name: 'Lost', generated: { ...own, seed: 10 }, state: 'failed' }),
    ];
    expect(ownMixes(items, '').map((m) => m.id)).toEqual(['a', 'b']);
    expect(ownMixes(items, 'NIGHT vigil').map((m) => m.id)).toEqual(['b']);
    // Used again in the new light, a mix is listed once.
    const twice = [media('old', { generated: { ...own, v: 1 } }), media('new', { generated: own })];
    expect(ownMixes(twice, '').map((m) => m.id)).toEqual(['new']);
    store(items);
    const html = renderToStaticMarkup(createElement(GeneratedScenes, { q: '', onPick: () => {} }));
    expect(html.match(/<button/g)).toHaveLength(78);
    expect(html.indexOf('Harvest')).toBeLessThan(html.indexOf('aria-label="Sky"'));
  });
});

describe('the background picker', () => {
  const draw = (p: { backgroundsFirst?: boolean; kinds?: Media['kind'][] }) =>
    renderToStaticMarkup(
      createElement(MediaPickerDialog, { title: 'x', onPick: () => {}, onClose: () => {}, ...p }),
    );
  const bg = { backgroundsFirst: true, kinds: ['image', 'video'] as Media['kind'][] };

  it('offers them only when the venue uses them and a background is picked', () => {
    store([]);
    expect(draw(bg)).not.toContain('Generated');
    store([], { enabled: true, moving: true });
    expect(draw(bg)).toContain('>Generated</button>');
    // A picture for a slide, or a video, is not a background.
    expect(draw({ kinds: ['image', 'video'] })).not.toContain('Generated');
    expect(draw({ backgroundsFirst: true, kinds: ['video', 'audio'] })).not.toContain('Generated');
  });

  it('says of an item whether the screens move it', () => {
    const items = [media('made', { generated: hill }), media('photo')];
    store(items, { enabled: true, moving: true });
    expect(draw(bg).match(/data-generated-note/g)).toHaveLength(1);
    expect(draw(bg)).toContain('Generated · moves');
    store(items, { enabled: true, moving: false });
    expect(draw(bg)).toContain('Generated · still');
    store(items);
    expect(draw(bg)).toContain('Generated · still');
    expect(movesNote(items[1], { enabled: true, moving: true })).toBeUndefined();
    expect(movesNote(items[0], { enabled: true, moving: true })).toMatch(/screens move it/);
    expect(movesNote(items[0], undefined)).toMatch(/as a still/);
  });
});

describe('the pictures of imported presentations in the picker', () => {
  const draw = () =>
    renderToStaticMarkup(
      createElement(MediaPickerDialog, {
        title: 'x',
        kinds: ['image'] as Media['kind'][],
        onPick: () => {},
        onClose: () => {},
      }),
    );
  afterEach(() => startApp('booth'));

  it('are set aside in Decks, with a switch and a word when nothing else is there; Booth lists all', () => {
    const art = media('art', { tags: ['pptx'] });
    store([art, media('photo')]);
    expect(draw()).toContain('aria-label="art"');
    expect(draw()).not.toContain('Slide images');
    startApp('decks');
    expect(draw()).toContain('aria-label="photo"');
    expect(draw()).not.toContain('aria-label="art"');
    expect(draw()).toContain('Slide images');
    expect(draw()).not.toContain('data-slide-images-aside');
    store([art]);
    expect(draw()).toContain('1 slide image from an imported presentation is hidden.');
    store([media('photo')]);
    expect(draw()).not.toContain('Slide images');
  });
});

describe('the mixer page', () => {
  const draw = (start: Parameters<typeof GeneratedMixer>[0]['start']) =>
    renderToStaticMarkup(createElement(GeneratedMixer, { start, onPick: () => {}, onClose: () => {} }));

  it('opens a scene as it is: ready to use, with its parts named and nothing to name', () => {
    const html = draw({ from: 'scene', name: 'The Hill', spec: hill });
    expect(html).toContain('Use this background');
    expect(html).toContain('Rugged cross');
    expect(html).toContain('Sun over a plain');
    expect(html).not.toContain('Back to The Hill');
    expect(html).not.toMatch(/>\s*Name\s*</);
  });

  it('opens a new mix with a name offered', () => {
    const html = draw({ from: 'new', name: '', spec: NEW_MIX });
    expect(html).toContain('Make your own background');
    expect(html).toContain('value="Light behind, Lapis"');
  });

  it('says when the screens will not move it', () => {
    store([], { enabled: true, moving: false });
    expect(draw({ from: 'scene', name: 'The Hill', spec: hill })).toContain('show it as a still');
  });
});

describe('the button beside a chosen background', () => {
  const draw = (value: string) =>
    renderToStaticMarkup(createElement(BackgroundPicker, { value, onChange: () => {} }));

  it('adjusts a generated one, where the venue uses them', () => {
    const items = [media('made', { generated: hill }), media('photo')];
    store(items, { enabled: true, moving: true });
    expect(draw('made')).toContain('>Adjust</button>');
    expect(draw('photo')).not.toContain('Adjust');
    store(items);
    expect(draw('made')).not.toContain('Adjust');
  });
});

describe('choosing a scene', () => {
  it('draws the still once and sends it with its recipe as a background', async () => {
    const steps: string[] = [];
    const drawn: GeneratedSpec[] = [];
    const m = await generatedBackground(
      'The Hill',
      hill,
      (s) => steps.push(s),
      async (s) => {
        drawn.push(s);
        return png();
      },
    );
    expect(drawn).toEqual([hill]);
    expect(steps).toEqual(['drawing', 'saving']);
    expect(sent).toHaveLength(1);
    const fd = sent[0]!;
    expect((fd.get('file') as File).name).toBe('The Hill.png');
    expect(fd.get('name')).toBe('The Hill');
    expect(fd.get('isBackground')).toBe('true');
    expect(fd.get('tags')).toBe('generated');
    expect(JSON.parse(String(fd.get('generated')))).toEqual(hill);
    // Its size is known before the hub has read it, for the pickers that need one (`needsSize`).
    expect(m).toMatchObject({ id: 'new', width: 1920, height: 1080 });
    expect(useLibrary.getState().data.media.map((x) => x.id)).toEqual(['new']);
  });

  it('uses the item made before from the same recipe, and only that one', async () => {
    const draw = vi.fn(async () => png());
    store([
      media('old', { generated: { ...hill, seed: hill.seed + 1 } }),
      media('same', { generated: hill }),
    ]);
    expect((await generatedBackground('The Hill', hill, undefined, draw)).id).toBe('same');
    expect(draw).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    // One that failed to process, or of an older list's recipe, is not it.
    store([media('bad', { generated: hill, state: 'failed' })]);
    expect(findGenerated(useLibrary.getState().data.media, hill)).toBeUndefined();
    await generatedBackground('The Hill', hill, undefined, draw);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it('tells recipes apart whatever the order of their options', () => {
    const { seed, ...rest } = hill;
    expect(sameRecipe({ seed, ...rest } as GeneratedSpec, hill)).toBe(true);
    expect(sameRecipe({ ...hill, energy: hill.energy + 0.1 }, hill)).toBe(false);
    expect(sameRecipe({ ...hill, mirror: 'water' }, { ...hill, mirror: undefined })).toBe(false);
  });

  it('leaves nothing behind when the still cannot be drawn or sent', async () => {
    const no = async () => Promise.reject(new Error(STILL_FAILED.webgl));
    await expect(generatedBackground('The Hill', hill, undefined, no)).rejects.toThrow(/WebGL 2/);
    expect(sent).toEqual([]);
    answer = () => new Error('disk full');
    await expect(generatedBackground('The Hill', hill, undefined, async () => png())).rejects.toThrow(
      /disk full/,
    );
    expect(useLibrary.getState().data.media).toEqual([]);
  });
});

describe('Settings, General', () => {
  const draw = (enabled: boolean, moving: boolean, saving = false) =>
    renderToStaticMarkup(
      createElement(MotionSwitches, { value: { enabled, moving }, saving, onChange: () => {} }),
    );

  it('has the two switches; movement means nothing while the feature is off', () => {
    expect(draw(false, true)).toContain('Use generated backgrounds');
    expect(draw(false, true).match(/disabled/g)).toHaveLength(1);
    expect(draw(true, true).match(/disabled/g)).toBeNull();
    expect(draw(true, true).match(/checked=""/g)).toHaveLength(2);
    expect(draw(true, false).match(/checked=""/g)).toHaveLength(1);
    expect(renderToStaticMarkup(createElement(GeneralPage))).toContain('data-section="motion"');
  });

  it('reads an older hub as off, and takes a change by value', () => {
    expect(withDefaults({}).motion).toEqual({ enabled: false, moving: true });
    expect(withDefaults({ motion: { enabled: true, moving: false } }).motion).toEqual({
      enabled: true,
      moving: false,
    });
    expect(SETTINGS_KEYS).toContain('motion');
  });
});
