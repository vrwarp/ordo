/**
 * 0.16.0 SO-2 with ITEM_MEDIA_ON injected on: planFrame (which clamps the look first) shows an item's own media on
 * a look whose media layer is hidden but allows it. The clamp must keep `itemMedia`, or the switch does nothing.
 */
import { type Cue, LOOK_LOWER_THIRD, LOOK_MAIN, type LiveState, type Look } from '@ordo/domain';
import { describe, expect, it, vi } from 'vitest';
import { liveState } from './fixtures.test-util.ts';
import { planFrame } from './plan.ts';

vi.mock('@ordo/domain/serviceOrder.ts', async (orig) => {
  const m = await orig<typeof import('@ordo/domain/serviceOrder.ts')>();
  return {
    ...m,
    ITEM_MEDIA_ON: true,
    mediaShown: (l: Parameters<typeof m.mediaShown>[0], c: Parameters<typeof m.mediaShown>[1], on = true) =>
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
  layers: { ...l.layers, media: { ...l.layers.media, visible: false, itemMedia: true } },
});

describe('per-item show media through planFrame (SO-2, switch on)', () => {
  it('a hidden-media look that allows it shows the media of an item that asks', () => {
    const p = planFrame(withMedia(liveState(), true), allow(LOOK_LOWER_THIRD));
    expect(p.media.key).toBe('md|4|vid|d2');
  });
  it('not for an item that does not ask, nor on a look that does not allow it', () => {
    expect(planFrame(withMedia(liveState(), false), allow(LOOK_LOWER_THIRD)).media.key).toBe('');
    const deny: Look = {
      ...LOOK_LOWER_THIRD,
      layers: { ...LOOK_LOWER_THIRD.layers, media: { visible: false } },
    };
    expect(planFrame(withMedia(liveState(), true), deny).media.key).toBe('');
  });
  it('a visible media layer is unchanged', () => {
    expect(planFrame(withMedia(liveState(), false), LOOK_MAIN).media.key).toBe('md|4|vid|d2');
  });
});
