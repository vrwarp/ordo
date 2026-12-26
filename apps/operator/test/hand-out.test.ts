import { describe, expect, it } from 'vitest';
import { familiesOf, readDeckJson, swapIds } from '../src/decks/deckFile.ts';
import { pptxParts } from '../src/decks/pptxExport.ts';
import { xmlText } from '../src/decks/pptxFile.ts';
import { readZip, writeZip } from '../src/lib/zip.ts';

describe('a ZIP written and read here', () => {
  it('gives every file back, whatever its name and size', async () => {
    const big = new Uint8Array(300_000).map((_, i) => i % 251);
    const zip = await writeZip(
      [
        { name: 'deck.json', data: '{"a":1}' },
        { name: 'files/día.bin', data: new Blob([big]) },
        { name: 'empty', data: '' },
      ],
      'application/zip',
    );
    const back = await readZip(zip);
    expect([...back.keys()]).toEqual(['deck.json', 'files/día.bin', 'empty']);
    expect(await back.get('deck.json')!.text()).toBe('{"a":1}');
    expect(new Uint8Array(await back.get('files/día.bin')!.arrayBuffer())).toEqual(big);
    expect(back.get('empty')!.size).toBe(0);
  });

  it('refuses files that share bytes, which would unpack a small file into a huge one', async () => {
    const zip = new Uint8Array(
      await (
        await writeZip(
          [
            { name: 'a', data: 'x'.repeat(100) },
            { name: 'b', data: 'x'.repeat(100) },
          ],
          '',
        )
      ).arrayBuffer(),
    );
    // The second entry of the directory points at the first file.
    const v = new DataView(zip.buffer);
    const dir = v.getUint32(zip.length - 6, true);
    v.setUint32(dir + 47 + 42, 0, true);
    await expect(readZip(new Blob([zip]))).rejects.toThrow(/not a deck file/);
  });

  it('refuses what it did not write, and offsets that point outside the file', async () => {
    await expect(readZip(new Blob(['not a zip at all, only some words']))).rejects.toThrow(/not a deck file/);
    await expect(readZip(new Blob([]))).rejects.toThrow(/not a deck file/);
    const good = new Uint8Array(await (await writeZip([{ name: 'a', data: 'hello' }], '')).arrayBuffer());
    for (let i = 0; i < good.length; i++) {
      const bad = good.slice();
      bad[i] = 0xff;
      // Any one damaged byte: read as something else, or refused, and never a crash of another kind.
      await readZip(new Blob([bad])).catch((e: Error) => expect(e.message).toMatch(/not a deck file/));
    }
  });
});

describe('the PowerPoint file', () => {
  it('has a part for every slide, and notes only where there are some', () => {
    const picture = new Blob(['x']);
    const names = pptxParts('T', [
      { picture, words: 'One', notes: '' },
      { picture, words: 'Two', notes: 'Say <this> & that' },
    ]).map((f) => f.name);
    expect(names).toContain('ppt/slides/slide2.xml');
    expect(names).toContain('ppt/notesSlides/notesSlide2.xml');
    expect(names).not.toContain('ppt/notesSlides/notesSlide1.xml');
    expect(new Set(names).size).toBe(names.length);
  });
  it('keeps the links of the notes', () => {
    const parts = pptxParts('T', [
      {
        picture: new Blob(['x']),
        words: '',
        notes: 'See **the** [Calendar](https://a.org/?a=1&b=2)\n\nor https://b.org/.',
      },
    ]);
    const part = (n: string) => String(parts.find((f) => f.name.endsWith(n))!.data);
    const rels = part('_rels/notesSlide1.xml.rels');
    expect(rels).toContain('Id="rIdL1"');
    expect(rels).toContain('Target="https://a.org/?a=1&amp;b=2" TargetMode="External"');
    expect(rels).toContain('Target="https://b.org/" TargetMode="External"');
    const xml = part('notesSlides/notesSlide1.xml');
    expect(xml).toContain('<a:hlinkClick r:id="rIdL1"/></a:rPr><a:t>Calendar</a:t></a:r></a:p><a:p></a:p>');
    expect(xml.replace(/<\/a:p>/g, '|').replace(/<[^>]+>/g, '')).toContain(
      'See the Calendar||or https://b.org/.|',
    );
  });
  it('writes text XML can hold', () => {
    expect(xmlText('a <b> & "c"\u0007\ud800 😀')).toBe('a &lt;b&gt; &amp; &quot;c&quot; 😀');
  });
});

describe('a deck file', () => {
  it('finds the fonts and gives media their new ids everywhere', () => {
    const v = { objects: [{ mediaId: 'm1', style: { fontFamily: 'Lora' } }], bg: 'm1', text: 'm1 stays' };
    expect(familiesOf([{ slides: [v] }] as never)).toEqual(new Set(['Lora']));
    expect(swapIds(v, new Map([['m1', 'n1']]))).toEqual({
      objects: [{ mediaId: 'n1', style: { fontFamily: 'Lora' } }],
      bg: 'n1',
      text: 'm1 stays',
    });
  });
  it('reads a damaged or foreign description without trusting it', () => {
    expect(() => readDeckJson('nope')).toThrow(/isn’t a valid ordo deck file/);
    expect(() => readDeckJson('null')).toThrow(/isn’t a valid ordo deck file/);
    expect(() => readDeckJson('{"format":"ordo-deck","version":2,"sections":[]}')).toThrow(
      /newer version of ordo/,
    );
    const d = readDeckJson(
      JSON.stringify({
        format: 'ordo-deck',
        version: 1,
        title: 7,
        sections: [],
        media: [null, 'x', { id: 'a' }, { id: 'a', file: 'f', fileName: 'f.png' }],
        fonts: [{ family: 'Lora', file: 'f', fileName: 'f.ttf', weight: '700' }],
      }),
    );
    expect(d.title).toBe('Untitled deck');
    expect(d.media).toHaveLength(1);
    expect(d.fonts).toEqual([]);
  });
});
