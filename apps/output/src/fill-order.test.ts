import type { ManifestFile } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { FILL_YIELD_MAX_MS, FILL_YIELD_MS, fillOrder, pictureRanks, quietWait } from './fill-order.ts';

const f = (hash: string, mime: string): ManifestFile => ({ hash, bytes: 1, mime });

describe('the fill order (guidance 63 step 2, T4)', () => {
  const font = f('F', 'font/woff2');
  const img = f('M', 'image/png');
  const vid = f('V', 'video/mp4');
  const pNear = f('P1', 'image/webp');
  const pFar = f('P9', 'image/webp');
  const pMid = f('P5', 'image/webp');

  it('fonts, media images and near pictures, other media, then far pictures nearest first', () => {
    const order = fillOrder([pFar, vid, pMid, img, pNear, font], {
      fonts: new Set(['F']),
      near: new Set(['P1']),
      pictures: new Map([
        ['P1', 1],
        ['P5', 5],
        ['P9', 9],
      ]),
    });
    expect(order.map((x) => x.hash)).toEqual(['F', 'M', 'P1', 'V', 'P5', 'P9']);
  });

  it('stable within a rank; no pictures: the order before B1 exactly (fonts, images, the rest)', () => {
    const files = [vid, f('A', 'audio/mpeg'), img, pFar, font, f('M2', 'image/jpeg')];
    const order = fillOrder(files, { fonts: new Set(['F']), near: new Set(), pictures: new Map() });
    const before = [...files].sort((a, b) => {
      const r = (x: ManifestFile) => (x.hash === 'F' ? 0 : x.mime.startsWith('image/') ? 1 : 2);
      return r(a) - r(b);
    });
    expect(order).toEqual(before);
    expect(order.map((x) => x.hash)).toEqual(['F', 'M', 'P9', 'M2', 'V', 'A']);
  });

  it('picture ranks: forward from the live cue, wrapping; a slide used twice takes the nearer; shared hashes are media', () => {
    const cues = [
      { presentationId: 'p', slideId: 'a' },
      { presentationId: 'p', slideId: 'b' },
      {},
      { presentationId: 'p', slideId: 'c' },
      { presentationId: 'p', slideId: 'd' },
      { presentationId: 'p', slideId: 'b' },
      { presentationId: 'p', slideId: 'e' },
    ];
    const row = (slideId: string, file: string, size = 1920) => ({
      presentationId: 'p',
      slideId,
      size,
      file,
    });
    const rows = [
      row('a', 'A'),
      row('b', 'B'),
      row('c', 'C'),
      row('d', 'D'),
      row('e', 'E'),
      row('e', 'E4', 3840),
    ];
    const r = pictureRanks(cues, 4, [...rows, row('c', 'MED')], new Set(['MED']), 1920);
    expect(Object.fromEntries(r.pictures)).toEqual({ D: 0, B: 1, E: 2, A: 3, C: 6 });
    expect([...r.near].sort()).toEqual(['A', 'B', 'D', 'E']);
    const idle = pictureRanks(cues, undefined, rows, new Set(), 1920);
    expect(Object.fromEntries(idle.pictures)).toEqual({ A: 0, B: 1, C: 3, D: 4, E: 6 });
    expect(idle.near.size).toBe(0);
  });
});

describe('the fill yields to live work (guidance 63 step 3, T7 pure part)', () => {
  it('waits while a live job draws and FILL_YIELD_MS after a GO, never more than FILL_YIELD_MAX_MS', () => {
    const q = (now: number, lastGoAt: number, liveBusy: boolean) =>
      quietWait({ now, waitingSince: 1000, lastGoAt, liveBusy });
    expect(FILL_YIELD_MS).toBe(400);
    expect(FILL_YIELD_MAX_MS).toBe(5000);
    expect(q(1000, Number.NEGATIVE_INFINITY, false)).toBe(0);
    expect(q(1000, 900, false)).toBe(300);
    expect(q(1300, 900, false)).toBe(0);
    expect(q(1000, Number.NEGATIVE_INFINITY, true)).toBe(5000);
    // GOs every 300 ms and live jobs all along: the download still starts 5 s after it began waiting
    expect(q(5900, 5800, true)).toBe(100);
    expect(q(6000, 5800, true)).toBe(0);
    expect(q(5950, 5900, false)).toBe(50);
  });
});
