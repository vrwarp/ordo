/**
 * The QR code of an invitation (packages/client/src/qr.ts) against the matrices of another encoder: the npm package `qrcode`, version
 * 1.5.4, which is not a dependency. When these were taken, both gave the same matrix for 4,000 random texts of 1 to 200
 * bytes, with each mask given and with the mask each chose itself, and a decoder (`jsqr`) read the text back.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { QR_MAX_BYTES, QR_QUIET, qrMatrix, qrPath } from '@ordo/client/qr.ts';

const rows = (m: boolean[][]) => m.map((r) => r.map((v) => (v ? '1' : '0')).join(''));
const hex = (m: boolean[][]) =>
  rows(m)
    .map((r) => BigInt(`0b${r}`).toString(16))
    .join(' ');
const sum = (m: boolean[][]) => createHash('sha256').update(rows(m).join('\n')).digest('hex').slice(0, 16);

const LINK = 'https://decks.example.org/#/join/q7Zc0vN3bT1xYk9LwPz5RfHs8JmUeA2DgCo4Xi6Vn_0';
/** Each row of the code as a hexadecimal number. */
const ORDO =
  '1fc67f 104a41 17515d 175c5d 17535d 105141 1fd57f 1b00 17cd7c 1d0127 1eda92 9243f 5f293 13cd 1fcd66 1057cc 175922 175128 175298 104834 1fd696';
const LINKS =
  '1fcbe4ab7f 1040f44241 1753f0f25d 175dbd1d5d 1757fb295d 105b495b41 1fd555557f 114ff300 17c4931f7c 193ee640ae ad17943cb 51be3e441 13d4e20ed3 171f12a922 cf074c63b 112343a533 14c5a7f565 123079edae 2da4c16f3 1da9d7c6e1 570da1cdc c9acf240a 165c6997f9 11989ca4f1 1bf7127ef7 1000e703ec 12ecfc5247 132a63f1b9 14fdec5ff6 1033311b 1fce658557 1059d3c518 1755a707f5 1759f179dd 1751c40703 104e179351 1fd6985c1b';
/** The longest text of each version, 1 to 10, and what its code is. */
const FULL: [number, string][] = [
  [14, 'affefc0c2340feee'],
  [26, 'ed41d977521b357c'],
  [42, 'f768f554b2a12376'],
  [62, '8a0e432f8378f17e'],
  [84, 'ac04d0a3b85a4ba7'],
  [106, '9791920a877747bd'],
  [122, '56988e9767853f15'],
  [152, '6bdb5e62791c6d44'],
  [180, '64a60f1c8dec5701'],
  [213, '941d001e9c022879'],
];
const MASKS = [
  '28a10f2548b7fa61',
  'e26855cfc4513031',
  '27d933b4814a9add',
  'b7cee6626f94bfe7',
  '646a8e6c82c47669',
  'f1303155dfe1a3a3',
  'f8c3c9ea22a71889',
  '477bd60b1cb509f2',
];

describe('the QR code', () => {
  it('is the other encoder’s, module for module', () => {
    expect(hex(qrMatrix('ordo'))).toBe(ORDO);
    expect(hex(qrMatrix(LINK))).toBe(LINKS);
  });

  it('at the longest text of every version, and one byte more takes the next', () => {
    const text = (n: number) => 'https://decks.example.org/#/join/'.repeat(9).slice(0, n);
    FULL.forEach(([bytes, is], i) => {
      const m = qrMatrix(text(bytes));
      expect(m.length).toBe(21 + 4 * i);
      expect(sum(m), `${bytes} bytes`).toBe(is);
      if (i < 9) expect(qrMatrix(text(bytes + 1)).length).toBe(25 + 4 * i);
    });
  });

  it('with each of the eight masks', () => {
    expect(MASKS.map((_, k) => sum(qrMatrix(LINK, k)))).toEqual(MASKS);
    expect(MASKS).toContain(sum(qrMatrix(LINK)));
  });

  it('counts bytes, not letters', () => {
    const m = qrMatrix('Grüß Gott, 歡迎');
    expect(m.length).toBe(25);
    expect(sum(m)).toBe('d03e2f7502e6e13d');
  });

  it('refuses a text it cannot hold rather than draw a code nobody can read', () => {
    expect(QR_MAX_BYTES).toBe(213);
    expect(() => qrMatrix('x'.repeat(214))).toThrow(RangeError);
    expect(() => qrMatrix('ü'.repeat(107))).toThrow(RangeError);
  });

  it('is drawn whole, inside a light border of four modules', () => {
    const m = qrMatrix(LINK);
    const drawn = m.map((r) => r.map(() => false));
    for (const [, x, y, w] of qrPath(m).matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g))
      for (let i = 0; i < Number(w); i++) drawn[Number(y) - QR_QUIET]![Number(x) - QR_QUIET + i] = true;
    expect(QR_QUIET).toBe(4);
    expect(drawn).toEqual(m);
  });
});
