import type { GeneratedSpec, Media } from '@ordo/domain';
import { GeneratedSpec as SpecSchema } from '@ordo/domain';
import { MOTION_SCENES, motionScene, presetSpec } from '@ordo/renderer/motion/index.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Generated backgrounds in the operator (design/31, ADR 0020): the picker offers them only where the venue uses them
 * and a background is picked; a chosen scene is drawn once and kept as a picture with its recipe; Settings has the two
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
const { generatedBackground, STILL_FAILED } = await import('../src/services/generated.ts');
const { withDefaults } = await import('../src/core/libraryStore.ts');
const { SETTINGS_KEYS } = await import('../src/lib/libraryData.ts');
const { useLibrary } = await import('../src/state/library.ts');
const { MediaPickerDialog } = await import('../src/views/editor/BackgroundPicker.tsx');
const { default: GeneratedScenes, scenesFor } = await import('../src/views/editor/GeneratedScenes.tsx');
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
    // The place in the thumbnail sheet is the place in the whole list, whatever is filtered out.
    const one = scenesFor('first light')[0]!;
    expect(MOTION_SCENES[one.at]).toBe(one.scene);
  });

  it('shows a button per scene under its family', () => {
    const html = renderToStaticMarkup(createElement(GeneratedScenes, { q: '', onPick: () => {} }));
    expect(html.match(/<button/g)).toHaveLength(74);
    expect(html).toContain('aria-label="Water"');
    const none = renderToStaticMarkup(createElement(GeneratedScenes, { q: 'zebra', onPick: () => {} }));
    expect(none).toContain('No generated background matches');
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
    expect(sameRecipe({ ...hill, water: true }, { ...hill, water: undefined })).toBe(false);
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
