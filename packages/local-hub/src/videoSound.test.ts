import { describe, expect, it } from 'vitest';
import { videoHasSound } from './videoSound.ts';

const box = (type: string, ...body: (string | number[])[]): string => {
  const b = body.map((x) => (typeof x === 'string' ? x : String.fromCharCode(...x))).join('');
  const n = b.length + 8;
  return String.fromCharCode(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255) + type + b;
};
const file = (s: string) => new Blob([Uint8Array.from(s, (c) => c.charCodeAt(0))]);
const track = (kind: string) => box('trak', box('hdlr', [0, 0, 0, 0, 0, 0, 0, 0], kind));

describe('whether a video has sound', () => {
  it('reads the tracks of an MP4, wherever its moov is', async () => {
    const data = box('mdat', 'hdlr12345678soun');
    const both = box('moov', track('vide'), track('soun'));
    expect(await videoHasSound(file(box('ftyp', 'isom') + both + data))).toBe(true);
    expect(await videoHasSound(file(box('ftyp', 'isom') + data + both))).toBe(true);
    // Words in the picture data say nothing.
    expect(await videoHasSound(file(box('ftyp', 'isom') + data + box('moov', track('vide'))))).toBe(false);
  });
  it('reads the codecs of a WebM', async () => {
    const ebml = '\x1a\x45\xdf\xa3';
    expect(await videoHasSound(file(`${ebml}..V_VP9..A_OPUS..`))).toBe(true);
    expect(await videoHasSound(file(`${ebml}..V_VP9..`))).toBe(false);
  });
  it('takes a file it cannot read for a silent one', async () => {
    expect(await videoHasSound(file(''))).toBe(false);
    expect(await videoHasSound(file('\0\0\0\0'))).toBe(false);
    expect(await videoHasSound(file('\0\0\0\x02abcdefgh'))).toBe(false);
  });
});
