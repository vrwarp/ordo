import { describe, expect, it } from 'vitest';
import {
  type Cue,
  DEFAULT_GENERAL,
  DEFAULT_LOOKS,
  DEFAULT_LYRIC_STYLE,
  FAILED_SLIDE_REASON,
  localDigest,
  PENDING_SLIDE_REASON,
  type ResolvedPlaylist,
  resolvePlaylist,
} from '@ordo/domain';
import {
  BANNER_GROUPS,
  bannerGroup,
  bannerTitle,
  degradedKey,
  summarizeDegraded,
} from '../src/lib/degraded.ts';

const cues = [
  { index: 0, itemId: 'i', itemIndex: 0, kind: 'slide', label: 'Amazing grace', sectionLabel: 'Verse 1' },
  { index: 1, itemId: 'i', itemIndex: 0, kind: 'slide', label: 'How sweet' },
] as Cue[];
const resolved = (degraded?: ResolvedPlaylist['degraded']) =>
  ({ manifestId: 'm1', degraded }) as ResolvedPlaylist;

describe('degraded summary', () => {
  it('is empty when nothing was quarantined', () => {
    expect(summarizeDegraded(resolved(), cues)).toEqual({ service: [], cues: [], counts: {} });
    expect(degradedKey(resolved())).toBe('');
    expect(degradedKey(undefined)).toBe('');
  });

  it('separates service warnings from slides, collapses duplicates, labels cues', () => {
    const r = resolved([
      { cueIndex: 1, reason: 'bad box' },
      { cueIndex: -1, reason: 'cached copy from 09:12 UTC' },
      { cueIndex: -1, reason: 'cached copy from 09:12 UTC' },
      { cueIndex: 0, reason: 'bad text' },
      { cueIndex: 9, reason: 'unknown cue' },
    ]);
    const s = summarizeDegraded(r, cues);
    expect(s.service).toEqual(['cached copy from 09:12 UTC']);
    expect(s.cues.map((c) => c.label)).toEqual(['Verse 1: Amazing grace', 'How sweet', 'slide 10']);
    // The same lines after something else was taken into the service are the same warning.
    expect(degradedKey(r)).not.toBe('');
    expect(degradedKey({ ...r, manifestId: 'm2' })).toBe(degradedKey(r));
  });

  it('tells an empty slide from one waiting for its media or for LibreOffice (design/27 §5, §8)', () => {
    const r = resolved([
      { cueIndex: 0, reason: '"Deck" Verse slide 2 is invalid (objects.0.box: Required); shown empty' },
      {
        cueIndex: 1,
        reason:
          '"Announcements – slide 1 video" (slide video) is still processing; showing its poster. Go live again once it is ready.',
      },
      { cueIndex: 1, reason: '"Loop" (slide background) failed; the slide shows without it' },
      { cueIndex: 0, reason: PENDING_SLIDE_REASON },
      { cueIndex: 1, reason: FAILED_SLIDE_REASON },
      { cueIndex: 0, reason: '"Deck" is damaged (title: Required); its settings were reset' },
    ]);
    expect(summarizeDegraded(r, cues).cues.map((c) => c.kind)).toEqual([
      'empty',
      'drawing',
      'other',
      'media',
      'media',
      'drawing',
    ]);
  });

  it('every slide reason goLive writes for an imported deck has its kind', () => {
    const slide = (id: string, over: Record<string, unknown> = {}) => ({
      id,
      objects: [
        {
          id: `${id}-o`,
          type: 'image',
          box: { x: 0, y: 0, w: 10, h: 10, rotation: 0 },
          mediaId: 'poster',
          fit: 'contain',
          opacity: 1,
          radius: 0,
          ...(id === 'a' ? { play: { mediaId: 'clip' } } : {}),
        },
      ],
      pptx: { fileId: 'deck', index: 0, class: 'native', version: 1 },
      ...over,
    });
    const file = { hash: 'a'.repeat(64), bytes: 1, mime: 'image/png', path: 'p' };
    const m = (id: string, kind: string, state: string) => ({
      id,
      rev: 1,
      name: id,
      tags: [],
      kind,
      original: file,
      ...(state === 'ready' ? { delivery: file } : {}),
      state,
      loop: false,
      isBackground: false,
    });
    const media: Record<string, unknown> = {
      poster: m('poster', 'image', 'ready'),
      clip: m('clip', 'video', 'processing'),
      bg: m('bg', 'video', 'failed'),
    };
    const p = {
      id: 'd',
      rev: 1,
      title: 'Deck',
      kind: 'slides',
      meta: { tags: [] },
      sections: [
        {
          id: 's',
          label: 'S',
          short: 'S',
          slides: [
            slide('a'),
            slide('b', { backgroundMediaId: 'bg' }),
            slide('c', { pptx: { fileId: 'deck', index: 2, class: 'hybrid', version: 1, pending: true } }),
            { id: 'x', objects: [{ id: 'bad', type: 'image' }] },
          ],
        },
      ],
      arrangements: [],
      archived: false,
    };
    const r = resolvePlaylist(
      {
        playlist: {
          id: 'pl',
          rev: 1,
          name: 'Sunday',
          items: [{ id: 'i', kind: 'presentation', presentationId: 'd' }],
        },
        presentation: () => p,
        media: (id) => media[id] as never,
        fonts: () => [],
        looks: DEFAULT_LOOKS,
        general: DEFAULT_GENERAL,
      },
      'pl',
      { digest: localDigest },
    );
    const kinds = summarizeDegraded(r, []).cues.map((c) => [c.cueIndex, c.kind]);
    expect(kinds).toEqual(
      expect.arrayContaining([
        [0, 'media'],
        [1, 'media'],
        [2, 'drawing'],
        [3, 'empty'],
      ]),
    );
    expect(kinds.every(([, k]) => k !== 'other')).toBe(true);
  });

  it('caps the cue list for display', () => {
    const r = resolved(Array.from({ length: 50 }, (_, i) => ({ cueIndex: i, reason: 'x' })));
    const s = summarizeDegraded(r, [], 20);
    expect(s.cues).toHaveLength(20);
    // The title counts them all.
    expect(s.counts).toEqual({ other: 50 });
  });

  it('shows the W33 line of a pre-rendered slide without its picture in the banner, critical and never blocking (design/29 §3)', () => {
    // a heavy slide kept whole, no picture row on the hub: the switch on, the service still goes live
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
    const r = resolvePlaylist(
      {
        playlist: {
          id: 'pl',
          rev: 1,
          name: 'Sunday',
          items: [{ id: 'i', kind: 'presentation', presentationId: 'd' }],
        },
        presentation: () => p,
        media: () => undefined,
        fonts: () => [],
        looks: DEFAULT_LOOKS,
        general: DEFAULT_GENERAL,
        file: (x) => (x === h('1') ? file(x) : undefined),
        slideHead: () => ({ v: 1, pages: [], count: 300 }),
        prerenders: () => [],
        prerenderKeys: () => [h('2')],
      },
      'pl',
      { digest: localDigest, prerenderOn: true },
    );
    const rows = summarizeDegraded(r, []).cues;
    expect(rows.map((c) => [c.cueIndex, c.kind])).toEqual([[0, 'picture']]);
    expect(rows[0]!.reason).toMatch(/^1 slide of "Synthetic heavy deck" has no image yet\./);
    // the banner shows it: every row is in one of the banner's groups
    expect(rows.every((c) => (BANNER_GROUPS as readonly string[]).includes(c.group))).toBe(true);
    expect(rows[0]!.group).toBe('other');
    // and with the switch off there is no line at all (what the hub of before tells)
    const off = resolvePlaylist(
      {
        playlist: {
          id: 'pl',
          rev: 1,
          name: 'Sunday',
          items: [{ id: 'i', kind: 'presentation', presentationId: 'd' }],
        },
        presentation: () => p,
        media: () => undefined,
        fonts: () => [],
        looks: DEFAULT_LOOKS,
        general: DEFAULT_GENERAL,
        file: (x) => (x === h('1') ? file(x) : undefined),
        slideHead: () => ({ v: 1, pages: [], count: 300 }),
        prerenders: () => [],
        prerenderKeys: () => [h('2')],
      },
      'pl',
      { digest: localDigest, prerenderOn: false },
    );
    expect(summarizeDegraded(off, []).cues).toEqual([]);
  });

  it('gives every kind goLive writes a banner group, so no line is left out', () => {
    for (const k of ['empty', 'media', 'drawing', 'picture', 'slideFile', 'other'] as const)
      expect(BANNER_GROUPS, k).toContain(bannerGroup(k));
    expect(bannerGroup('slideFile')).toBe('other');
  });

  it('titles the other group without a count: one W33 row may stand for many slides', () => {
    const r = resolved([
      {
        cueIndex: 0,
        reason:
          '12 slides of "Deck" have no picture yet. In this service the screens draw them themselves, so they may appear a moment late.',
      },
    ]);
    const s = summarizeDegraded(r, cues);
    expect(s.cues).toHaveLength(1);
    expect(s.cues[0]!.group).toBe('other');
    expect(bannerTitle('other', 1)).toBe('Went live with a warning:');
    expect(bannerTitle('other', 5)).toBe('Went live with a warning:');
    expect(bannerTitle('other', 5)).not.toMatch(/\d|slide/i);
    // the other groups keep their counts
    expect(bannerTitle('media', 2)).toBe('2 slides went live without media that is not ready:');
    expect(bannerTitle('empty', 1)).toBe(
      'One slide could not be shown and was replaced with an empty slide:',
    );
    expect(bannerTitle('drawing', 3)).toBe('3 slides from PowerPoint are not fully drawn yet:');
  });
});
