import { readFileSync } from 'node:fs';
import {
  DEFAULT_GENERAL,
  DEFAULT_LOOKS,
  DEFAULT_LYRIC_STYLE,
  localDigest,
  resolvePlaylist,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { localResolveCaps } from '../src/core/localResolve.ts';

/*
 * Guidance 67 C4: the operator PC's own resolve (offline Go live, the offline check, the offline file list) keeps no
 * pictures and writes no W33 line, whatever the build's PRERENDER_ON says: it has no picture rows of its own.
 */

const h = (c: string) => c.repeat(64);
const file = (x: string) => ({ hash: x, bytes: 10, mime: 'application/json', path: `media/${x}` });
const standIn = {
  id: 'heavy',
  objects: [
    {
      id: 'lyric',
      type: 'text',
      box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
      text: 'Words',
      style: DEFAULT_LYRIC_STYLE,
    },
  ],
  lyricObjectId: 'lyric',
  prerender: { why: ['count'], file: { ref: h('1'), bytes: 500 }, live: ['lyric'] },
};
const p = {
  id: 'd',
  rev: 1,
  title: 'Synthetic heavy deck',
  kind: 'slides',
  meta: { tags: [] },
  sections: [{ id: 's', label: 'S', short: 'S', slides: [standIn] }],
  arrangements: [],
  archived: false,
};

describe('the operator PC resolves without pictures (guidance 67 C4)', () => {
  it('asks for no picture rows, no key set and no W33 line, independent of the build switch', () => {
    expect(localResolveCaps()).toEqual({ prerenderOn: false, pictures: false });
  });

  it('offline resolve gives no W33, no rows and no key set even when inputs offer them', () => {
    const r = resolvePlaylist(
      {
        playlist: {
          id: 'pl',
          rev: 1,
          name: 'Sunday',
          items: [{ id: 'i', kind: 'presentation', presentationId: 'd' }],
        },
        presentation: () => p as never,
        media: () => undefined,
        fonts: () => [],
        looks: DEFAULT_LOOKS,
        general: DEFAULT_GENERAL,
        // a file index and rows given on purpose: the options alone must keep them out
        file: (x) => (x === h('1') || x === h('3') ? file(x) : undefined),
        slideHead: () => ({ v: 1, pages: [], count: 300 }),
        prerenders: () => [{ slideId: 'heavy', key: h('2'), size: 1920, file: file(h('3')) }],
        prerenderKeys: () => [h('2')],
      },
      'pl',
      { digest: localDigest, ...localResolveCaps() },
    );
    expect(r.degraded).toBeUndefined();
    expect(r.prerenders ?? []).toEqual([]);
    expect(r.prerenderKeys ?? []).toEqual([]);
    // the slide's head is still listed
    expect(r.files.map((f) => f.hash)).toContain(h('1'));
  });

  it('the engine resolves through it', () => {
    const src = readFileSync(new URL('../src/core/engine.ts', import.meta.url), 'utf8');
    const at = src.indexOf('private resolveLocal(');
    expect(at).toBeGreaterThan(0);
    expect(src.slice(at, at + 1500)).toContain('...localResolveCaps()');
  });
});
