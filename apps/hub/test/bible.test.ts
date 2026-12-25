import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BIBLE_BOOKS, parseBibleRef, readTypedRef } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { Bible, SHORT_BOOKS } from '../src/bible.ts';
import { webProtestant } from '../src/webProtestant.ts';

function setup(answers: (url: string) => { status?: number; body?: unknown }) {
  const kept = new Map<string, unknown>();
  const calls: { url: string; headers?: Record<string, string> }[] = [];
  const store = {
    getInternal: <T>(k: string) => kept.get(k) as T | undefined,
    putInternal: (k: string, v: unknown) => void kept.set(k, v),
  };
  let now = 0;
  const bible = new Bible(
    store,
    async (url, init) => {
      calls.push({ url, headers: init.headers });
      const a = answers(url);
      return new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200 });
    },
    () => now,
  );
  return { bible, calls, pass: (ms: number) => (now += ms) };
}
const ref = (t: string) => parseBibleRef(t)!;

describe('Bible passages', () => {
  it('asks the ESV service with the key in its header, and keeps the answer for a while', async () => {
    const { bible, calls, pass } = setup(() => ({
      body: { passages: ['[16] Words one. [17] Words two.\n\n'] },
    }));
    await expect(bible.passage('ESV', ref('Jn 3:16-17'))).rejects.toMatchObject({ code: 'bible_key' });
    bible.setKeys({ esv: ' secret ' });
    expect(bible.configured()).toEqual({ esv: true, apiBible: false });
    const p = await bible.passage('ESV', ref('Jn 3:16-17'));
    expect(p.reference).toBe('John 3:16–17');
    expect(p.verses.map((v) => v.text)).toEqual(['Words one.', 'Words two.']);
    expect(calls[0]!.headers).toEqual({ Authorization: 'Token secret' });
    expect(calls[0]!.url).toContain('q=John+3%3A16-17');
    expect(calls[0]!.url).not.toContain('secret');
    await bible.passage('ESV', ref('John 3:16-17'));
    expect(calls).toHaveLength(1);
    pass(14 * 86_400_000);
    await bible.passage('ESV', ref('John 3:16-17'));
    expect(calls).toHaveLength(2);
  });

  it('finds the church’s translations at API.Bible, reads a passage and reports its use', async () => {
    const { bible, calls } = setup((url) => {
      if (url.includes('/bibles?'))
        return {
          body: {
            data: [
              { id: 'uk-1', name: 'New International Version - UK' },
              { id: 'niv-1', name: 'New International Version' },
              { id: 'nirv-1', name: "New International Reader's Version" },
              { id: '../x', name: 'New Living Translation' },
            ],
          },
        };
      return { body: { data: { content: '[1] A. [2] B.', copyright: 'C' }, meta: { fumsToken: 'tok' } } };
    });
    bible.setKeys({ apiBible: 'k' });
    expect((await bible.translations()).translations.map((t) => t.id)).toEqual([
      'NIV',
      'NIrV',
      'web-protestant',
    ]);
    const p = await bible.passage('NIV', ref('Psalm 23'));
    expect(p).toMatchObject({ copyright: 'C', provider: 'api.bible' });
    expect(p.verses).toHaveLength(2);
    expect(calls.some((c) => c.url.includes('/bibles/niv-1/chapters/PSA.23?'))).toBe(true);
    const report = calls.find((c) => c.url.startsWith('https://fums.api.bible/'))!;
    expect(report.url).toContain('t=tok');
    expect(report.headers).toBeUndefined();
    await expect(bible.passage('NLT', ref('Psalm 23'))).rejects.toMatchObject({ code: 'bible_none' });
  });

  it('answers from the World English Bible with no key and no internet', async () => {
    const { bible, calls } = setup(() => ({ status: 500 }));
    expect((await bible.translations()).translations).toEqual([
      { id: 'web-protestant', name: 'World English Bible, Protestant edition', by: 'ordo' },
    ]);
    expect(bible.configured()).toEqual({ esv: false, apiBible: false });
    expect((await bible.credits()).credits).toEqual([]);
    const p = await bible.passage('web-protestant', ref('John 3:16'));
    expect(p).toMatchObject({ reference: 'John 3:16', provider: 'ordo' });
    expect(p.verses[0]!.text).toMatch(/^For God so loved the world/);
    const parts = readTypedRef('heb 11:8-10, 17-19')!.parts;
    const q = await bible.passage('web-protestant', parts);
    expect(q.reference).toBe('Hebrews 11:8–10, 17–19');
    expect(q.verses.map((v) => v.verse)).toEqual([8, 9, 10, 17, 18, 19]);
    // Acts 8:37 has no words in this Bible; a verse past the chapter's end is not there either.
    expect((await bible.passage('web-protestant', ref('Acts 8:36-38'))).verses.map((v) => v.verse)).toEqual([
      36, 38,
    ]);
    await expect(bible.passage('web-protestant', ref('John 3:99'))).rejects.toMatchObject({
      code: 'bible_none',
    });
    expect(calls).toHaveLength(0);
  });

  it('looks up the parts of a passage one by one, with the paragraph starts', async () => {
    const { bible, calls } = setup((url) => ({
      body: { passages: [url.includes('26') ? '[26] A. [27] B. [28] C. [29] D.' : '[34] E.'] },
    }));
    bible.setKeys({ esv: 'k' });
    const p = await bible.passage('ESV', readTypedRef('luke 1:26-29, 34')!.parts);
    expect(calls).toHaveLength(2);
    expect(p.reference).toBe('Luke 1:26–29, 34');
    const starts = webProtestant().paragraphs.LUK!['1']!;
    expect(p.verses.map((v) => v.para === 2)).toEqual([26, 27, 28, 29, 34].map((v) => starts.includes(v)));
    await expect(bible.passage('ESV', readTypedRef('Jude 1:1-8, 10-20')!.parts)).rejects.toMatchObject({
      code: 'bible_long',
    });
  });

  it('comes with the whole World English Bible, unchanged', () => {
    const file = readFileSync(new URL('../assets/bible/web-protestant.json', import.meta.url));
    // The script's output for the source of its date (tools/bible); a new text is a new hash, never an edit.
    expect(createHash('sha256').update(file).digest('hex')).toBe(
      '372f5c4607723cad003b3ada8da3b887217c603bbdc499bebfca470dc0f4532b',
    );
    const t = webProtestant();
    expect(Object.keys(t.books)).toEqual(BIBLE_BOOKS.map((b) => b.id));
    for (const b of BIBLE_BOOKS) {
      const chapters = t.books[b.id]!;
      expect(chapters, b.name).toHaveLength(b.chapters);
      // Verse numbers differ by a few between Bibles.
      expect(Math.abs(chapters.flat().length - b.verses), b.name).toBeLessThan(3);
      expect(chapters.flat().join(' ')).not.toMatch(/[\\|<>]/);
    }
    expect(
      Object.values(t.books)
        .flat(2)
        .filter((v) => !v),
    ).toHaveLength(5);
  });

  it('never keeps more than 500 verses of a translation', async () => {
    let n = 0;
    const { bible, calls } = setup(() => ({
      body: { passages: [Array.from({ length: 150 }, (_, i) => `[${i + 1}] w`).join(' ')] },
      n: n++,
    }));
    bible.setKeys({ esv: 'k' });
    for (const c of [1, 2, 3, 4]) await bible.passage('ESV', ref(`Psalm ${c}`));
    await bible.passage('ESV', ref('Psalm 4'));
    expect(calls).toHaveLength(4);
    await bible.passage('ESV', ref('Psalm 1'));
    expect(calls).toHaveLength(5);
  });

  it('asks for and keeps at most half of a book of the ESV', async () => {
    for (const b of BIBLE_BOOKS.filter((x) => x.chapters <= 6)) {
      expect(SHORT_BOOKS[b.id], b.name).toHaveLength(b.chapters);
      expect(
        SHORT_BOOKS[b.id]!.reduce((a, n) => a + n, 0),
        b.name,
      ).toBe(b.verses);
    }
    const { bible, calls } = setup((url) => {
      const c = Number(/Ruth\+(\d)/.exec(url)?.[1] ?? 1);
      const n = SHORT_BOOKS.RUT![c - 1]!;
      return { body: { passages: [Array.from({ length: n }, (_, i) => `[${i + 1}] w`).join(' ')] } };
    });
    bible.setKeys({ esv: 'k' });
    for (const t of ['Ruth 1-3', 'Ruth 1-2', 'Jude 1', 'Jude 1-13', 'Haggai 2'])
      await expect(bible.passage('ESV', ref(t)), t).rejects.toMatchObject({ code: 'bible_long' });
    expect(calls).toHaveLength(0);
    // Two chapters looked up one after the other are over half together: only the later one is kept.
    await bible.passage('ESV', ref('Ruth 1'));
    await bible.passage('ESV', ref('Ruth 2'));
    await bible.passage('ESV', ref('Ruth 2'));
    expect(calls).toHaveLength(2);
    await bible.passage('ESV', ref('Ruth 1'));
    expect(calls).toHaveLength(3);
  });

  it('gives the copyright notices of the services that have a key, and no others', async () => {
    const { bible, calls } = setup((url) =>
      url.includes('/bibles?')
        ? { body: { data: [{ id: 'niv-1', name: 'New International Version' }] } }
        : { body: { data: { copyright: 'Line one\nLine two' } } },
    );
    expect(await bible.credits()).toEqual({ credits: [] });
    expect(calls).toHaveLength(0);
    bible.setKeys({ esv: 'k' });
    const esv = await bible.credits();
    expect(esv.credits.map((c) => c.id)).toEqual(['ESV']);
    expect(esv.credits[0]!.notice.join(' ')).toMatch(
      /Used by permission\. All rights reserved\..*one half of any book/,
    );
    expect(calls).toHaveLength(0);
    bible.setKeys({ esv: null, apiBible: 'k' });
    const niv = {
      id: 'NIV',
      name: 'New International Version',
      by: 'apiBible',
      notice: ['Line one', 'Line two'],
    };
    expect(await bible.credits()).toEqual({ credits: [niv] });
    await bible.credits();
    expect(calls).toHaveLength(2);
  });

  it('still gives the ESV notice when API.Bible does not answer', async () => {
    const { bible } = setup(() => ({ status: 500 }));
    bible.setKeys({ esv: 'k', apiBible: 'k' });
    const r = await bible.credits();
    expect(r.credits.map((c) => c.id)).toEqual(['ESV']);
    expect(r.problem).toMatch(/API\.Bible/);
  });

  it('says plainly what went wrong, without the key', async () => {
    const { bible } = setup(() => ({ status: 401 }));
    bible.setKeys({ esv: 'topsecret' });
    const e = (await bible.passage('ESV', ref('John 1:1')).catch((x: unknown) => x)) as Error;
    expect(e.message).toMatch(/did not accept/);
    expect(JSON.stringify(e) + e.message).not.toContain('topsecret');
  });
});
