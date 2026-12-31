/**
 * Font matches as the operator offers them (lib/fontMatches.ts, lib/missingFonts.ts) and asks for them
 * (services/fontMatches.ts): where a family stands, 'Use all', the Fonts page's lists, and the running request.
 */
import { ApiFailure } from '@ordo/client';
import type { Font, Presentation } from '@ordo/domain';
import type { Job } from '@ordo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { method: string; path: string; json?: unknown }[] = [];
let answer: (method: string, path: string, json?: unknown) => unknown = () => undefined;
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  api: vi.fn(async (path: string, init: { method?: string; json?: unknown } = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, path, ...(init.json === undefined ? {} : { json: init.json }) });
    return answer(method, path, init.json);
  }),
}));
const reload = vi.fn();

const {
  drawnWithText,
  fontFileName,
  fontStand,
  isOwnCopy,
  matchAllOf,
  matchedFamilies,
  mayBeOnGoogle,
  namesText,
  pressOf,
  sameLineBreaks,
} = await import('../src/lib/fontMatches.ts');
const { missingLibraryFonts } = await import('../src/lib/missingFonts.ts');
const { addMatches, adoptMatchJobs, readMatchJobs, removeMatch, useFontMatches } = await import(
  '../src/services/fontMatches.ts'
);
const { findGoogleFamilies, useGoogleNames } = await import('../src/services/googleFamilies.ts');
const { useLive } = await import('../src/state/live.ts');
const { connectLibrary, removeLocal, upsertLocal, useLibrary } = await import('../src/state/library.ts');

let n = 0;
const font = (family: string, o: Partial<Font> = {}): Font =>
  ({
    id: `f${++n}`,
    family,
    weight: 400,
    style: 'normal',
    source: 'upload',
    file: { hash: `h${n}`, bytes: 1, mime: 'font/woff2', path: '' },
    ...o,
  }) as Font;
const standIn = (family: string, weight: number, by: string, faceWeight: number, o: Partial<Font> = {}) =>
  font(family, { weight, source: 'google', standIn: { family: by, weight: faceWeight }, ...o });
const AVENIR = [standIn('Avenir', 400, 'Geom', 300), standIn('Avenir', 900, 'Nunito Sans', 800)];

describe('where a missing family stands', () => {
  const stand = (family: string, fonts: Font[] = [], o: Partial<Parameters<typeof fontStand>[1]> = {}) =>
    fontStand(family, { fonts, may: true, ...o });

  it('offers the match of the table, whatever the spelling', () => {
    expect(stand('Avenir')).toEqual({ k: 'offer', names: ['Geom', 'Nunito Sans'] });
    expect(stand(' avenir ')).toEqual({ k: 'offer', names: ['Geom', 'Nunito Sans'] });
    expect(stand('Tahoma')).toEqual({ k: 'none' });
  });
  it('knows a match whose files come with ordo, and one that is the font itself', () => {
    expect(stand('Century Gothic')).toEqual({ k: 'offer', names: ['TeX Gyre Adventor'], included: true });
    expect(stand('Yu Gothic UI')).toEqual({ k: 'offer', names: ['Selawik'], included: true });
    expect(stand('bebas neue book')).toEqual({ k: 'offer', names: ['Bebas Neue Book'], included: true });
    expect(isOwnCopy(' bebas neue book')).toBe(true);
    expect(isOwnCopy('Century Gothic')).toBe(false);
    expect(isOwnCopy('Avenir')).toBe(false);
    expect(isOwnCopy('Tahoma')).toBe(false);
    expect(drawnWithText('TeX Gyre Adventor', ['TeX Gyre Adventor'])).toBe('the copy that comes with ordo');
    expect(drawnWithText('Avenir', ['Geom', 'Nunito Sans'])).toBe('Geom and Nunito Sans');
  });
  it('asks Google Fonts only for a family with neither a match nor a closest font', () => {
    expect(mayBeOnGoogle(['bebas neue', 'Tahoma', 'Avenir', 'Helvetica Neue', 'Century Gothic'])).toEqual([
      'bebas neue',
      'Tahoma',
    ]);
  });
  it('offers nothing where the hub has no matches or the session may not ask', () => {
    expect(stand('Avenir', [], { may: false })).toEqual({ k: 'none' });
    // A match in use is still named.
    expect(stand('Avenir', AVENIR, { may: false }).k).toBe('matched');
  });
  it('follows the request, then the rows', () => {
    expect(stand('Avenir', [], { entry: { id: 1, phase: 'adding', progress: 0.4 } })).toEqual({
      k: 'adding',
      names: ['Geom', 'Nunito Sans'],
      progress: 0.4,
    });
    expect(stand('Avenir', [], { entry: { id: 1, phase: 'failed', error: 'no' } })).toMatchObject({
      k: 'offer',
      error: 'no',
    });
    // The rows win over a request not yet known to have ended.
    expect(stand('Avenir', AVENIR, { entry: { id: 1, phase: 'adding' } })).toEqual({
      k: 'matched',
      names: ['Geom', 'Nunito Sans'],
    });
    expect(stand('Avenir', AVENIR, { entry: { id: 1, phase: 'undoing' } })).toMatchObject({ undoing: true });
    expect(stand('Avenir', AVENIR, { entry: { id: 1, phase: 'undo-failed', error: 'x' } })).toMatchObject({
      k: 'matched',
      error: 'x',
    });
  });
  it('is the real font as soon as one face of it is there, but not a deck’s own', () => {
    expect(stand('Avenir', [...AVENIR, font('avenir')])).toEqual({ k: 'real' });
    expect(stand('Avenir', [...AVENIR, font('Avenir', { scope: 'deck' })]).k).toBe('matched');
  });
  it('says what already draws Helvetica Neue, only where that font is', () => {
    expect(stand('Helvetica Neue', [font('Liberation Sans')], { may: false })).toEqual({
      k: 'closest',
      name: 'Liberation Sans',
    });
    expect(stand('Helvetica Neue')).toEqual({ k: 'none' });
  });
  it('waits for the end of a service only while one runs, and says when it is being cancelled', () => {
    const entry = { id: 1, phase: 'adding', queued: true, progress: 0.95 } as const;
    expect(stand('Avenir', [], { entry, live: true })).toEqual({
      k: 'adding',
      names: ['Geom', 'Nunito Sans'],
      waiting: true,
    });
    expect(stand('Avenir', [], { entry })).toMatchObject({ k: 'adding', progress: 0.95 });
    expect(stand('Avenir', [], { entry })).not.toHaveProperty('waiting');
    expect(stand('Avenir', [], { entry: { ...entry, queued: false }, live: true })).not.toHaveProperty(
      'waiting',
    );
    expect(stand('Avenir', [], { entry: { id: 1, phase: 'cancelling' } })).toMatchObject({
      k: 'adding',
      cancelling: true,
    });
  });
  it('knows a match with the font’s own widths', () => {
    expect(sameLineBreaks('Georgia', ['Gelasio'])).toBe(true);
    expect(sameLineBreaks('Avenir', ['Geom', 'Nunito Sans'])).toBe(false);
    expect(sameLineBreaks('Georgia', ['Gelasio', 'Geom'])).toBe(false);
    expect(sameLineBreaks('Georgia', [])).toBe(false);
  });
  it('ignores the second press of a double press, and every press while it works or a service runs', () => {
    const offer = stand('Avenir');
    const matched = stand('Avenir', AVENIR);
    expect(pressOf(offer, { blocked: false, sinceMs: 5000 })).toBe('use');
    expect(pressOf(matched, { blocked: false, sinceMs: 5000 })).toBe('undo');
    expect(pressOf(matched, { blocked: false, sinceMs: 200 })).toBeUndefined();
    expect(pressOf(offer, { blocked: true, sinceMs: 5000 })).toBeUndefined();
    // A match on its way is cancelled, but not by the second press of 'Use'.
    const adding = stand('Avenir', [], { entry: { id: 1, phase: 'adding' } });
    expect(pressOf(adding, { blocked: false, sinceMs: 5000 })).toBe('undo');
    expect(pressOf(adding, { blocked: false, sinceMs: 200 })).toBeUndefined();
    expect(pressOf(adding, { blocked: true, sinceMs: 5000 })).toBeUndefined();
    for (const k of ['cancelling', 'undoing'] as const)
      expect(
        pressOf(stand('Avenir', k === 'cancelling' ? [] : AVENIR, { entry: { id: 1, phase: k } }), {
          blocked: false,
          sinceMs: 5000,
        }),
      ).toBeUndefined();
  });
});

describe('use all', () => {
  const row = (family: string, k: 'offer' | 'adding' | 'matched' | 'none', error?: string) =>
    ({ family, stand: { k, names: ['X'], ...(error ? { error } : {}) } }) as Parameters<
      typeof matchAllOf
    >[0][number];

  it('is there for two or more families with a match', () => {
    expect(matchAllOf([row('Avenir', 'offer'), row('Tahoma', 'none')], [])).toBeUndefined();
    expect(matchAllOf([row('Avenir', 'offer'), row('Tahoma', 'none'), row('Futura', 'offer')], [])).toEqual({
      label: 'Use all 2 matches',
      families: ['Avenir', 'Futura'],
      running: false,
    });
  });
  it('counts, goes away when all are in, and offers the failed ones again', () => {
    const batch = ['avenir', 'futura', 'georgia'];
    expect(
      matchAllOf([row('Avenir', 'matched'), row('Futura', 'adding'), row('Georgia', 'adding')], batch),
    ).toMatchObject({ label: 'Adding matches: 1 of 3', running: true });
    expect(matchAllOf([row('Avenir', 'matched'), row('Futura', 'matched')], batch)).toBeUndefined();
    expect(
      matchAllOf(
        [row('Avenir', 'matched'), row('Futura', 'offer', 'x'), row('Georgia', 'offer', 'x')],
        batch,
      ),
    ).toMatchObject({ label: 'Try 2 again', families: ['Futura', 'Georgia'] });
  });
  it('does not count one family added from its own row', () => {
    expect(
      matchAllOf([row('Avenir', 'adding'), row('Futura', 'offer'), row('Georgia', 'offer')], []),
    ).toMatchObject({ label: 'Use all 2 matches', families: ['Futura', 'Georgia'] });
  });
});

describe('the Fonts page’s lists', () => {
  it('lists a matched family once, each weight once, however many files draw it', () => {
    const korean = [400, 700].flatMap((w) =>
      Array.from({ length: 93 }, (_, i) =>
        standIn('Apple SD Gothic Neo', w, 'Asta Sans', w, { unicodeRange: `U+${i}` }),
      ),
    );
    const list = matchedFamilies([font('Lato'), ...korean, ...AVENIR]);
    expect(list.map((m) => m.family)).toEqual(['Apple SD Gothic Neo', 'Avenir']);
    expect(list[0]!.faces).toEqual([
      { weight: 400, family: 'Asta Sans', faceWeight: 400 },
      { weight: 700, family: 'Asta Sans', faceWeight: 700 },
    ]);
    expect(namesText(list[1]!.names)).toBe('Geom and Nunito Sans');
    expect(matchedFamilies([...AVENIR, font('Avenir')])).toEqual([]);
  });

  const text = (family: string, fallbackFonts: string[] = []) => ({
    type: 'text',
    text: 'x',
    style: { fontFamily: family, fallbackFonts },
  });
  const pres = (slides: unknown[]) =>
    ({ sections: [{ id: 's', slides }] }) as unknown as Pick<Presentation, 'sections'>;

  it('counts presentations, not slides, the most named first; a matched family is still missing', () => {
    const list = missingLibraryFonts(
      [
        pres([{ objects: [text('Avenir')] }, { objects: [text('avenir'), text('Lato')] }]),
        pres([{ objects: [text('Avenir'), text('Futura')] }]),
        pres([{ objects: [text('Calibri', ['Carlito'])] }]),
      ],
      [font('Lato'), font('Carlito'), ...AVENIR],
    );
    expect(list).toEqual([
      { family: 'Avenir', presentations: 2 },
      { family: 'Futura', presentations: 1 },
    ]);
  });
  it('reads the fonts of a slide kept whole, without the fallbacks its picture also lists', () => {
    const whole = {
      objects: [],
      prerender: {
        why: [],
        uses: {
          media: [],
          files: [],
          fonts: ['Futura', 'Calibri', 'Carlito', 'Liberation Sans', 'Inter', 'Noto Sans KR', 'serif', ' '],
        },
      },
    };
    expect(missingLibraryFonts([pres([whole, whole])], [font('Carlito')])).toEqual([
      { family: 'Futura', presentations: 1 },
    ]);
    expect(missingLibraryFonts([], [])).toEqual([]);
  });
  it('names a match’s file by the font it is', () => {
    expect(fontFileName(AVENIR[0]!)).toBe('Geom 300 (for Avenir)');
    expect(fontFileName(standIn('Bebas Neue Book', 700, 'Bebas Neue Book', 400))).toBe('Bebas Neue Book 400');
    expect(fontFileName(font('Lato', { weight: 700, style: 'italic' }))).toBe('Lato 700 italic');
    expect(fontFileName(font('Lato'))).toBe('Lato 400');
  });
});

describe('asking the hub', () => {
  let jobId = '';
  const live = (on: boolean) =>
    useLive.setState((s) => ({ state: { ...s.state, mode: on ? 'live' : 'idle' } }));
  const job = (o: Partial<Job> = {}): Job =>
    ({ id: jobId, kind: 'font-match', state: 'queued', progress: 0, log: [], ...o }) as Job;
  const entry = (family: string) => useFontMatches.getState().entries[family];
  const fonts = () => useLibrary.getState().data.fonts;

  beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    reload.mockClear();
    connectLibrary({ op: () => undefined, reload });
    useFontMatches.setState({ entries: {}, batch: [] });
    // Each test's jobs are new ones: the service remembers those it has followed.
    jobId = `j1-${++n}`;
  });
  afterEach(() => {
    live(false);
    for (const f of [...fonts()]) removeLocal('fonts', f.id);
    vi.useRealTimers();
  });

  it('names only the families, keeps the row busy until the rows are here, and forgets the request', async () => {
    let state: Job['state'] = 'running';
    answer = (method, path) => {
      if (method === 'POST') return [{ family: 'Avenir', state: 'queued', job: job() }];
      return path === `/jobs/${jobId}` ? job({ state, progress: 0.5 }) : undefined;
    };
    const done = addMatches(['Avenir']);
    expect(entry('avenir')).toMatchObject({ phase: 'adding' });
    await vi.advanceTimersByTimeAsync(1100);
    expect(calls[0]).toEqual({ method: 'POST', path: '/fonts/matches', json: { families: ['Avenir'] } });
    expect(entry('avenir')!.progress).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2000);
    expect(entry('avenir')!.progress).toBe(0.5);
    state = 'done';
    await vi.advanceTimersByTimeAsync(1200);
    // Done on the hub, but the rows have not come yet: no offer in between.
    expect(entry('avenir')).toMatchObject({ phase: 'adding' });
    for (const f of AVENIR) upsertLocal('fonts', f);
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(entry('avenir')).toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps each family’s own failure, and a retry clears it', async () => {
    answer = (method, path, json) => {
      if (method === 'POST')
        return (json as { families: string[] }).families.map((family, i) => ({
          family,
          state: 'queued',
          job: job({ id: `j${i}` }),
        }));
      return path === '/jobs/j0'
        ? job({ id: 'j0', state: 'failed', error: 'The hub could not reach Google Fonts.' })
        : job({ id: 'j1' });
    };
    void addMatches(['Avenir', 'Futura']);
    await vi.advanceTimersByTimeAsync(1500);
    expect(useFontMatches.getState().batch).toEqual(['avenir', 'futura']);
    expect(entry('avenir')).toMatchObject({
      phase: 'failed',
      error: 'The hub could not reach Google Fonts.',
    });
    expect(entry('futura')).toMatchObject({ phase: 'adding' });
    void addMatches(['Avenir']);
    expect(entry('avenir')).toEqual({ id: expect.any(Number), phase: 'adding' });
  });

  it('says why the hub refused, that a family has no match, and that a job is gone', async () => {
    answer = () => {
      throw new ApiFailure(423, 'locked', 'A service is running. Fonts can be changed after it ends.');
    };
    await addMatches(['Avenir']);
    expect(entry('avenir')!.error).toBe('A service is running. Fonts can be changed after it ends.');
    answer = () => [{ family: 'Avenir', state: 'unknown' }];
    await addMatches(['Avenir']);
    expect(entry('avenir')).toMatchObject({ phase: 'failed', error: 'The hub has no match for it.' });
    answer = (method) => {
      if (method === 'POST') return [{ family: 'Avenir', state: 'queued', job: job() }];
      throw new ApiFailure(404, 'not_found', 'not found');
    };
    const p = addMatches(['Avenir']);
    await vi.advanceTimersByTimeAsync(1100);
    await p;
    expect(entry('avenir')).toMatchObject({ phase: 'failed' });
  });

  it('keeps following through a hub that does not answer for a while', async () => {
    let down = true;
    answer = (method) => {
      if (method === 'POST') return [{ family: 'Avenir', state: 'queued', job: job() }];
      if (down) throw new Error('Failed to fetch');
      return job({ state: 'failed', error: 'disk full' });
    };
    void addMatches(['Avenir']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(entry('avenir')).toMatchObject({ phase: 'adding' });
    down = false;
    await vi.advanceTimersByTimeAsync(1100);
    expect(entry('avenir')).toMatchObject({ phase: 'failed', error: 'disk full' });
  });

  it('removes a match whole with one request, and asks for the library when the update is lost', async () => {
    for (const f of [...AVENIR, standIn('Apple SD Gothic Neo', 400, 'Asta Sans', 400)])
      upsertLocal('fonts', f);
    answer = () => undefined;
    const p = removeMatch('Apple SD Gothic Neo');
    expect(entry('apple sd gothic neo')).toMatchObject({ phase: 'undoing' });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([{ method: 'DELETE', path: '/fonts/matches/Apple%20SD%20Gothic%20Neo' }]);
    await vi.advanceTimersByTimeAsync(6000);
    await p;
    expect(reload).toHaveBeenCalledTimes(1);
    expect(entry('apple sd gothic neo')).toBeUndefined();
  });

  it('says why a match could not be removed; one another device removed is simply gone', async () => {
    for (const f of AVENIR) upsertLocal('fonts', f);
    answer = () => {
      throw new ApiFailure(423, 'locked', 'A service is running.');
    };
    await removeMatch('Avenir');
    expect(entry('avenir')).toMatchObject({ phase: 'undo-failed', error: 'A service is running.' });
    answer = () => {
      throw new ApiFailure(404, 'not_found', 'no match');
    };
    const p = removeMatch('Avenir');
    for (const f of AVENIR) removeLocal('fonts', f.id);
    await vi.advanceTimersByTimeAsync(200);
    await p;
    expect(entry('avenir')).toBeUndefined();
  });

  it('shows after a reload what the hub is still adding, and follows it to its end', async () => {
    let state: Job['state'] = 'running';
    const running = () => job({ state, progress: 0.4, family: 'Avenir' });
    answer = (_m, path) =>
      path === '/jobs'
        ? [
            running(),
            job({ id: `${jobId}-old`, family: 'Futura', state: 'failed', error: 'x' }),
            job({ id: `${jobId}-other`, kind: 'google-font', state: 'running' }),
          ]
        : running();
    // Two cards open at once: one question.
    await Promise.all([readMatchJobs(), readMatchJobs()]);
    expect(calls).toEqual([{ method: 'GET', path: '/jobs' }]);
    expect(Object.keys(useFontMatches.getState().entries)).toEqual(['avenir']);
    expect(entry('avenir')).toMatchObject({ phase: 'adding', queued: false });
    await vi.advanceTimersByTimeAsync(3000);
    expect(entry('avenir')!.progress).toBe(0.4);
    state = 'done';
    for (const f of AVENIR) upsertLocal('fonts', f);
    await vi.advanceTimersByTimeAsync(1500);
    expect(entry('avenir')).toBeUndefined();
    // An old state of it, still in the library's list, never brings the row back.
    for (const f of [...fonts()]) removeLocal('fonts', f.id);
    adoptMatchJobs([job({ state: 'running', family: 'Avenir' })]);
    expect(entry('avenir')).toBeUndefined();
  });

  it('shows a match on its way after a reload whose copy of the library still has the one removed before', async () => {
    live(true);
    // The copy is written a second after a change: removed, asked for again and reloaded within it.
    for (const f of AVENIR) upsertLocal('fonts', f);
    answer = () => [job({ family: 'Avenir', state: 'queued' })];
    await readMatchJobs();
    const stand = () =>
      fontStand('Avenir', { fonts: fonts(), may: true, live: true, entry: entry('avenir') });
    expect(stand()).toMatchObject({ k: 'matched' });
    // The hub's own rows come after its jobs.
    for (const f of AVENIR) removeLocal('fonts', f.id);
    expect(stand()).toMatchObject({ k: 'adding', waiting: true });
  });

  it('keeps its own request over a job in the list, and drops one the hub no longer has', async () => {
    answer = (method) => {
      if (method === 'POST') return [{ family: 'Avenir', state: 'queued', job: job() }];
      throw new ApiFailure(404, 'not_found', 'not found');
    };
    void addMatches(['Avenir']);
    const own = entry('avenir')!.id;
    adoptMatchJobs([
      job({ family: 'Avenir', state: 'running' }),
      job({ id: `${jobId}-f`, family: 'Futura' }),
    ]);
    expect(entry('avenir')!.id).toBe(own);
    expect(entry('futura')).toMatchObject({ phase: 'adding' });
    await vi.advanceTimersByTimeAsync(1500);
    expect(entry('avenir')).toMatchObject({ phase: 'failed' });
    expect(entry('futura')).toBeUndefined();
  });

  it('knows a job that waits for the service, and asks for it less often meanwhile', async () => {
    live(true);
    answer = () => job({ family: 'Avenir', state: 'queued' });
    adoptMatchJobs([job({ family: 'Avenir', state: 'queued' })]);
    expect(entry('avenir')).toMatchObject({ phase: 'adding', queued: true });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toHaveLength(0);
    live(false);
    await vi.advanceTimersByTimeAsync(1100);
    expect(calls).toHaveLength(1);
  });

  it('cancels a match on its way with DELETE, once the hub knows the request', async () => {
    let post: (v: unknown) => void = () => undefined;
    let removed = false;
    answer = (method) => {
      if (method === 'POST') return new Promise((r) => (post = r));
      if (method === 'DELETE') removed = true;
      return job(removed ? { state: 'done', result: { faces: 0, removed: true } } : { state: 'running' });
    };
    void addMatches(['Avenir']);
    const p = removeMatch('Avenir');
    expect(entry('avenir')).toMatchObject({ phase: 'cancelling' });
    await vi.advanceTimersByTimeAsync(100);
    expect(calls.map((c) => c.method)).toEqual(['POST']);
    post([{ family: 'Avenir', state: 'queued', job: job() }]);
    await vi.advanceTimersByTimeAsync(0);
    await p;
    expect(calls.at(-1)).toEqual({ method: 'DELETE', path: '/fonts/matches/Avenir' });
    expect(entry('avenir')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(8000);
    expect(entry('avenir')).toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
  });

  it('is back to its offer, without an error, when another device cancelled it', async () => {
    answer = (method) =>
      method === 'POST'
        ? [{ family: 'Avenir', state: 'queued', job: job() }]
        : job({ state: 'done', result: { faces: 0, removed: true } });
    void addMatches(['Avenir']);
    await vi.advanceTimersByTimeAsync(1100);
    expect(entry('avenir')).toBeUndefined();
    expect(reload).not.toHaveBeenCalled();
  });

  it('stays on its way, and followed, when it cannot be cancelled', async () => {
    let state: Job['state'] = 'running';
    answer = (method) => {
      if (method === 'POST') return [{ family: 'Avenir', state: 'queued', job: job() }];
      if (method === 'DELETE') throw new ApiFailure(423, 'locked', 'A service is running.');
      return job({ state });
    };
    void addMatches(['Avenir']);
    await vi.advanceTimersByTimeAsync(100);
    await removeMatch('Avenir');
    expect(entry('avenir')).toMatchObject({ phase: 'adding', error: 'A service is running.' });
    state = 'done';
    for (const f of AVENIR) upsertLocal('fonts', f);
    await vi.advanceTimersByTimeAsync(1500);
    expect(entry('avenir')).toBeUndefined();
  });

  it('asks once which families Google Fonts has, by the exact name, and again only without an answer', async () => {
    let down = true;
    answer = (_m, path) => {
      if (path.includes('bebas')) return [{ family: 'Bebas Neue' }];
      if (path.includes('tahoma')) return [{ family: 'Tahoma Something' }];
      if (down) throw new Error('Failed to fetch');
      return [];
    };
    await findGoogleFamilies(['Bebas Neue', 'Tahoma', 'bebas neue ', 'Verdana']);
    expect(useGoogleNames.getState().names).toEqual({ 'bebas neue': 'Bebas Neue', tahoma: null });
    expect(calls).toHaveLength(3);
    expect(calls[0]!.path).toBe('/fonts/google/search?q=bebas%20neue');
    down = false;
    await findGoogleFamilies(['Bebas Neue', 'Tahoma', 'Verdana']);
    expect(calls).toHaveLength(4);
    expect(useGoogleNames.getState().names.verdana).toBeNull();
  });
});
