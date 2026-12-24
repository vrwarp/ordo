import { parseBibleRef } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { Bible } from '../src/bible.ts';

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
    expect((await bible.translations()).translations.map((t) => t.id)).toEqual(['NIV', 'NIrV']);
    const p = await bible.passage('NIV', ref('Psalm 23'));
    expect(p).toMatchObject({ copyright: 'C', provider: 'api.bible' });
    expect(p.verses).toHaveLength(2);
    expect(calls.some((c) => c.url.includes('/bibles/niv-1/chapters/PSA.23?'))).toBe(true);
    const report = calls.find((c) => c.url.startsWith('https://fums.api.bible/'))!;
    expect(report.url).toContain('t=tok');
    expect(report.headers).toBeUndefined();
    await expect(bible.passage('NLT', ref('Psalm 23'))).rejects.toMatchObject({ code: 'bible_none' });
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

  it('says plainly what went wrong, without the key', async () => {
    const { bible } = setup(() => ({ status: 401 }));
    bible.setKeys({ esv: 'topsecret' });
    const e = (await bible.passage('ESV', ref('John 1:1')).catch((x: unknown) => x)) as Error;
    expect(e.message).toMatch(/did not accept/);
    expect(JSON.stringify(e) + e.message).not.toContain('topsecret');
  });
});
