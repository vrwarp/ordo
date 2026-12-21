/**
 * 0.16.0 SO-2 with ITEM_MEDIA_ON injected off (the product constant, on since the 0.16.0 close, is untouched):
 * planFrame keeps 0.15.0's media key for every look x item, and the built-in lower-third look does not allow an
 * item's own media. `plan.itemMediaOn.test.ts` pins the on side.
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
import { describe, expect, it, vi } from 'vitest';
import { liveState } from './fixtures.test-util.ts';
import { planFrame } from './plan.ts';

vi.mock('@ordo/domain/serviceOrder.ts', async (orig) => {
  const m = await orig<typeof import('@ordo/domain/serviceOrder.ts')>();
  return {
    ...m,
    ITEM_MEDIA_ON: false,
    mediaShown: (l: Parameters<typeof m.mediaShown>[0], c: Parameters<typeof m.mediaShown>[1], on = false) =>
      m.mediaShown(l, c, on),
  };
});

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

describe('per-item show media (SO-2), switch off', () => {
  it('the built-in lower-third look does not allow it', () => {
    expect(LOOK_LOWER_THIRD.layers.media.itemMedia).toBeUndefined();
  });
  it('every look x item keeps the media key of 0.15.0, even a look that allows it', () => {
    for (const look of [LOOK_MAIN, LOOK_LOWER_THIRD, LOOK_STREAM, LOOK_STAGE, allow(LOOK_LOWER_THIRD)])
      for (const show of [false, true]) {
        const p = planFrame(withMedia(liveState(), show), look);
        expect(p.media.key, `${look.id} ${show}`).toBe(look.layers.media.visible ? 'md|4|vid|d2' : '');
      }
  });
});
