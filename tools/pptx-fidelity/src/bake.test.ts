import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bakePicture, bakeSheet, bounded } from './bake.ts';
import { png } from './png.ts';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const dir = mkdtempSync(join(tmpdir(), 'ordo-fid-bake-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The size and first pixel of a PNG, decoded by ffmpeg. */
function look(file: string): { w: number; h: number; px: number[] } {
  const b = readFileSync(file);
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  const raw = spawnSync('ffmpeg', [
    '-loglevel',
    'error',
    '-i',
    file,
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-',
  ]);
  return { w, h, px: [...raw.stdout.subarray(0, 4)] };
}

describe.skipIf(!hasFfmpeg)('baked pictures in the native column', () => {
  const src = join(dir, 'red.png');
  writeFileSync(
    src,
    png(32, 16, () => [255, 0, 0, 255]),
  );

  it('recolours a picture at its own size', async () => {
    const out = join(dir, 'gray.png');
    await bakePicture(src, 'png', { w: 32, h: 16 }, { recolor: [{ kind: 'grayscale' }] }, undefined, out);
    expect(look(out)).toEqual({ w: 32, h: 16, px: [75, 75, 75, 255] });
  });

  it('tiles a fill over its box at 3840 px density', async () => {
    const out = join(dir, 'tile.png');
    const tile = { aspect: 0.5, w: 0.1, h: 0.2, x: 0, y: 0, flip: 'none' as const };
    await bakePicture(src, 'png', { w: 32, h: 16 }, { tile }, { w: 500, h: 0 }, out);
    expect(look(out)).toMatchObject({ w: 1000, h: 500, px: [255, 0, 0, 255] });
  });

  it('keeps sizes within the bake limits', () => {
    expect(bounded(20_000, 100).width).toBe(8_192);
    const b = bounded(8_000, 8_000);
    expect(b.width * b.height).toBeLessThanOrEqual(16 * 1024 * 1024);
  });
});

/** RGBA of a PNG decoded by ffmpeg. */
function pixels(file: string): Uint8Array {
  return new Uint8Array(
    spawnSync('ffmpeg', [
      '-loglevel',
      'error',
      '-i',
      file,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-',
    ]).stdout,
  );
}

describe.skipIf(!hasFfmpeg)('picture sheets in the native column (0.16.0 HD-3, --sheets)', () => {
  const red = join(dir, 'sheet-red.png');
  const blue = join(dir, 'sheet-blue.png');
  writeFileSync(
    red,
    png(8, 8, () => [255, 0, 0, 255]),
  );
  // Left half green, right half blue: a crop of its right half leaves blue.
  writeFileSync(
    blue,
    png(16, 8, (x) => (x < 8 ? [0, 255, 0, 255] : [0, 0, 255, 255])),
  );
  const source = async (part: string) =>
    part === 'r' ? { file: red, type: 'png' } : part === 'b' ? { file: blue, type: 'png' } : undefined;

  it('lays each cell, cropped, where the recipe puts it; transparent elsewhere', async () => {
    const out = join(dir, 'sheet.png');
    await bakeSheet(
      {
        w: 30,
        h: 10,
        layout: 'composite',
        cells: [
          { part: 'r', x: 0, y: 0, w: 10, h: 10 },
          { part: 'b', crop: { l: 0.5, t: 0, r: 0, b: 0 }, x: 20, y: 0, w: 10, h: 10 },
        ],
      },
      source,
      out,
    );
    const d = pixels(out);
    const at = (x: number, y: number) => [...d.subarray((y * 30 + x) * 4, (y * 30 + x) * 4 + 4)];
    expect(at(5, 5)).toEqual([255, 0, 0, 255]);
    expect(at(15, 5)[3]).toBe(0);
    expect(at(25, 5)).toEqual([0, 0, 255, 255]);
  });

  it('refuses a cell whose source is missing, or that pads its source', async () => {
    const out = join(dir, 'bad.png');
    const one = (part: string, crop?: { l: number; t: number; r: number; b: number }) =>
      bakeSheet(
        {
          w: 10,
          h: 10,
          layout: 'composite',
          cells: [{ part, x: 0, y: 0, w: 10, h: 10, ...(crop ? { crop } : {}) }],
        },
        source,
        out,
      );
    await expect(one('gone')).rejects.toThrow(/missing/);
    await expect(one('r', { l: -0.1, t: 0, r: 0, b: 0 })).rejects.toThrow(/pads/);
  });
});
