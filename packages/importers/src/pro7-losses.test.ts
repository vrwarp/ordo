/**
 * What a ProPresenter import cannot keep is said as a warning, never only as an 'info' or not at all; and what
 * ProPresenter writes on the media element (loop, end, sound) is read from there, not from the action.
 */
import { describe, expect, it } from 'vitest';
import { importPro7, remapMediaIds } from './index.ts';
import { pro7Type } from './proto.ts';

const uuid = (string: string) => ({ string });
function encode(type: string, obj: Record<string, unknown>): Uint8Array {
  const T = pro7Type(type);
  return T.encode(T.fromObject(obj)).finish();
}
/** A media action as ProPresenter 7.12 writes it: the action's own playback block is empty. */
const video = (
  path: string,
  o: { loop?: boolean; end?: string; volume?: number; layer?: string } = {},
): Record<string, unknown> => ({
  type: 'ACTION_TYPE_MEDIA',
  isEnabled: true,
  media: {
    layerType: o.layer ?? 'LAYER_TYPE_BACKGROUND',
    video: {},
    element: {
      url: { local: { root: 'ROOT_SHOW', path: `Media/Assets/${path}` } },
      video: {
        transport: { playRate: 1, ...(o.loop ? { playbackBehavior: 'PLAYBACK_BEHAVIOR_LOOP' } : {}) },
        video: { frameRate: 25, ...(o.end ? { endBehavior: o.end } : {}) },
        audio: { volume: o.volume ?? 1 },
      },
    },
  },
});
const slide = {
  type: 'ACTION_TYPE_PRESENTATION_SLIDE',
  isEnabled: true,
  slide: { presentation: { baseSlide: {} } },
};
const pres = (name: string, cues: Record<string, unknown>[][], extra: Record<string, unknown> = {}) =>
  encode('rv.data.Presentation', {
    uuid: uuid(`P-${name}`),
    name,
    cues: cues.map((actions, i) => ({ uuid: uuid(`C-${name}-${i}`), isEnabled: true, actions })),
    ...extra,
  });
const playlist = (items: Record<string, unknown>[]) =>
  encode('rv.data.PlaylistDocument', {
    type: 'TYPE_PRESENTATION',
    rootNode: { type: 'TYPE_ROOT', playlists: { playlists: [{ name: 'Sunday', items: { items } }] } },
  });
const none = new Uint8Array();
const FG = 'LAYER_TYPE_FOREGROUND';

describe('ProPresenter videos', () => {
  it('a foreground video is the video of its slide: heard, once, over the running background', () => {
    const r = importPro7(
      new Map([
        [
          'Choir.pro',
          pres('Choir', [
            [slide, video('bg.mp4', { loop: true })],
            [slide, video('song.mp4', { layer: FG, end: 'END_BEHAVIOR_FADE_TO_BLACK' })],
            [slide],
          ]),
        ],
        ['Media/bg.mp4', none],
        ['Media/song.mp4', none],
      ]),
    );
    const p = r.presentations[0]!;
    const slides = p.sections.flatMap((s) => s.slides);
    const song = r.media.find((m) => m.path === 'Media/song.mp4')!;
    expect(song.background).toBe(false);
    expect(slides[1]!.objects.at(-1)).toMatchObject({
      type: 'image',
      box: { x: 0, y: 0, w: 1920, h: 1080 },
      mediaId: song.key,
      play: { mediaId: song.key, start: 'auto', loop: false, onEnd: 'black' },
    });
    expect(slides[1]!.objects.at(-1)).not.toHaveProperty('play.muted');
    // The background goes on beneath and after it.
    expect(p.backgroundMediaId).toBe(r.media.find((m) => m.path === 'Media/bg.mp4')!.key);
    expect(slides[2]!.objects).toEqual([]);
    const saved = remapMediaIds(p, new Map([[song.key, 'M1']]));
    expect(saved.sections[0]!.slides[1]!.objects.at(-1)).toMatchObject({
      mediaId: 'M1',
      play: { mediaId: 'M1' },
    });
  });

  it('a video cut to silence stays silent, and a cue with only a foreground video is a slide', () => {
    const r = importPro7(
      new Map([
        ['V.pro', pres('V', [[video('v.mp4', { layer: FG, loop: true, volume: 0 })]])],
        ['Media/v.mp4', none],
      ]),
    );
    const slides = r.presentations[0]!.sections.flatMap((s) => s.slides);
    expect(slides).toHaveLength(1);
    expect(slides[0]!.objects[0]).toMatchObject({ play: { loop: true, muted: true } });
  });

  it('a playlist video loops or ends as its element says', () => {
    const cue = (a: Record<string, unknown>) => ({ name: 'V', cue: { isEnabled: true, actions: [a] } });
    const r = importPro7(
      new Map([
        [
          'data',
          playlist([
            cue(video('a.mp4', { loop: true })),
            cue(video('b.mp4', { end: 'END_BEHAVIOR_STOP_ON_CLEAR' })),
            cue(video('c.mp4')),
          ]),
        ],
        ...['a', 'b', 'c'].map((n) => [`Media/${n}.mp4`, none] as const),
      ]),
    );
    const got = r.playlists[0]!.items.map((i) => (i.kind === 'media' ? [i.loop, i.onEnd] : i.kind));
    expect(got).toEqual([
      [true, undefined],
      [undefined, 'black'],
      [undefined, undefined],
    ]);
  });
});

describe('ProPresenter losses are warnings', () => {
  const warnings = (files: Map<string, Uint8Array>) =>
    importPro7(files)
      .log.filter((l) => l.level === 'warn')
      .map((l) => l.message);

  it('names the presentations an exported playlist brought that are not in it', () => {
    const w = warnings(
      new Map([
        ['A.pro', pres('A', [[slide]])],
        ['B.pro', pres('B', [[slide]])],
        ['C.pro', pres('C', [[slide]])],
        [
          'data',
          playlist([
            { name: 'A', presentation: { documentPath: { absoluteString: 'file:///x/A.pro' } } },
            // Hidden on purpose: known, not lost.
            {
              name: 'C',
              isHidden: true,
              presentation: { documentPath: { absoluteString: 'file:///x/C.pro' } },
            },
            { name: 'An item of a kind to come' },
          ]),
        ],
      ]),
    );
    expect(w).toContain('imported, but missing from the playlist: "B"');
    expect(w).toContain('playlist "Sunday": skipped unknown items (1)');
  });

  it('says sound and notes that were left out, and keeps macros to the log', () => {
    const files = new Map([
      [
        'A.pro',
        pres(
          'A',
          [
            [
              slide,
              { type: 'ACTION_TYPE_MACRO', isEnabled: true, macro: {} },
              { type: 'ACTION_TYPE_MEDIA', isEnabled: true, media: { element: { audio: {} } } },
            ],
            [{ type: 'ACTION_TYPE_MACRO', isEnabled: true, macro: {} }],
          ],
          { notes: 'Check the spelling', musicKey: 'G' },
        ),
      ],
    ]);
    const w = warnings(files);
    expect(w).toEqual(['skipped audio cues (1)', 'skipped presentation notes (1)']);
    const r = importPro7(files);
    expect(r.presentations[0]!.meta.key).toBe('G');
    expect(r.log).toContainEqual({ level: 'info', item: 'A.pro', message: 'skipped macros (2)' });
    expect(r.log).toContainEqual({
      level: 'info',
      item: 'A.pro',
      message: 'skipped cues with nothing to show (1)',
    });
  });
});
