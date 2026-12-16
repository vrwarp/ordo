import type { SlideObject } from '@ordo/domain';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  clearFrameWork,
  type FrameSplit,
  frameKey,
  frameUnit,
  makeFrame,
  splitFrame,
  underFrame,
} from './frame.ts';
import { slideOf, squares } from './frame.test-util.ts';
import { RecPath } from './geom/path2d.test-util.ts';
import { currentFontEnv, FontResolver, installFontEnv, LEGACY_FONT_ENV } from './text/fonts.ts';
import type { FontEnv } from './text/types.ts';
import { clearUnits } from './units.ts';

/*
 * B3 embedded fonts (plan §4.2 fix 5, in the underlay frame): the frame of a crowded slide of a deck with embedded
 * faces is made in that deck's font scope (`FrameMakeOptions.fontScope`: every drawing turn of `makeFrame` inside
 * `withFontScope`), and its key names the scope, so a slide with the same under objects in another scope never
 * reuses it. No scope: the key is today's.
 */

beforeAll(() => vi.stubGlobal('Path2D', RecPath));
afterEach(() => {
  clearUnits();
  clearFrameWork();
  installFontEnv(LEGACY_FONT_ENV);
  vi.unstubAllGlobals();
  vi.stubGlobal('Path2D', RecPath);
});

/** A canvas whose context records the font environment installed at each draw call. */
class EnvCanvas {
  static envs: FontEnv[] = [];
  readonly width: number;
  readonly height: number;
  constructor(w: number, h: number) {
    this.width = w;
    this.height = h;
  }
  getContext() {
    const self = this;
    return new Proxy(
      {},
      {
        get(_t, k) {
          if (k === 'canvas') return self;
          if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
          if (k === 'measureText') return () => ({ width: 1 });
          if (k === 'fill' || k === 'fillRect' || k === 'fillText')
            return () => {
              EnvCanvas.envs.push(currentFontEnv());
            };
          return () => undefined;
        },
        set: () => true,
      },
    );
  }
  transferToImageBitmap() {
    return { width: this.width, height: this.height, close() {} };
  }
}

function crowded(): FrameSplit {
  const f = splitFrame(slideOf([...squares(340)] as SlideObject[]), 1)!;
  expect(f).toBeDefined();
  return f;
}

const run = { slice: async <T>(fn: () => T) => fn(), check: () => {} };

describe('the frame and the font scope', () => {
  it('names the scope in its key: none is the key of today, two scopes two keys', () => {
    const s = crowded();
    expect(frameKey(s, 0, undefined)).toBe(frameKey(s, 0));
    expect(frameKey(s, 0, '')).toBe(frameKey(s, 0));
    expect(frameKey(s, 0, 'A')).not.toBe(frameKey(s, 0));
    expect(frameKey(s, 0, 'A')).not.toBe(frameKey(s, 0, 'B'));
    expect(frameKey(s, 0, 'A')).toBe(frameKey(s, 0, 'A'));
    expect(frameUnit(s, { fontScope: 'A' }).key).toBe(frameKey(s, 0, 'A'));
    expect(underFrame(s, 0, 'A').key).toBe(frameKey(s, 0, 'A'));
    expect(underFrame(s, 0).key).toBe(frameKey(s, 0));
  });

  it("draws every object of the frame inside the deck's scope", async () => {
    vi.stubGlobal('OffscreenCanvas', EnvCanvas);
    const r = new FontResolver(undefined);
    r.loaded({ family: 'Foo', internal: 'oFOO', scope: 'A' });
    installFontEnv(r);
    EnvCanvas.envs = [];
    const s = crowded();
    const key = frameKey(s, 0, 'A');
    expect(await makeFrame(s, key, run, { fontScope: 'A' })).toBeDefined();
    expect(EnvCanvas.envs.length).toBeGreaterThan(0);
    expect(EnvCanvas.envs.every((e) => e === r.scoped('A'))).toBe(true);
    expect(currentFontEnv()).toBe(r);
  });
});
