/**
 * 0.16.0 SO-5 deepen: a look preview whose look shows the venue logo carries the logo's media id in its props sample and
 * the logo's picture (its still hash) among the job's images, so the thumbnail worker draws it; the job's cache key
 * changes with the logo's picture. Without LOOK_PROPS_ON the job is 0.15.0's (no props, no extra image).
 */
import { LOOK_LOWER_THIRD, type Look } from '@ordo/domain';
import type { Slide } from '@ordo/domain';
import { describe, expect, it, vi } from 'vitest';
import { lookPropsJob } from '../src/lib/lookPropsJob.ts';

const now = Date.UTC(2026, 0, 4, 9, 55, 0);
const withLogo = (on: boolean): Look =>
  ({
    ...LOOK_LOWER_THIRD,
    layers: { ...LOOK_LOWER_THIRD.layers, props: { ...LOOK_LOWER_THIRD.layers.props, logo: on } },
  }) as Look;

describe('the logo in a look preview (SO-5)', () => {
  it('a look showing the logo: the props sample names it and the job draws its picture', () => {
    expect(lookPropsJob(withLogo(true), now, 'UTC', { id: 'logo1', hash: 'h1' }, true)).toEqual({
      props: { now, timeZone: 'UTC', sample: 'preview', logoMediaId: 'logo1' },
      images: { logo1: 'h1' },
    });
  });
  it('a look without the logo, or no logo picture yet: no logo', () => {
    expect(lookPropsJob(withLogo(false), now, 'UTC', { id: 'logo1', hash: 'h1' }, true)).toEqual({
      props: { now, timeZone: 'UTC', sample: 'preview' },
    });
    expect(lookPropsJob(withLogo(true), now, 'UTC', { id: 'logo1' }, true)).toEqual({
      props: { now, timeZone: 'UTC', sample: 'preview' },
    });
    expect(lookPropsJob(withLogo(true), now, 'UTC', undefined, true)).toEqual({
      props: { now, timeZone: 'UTC', sample: 'preview' },
    });
  });
  it('off: nothing, whatever the logo', () => {
    expect(lookPropsJob(withLogo(true), now, 'UTC', { id: 'logo1', hash: 'h1' }, false)).toEqual({});
  });
});

describe('the thumbnail key of a look preview with props (SO-5)', () => {
  it("changes with the logo's picture; a job without props keys as before", async () => {
    vi.stubGlobal('OffscreenCanvas', class {});
    try {
      const { thumbs } = await import('../src/services/thumbs.ts');
      const slide = { id: 's1', objects: [] } as unknown as Slide;
      const base = { slide, isSong: false, images: {}, width: 320, height: 180, look: withLogo(true) };
      const props = { now, timeZone: 'UTC', sample: 'preview' as const, logoMediaId: 'logo1' };
      const a = thumbs.keyOf({ ...base, images: { logo1: 'h1' }, props });
      const b = thumbs.keyOf({ ...base, images: { logo1: 'h2' }, props });
      expect(a).not.toBe(b);
      expect(thumbs.keyOf(base)).not.toContain(':props=');
      expect(thumbs.keyOf({ ...base, props: { now, timeZone: 'UTC', sample: 'preview' } })).toContain(
        ':props=',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
