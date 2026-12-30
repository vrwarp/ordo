import { describe, expect, it } from 'vitest';
import { emojiFont } from '../src/fonts/emoji.ts';

const tables = (f: Buffer) =>
  Array.from({ length: f.readUInt16BE(4) }, (_, i) => f.toString('latin1', 12 + i * 16, 16 + i * 16));

describe('the emoji font of a slide', () => {
  it('has the emoji asked for alone, and their colours', async () => {
    const one = await emojiFont('🥳');
    expect(tables(one)).toEqual(expect.arrayContaining(['COLR', 'CPAL', 'glyf', 'cmap']));
    expect(one.length).toBeLessThan(5_000);
    const more = await emojiFont('🥳🎉🙏');
    expect(more.length).toBeGreaterThan(one.length);
    expect(more.length).toBeLessThan(15_000);
    expect(await emojiFont('🥳')).toEqual(one);
  });

  it('has what characters make together', async () => {
    const flag = await emojiFont('🇺🇸');
    expect(tables(flag)).toEqual(expect.arrayContaining(['COLR', 'GSUB']));
  });

  it('is a font also where it has none of them', async () => {
    expect(tables(await emojiFont('a'))).toContain('cmap');
  });
});
