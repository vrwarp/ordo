/**
 * 0.16.0 SO-2: a look whose media layer is hidden shows an item's media when the look allows it (`itemMedia`) and
 * the item asks (`showMedia`), only with ITEM_MEDIA_ON. Off: every look x item combination keeps 0.15.0's key.
 */
import {
  type Cue,
  LOOK_LOWER_THIRD,
  LOOK_MAIN,
  LOOK_STAGE,
  LOOK_STREAM,
  type LiveState,
  type Look,
} from '@ordo/domain';
import { ITEM_MEDIA_ON, mediaShown } from '@ordo/domain/serviceOrder.ts';
import { describe, expect, it } from 'vitest';
import { liveState } from './fixtures.test-util.ts';
import { planFrame } from './plan.ts';

const withMedia = (s: LiveState, showMedia?: boolean): LiveState => ({
  ...s,
  cues: s.cues.map((c, i) => (i === 4 && showMedia ? ({ ...c, showMedia: true } as Cue) : c)),
  layers: {
    ...s.layers,
    media: {
      content: {
        kind: 'media' as const,
        cueIndex: 4,
        mediaId: 'vid',
        mediaKind: 'video' as const,
        loop: false,
        onEnd: 'hold' as const,
        state: 'playing' as const,
        startedAt: 1000,
        positionMs: 0,
      },
      at: 1000,
      seq: 2,
    },
  },
});
const allow = (l: Look): Look => ({
  ...l,
  layers: { ...l.layers, media: { ...l.layers.media, itemMedia: true } },
});
/** A hidden-media look that does not let an item show its own (the built-in lower third with ITEM_MEDIA_ON off). */
const deny = (l: Look): Look => ({ ...l, layers: { ...l.layers, media: { visible: false } } });
const LOOKS = [
  LOOK_MAIN,
  LOOK_LOWER_THIRD,
  LOOK_STREAM,
  LOOK_STAGE,
  allow(LOOK_LOWER_THIRD),
  allow(LOOK_STREAM),
];

describe('per-item show media (SO-2)', () => {
  it('as the switch is: every look x item keeps the expression of 0.15.0 when off', () => {
    for (const look of LOOKS)
      for (const show of [false, true]) {
        const p = planFrame(withMedia(liveState(), show), look);
        const old = look.layers.media.visible ? 'md|4|vid|d2' : '';
        if (!ITEM_MEDIA_ON) expect(p.media.key, `${look.id} ${show}`).toBe(old);
      }
  });
  it('mediaShown off = visible, whatever the item and look say', () => {
    for (const look of LOOKS)
      for (const showMedia of [undefined, true])
        expect(mediaShown(look, { showMedia } as Cue, false)).toBe(look.layers.media.visible);
  });
  it('on: a hidden-media look that allows it shows an item asking; not one without; main unchanged', () => {
    expect(mediaShown(allow(LOOK_LOWER_THIRD), { showMedia: true } as Cue, true)).toBe(true);
    expect(mediaShown(allow(LOOK_LOWER_THIRD), {} as Cue, true)).toBe(false);
    expect(mediaShown(deny(LOOK_LOWER_THIRD), { showMedia: true } as Cue, true)).toBe(false);
    expect(mediaShown(LOOK_MAIN, {} as Cue, true)).toBe(true);
    expect(mediaShown(allow(LOOK_LOWER_THIRD), undefined, true)).toBe(false);
  });
  it('the stream look never: its default does not allow it', () => {
    expect(LOOK_STREAM.layers.media.itemMedia).toBeUndefined();
    expect(mediaShown(LOOK_STREAM, { showMedia: true } as Cue, true)).toBe(false);
  });
  it('the built-in lower-third look allows it only with the switch', () => {
    expect(LOOK_LOWER_THIRD.layers.media.itemMedia === true).toBe(ITEM_MEDIA_ON);
  });
});
