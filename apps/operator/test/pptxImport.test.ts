import type { Presentation, Slide } from '@ordo/domain';
import { budgetMs } from '@ordo/domain/timing.test-util.ts';
import { type HubCapabilities, type Job, LEGACY_CAPABILITIES } from '@ordo/protocol';
import { WHOLE_WITH_LIBREOFFICE, keptWholeLine, wholeSlidesFor } from '@ordo/importers/pptx-core.ts';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  approximatedSlides,
  canDrawOriginal,
  classCounts,
  DEFAULT_PPTX_CHOICE,
  documentFields,
  importJobTitle,
  isImportJob,
  lastLogLine,
  hiddenCount,
  importCaps,
  keepsSlidesWhole,
  liftsAnchors,
  loStatus,
  OPERATOR_WHOLE_WITH_LIBREOFFICE,
  wholeLine,
  onlyJobSaves,
  hubHasLibreOffice,
  picturesOffered,
  pro7Added,
  pro7Problems,
  rebaseOnJobs,
  PPTX_EXTEND_KEY,
  PPTX_IMPORT_KEY,
  readImportChoice,
  readNativeFallback,
  readNativeResult,
  showObjects,
  showsPicture,
  slideClassText,
  withReferences,
  writeImportChoice,
} from '../src/lib/pptxImport.ts';
import { followJob, referenceRunning } from '../src/views/editor/original.ts';

function memoryStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
}
const broken = {
  getItem: () => {
    throw new Error('denied');
  },
  setItem: () => {
    throw new Error('denied');
  },
};

const pptx = (o: Partial<NonNullable<Slide['pptx']>> = {}): NonNullable<Slide['pptx']> => ({
  fileId: 'deck',
  index: 0,
  shown: 0,
  class: 'native',
  version: 1,
  ...o,
});
const slide = (id: string, o: Partial<Slide> = {}): Slide => ({ id, objects: [], ...o });
const pres = (slides: Slide[][], rev = 1): Presentation => ({
  id: 'p',
  rev,
  title: 'Sunday',
  kind: 'slides',
  meta: { tags: [] },
  sections: slides.map((s, i) => ({ id: `sec${i}`, label: `S${i}`, short: `S${i}`, slides: s })),
  arrangements: [],
  archived: false,
});

describe('the import choice', () => {
  it('defaults to editable slides with extended backgrounds', () => {
    expect(readImportChoice(memoryStore())).toEqual(DEFAULT_PPTX_CHOICE);
    expect(DEFAULT_PPTX_CHOICE).toEqual({ mode: 'native', extendBackgrounds: true });
    expect(readImportChoice(undefined)).toEqual(DEFAULT_PPTX_CHOICE);
    expect(readImportChoice(broken)).toEqual(DEFAULT_PPTX_CHOICE);
  });

  it('is remembered per device, and an old renderer choice is not carried over', () => {
    const s = memoryStore({ 'ordo.pptxRenderer': 'pptx-preview' });
    expect(readImportChoice(s).mode).toBe('native');
    writeImportChoice(s, { mode: 'libreoffice', extendBackgrounds: false });
    expect(s.m.get(PPTX_IMPORT_KEY)).toBe('libreoffice');
    expect(s.m.get(PPTX_EXTEND_KEY)).toBe('0');
    expect(readImportChoice(s)).toEqual({ mode: 'libreoffice', extendBackgrounds: false });
    expect(() => writeImportChoice(broken, DEFAULT_PPTX_CHOICE)).not.toThrow();
    // Anything else stored there reads as the default.
    expect(readImportChoice(memoryStore({ [PPTX_IMPORT_KEY]: 'pptx-preview' })).mode).toBe('native');
  });

  it('sends the PowerPoint choice with a .pptx only', () => {
    expect(documentFields('Sunday.PPTX', DEFAULT_PPTX_CHOICE)).toEqual([
      ['renderer', 'native'],
      ['extendBackgrounds', '1'],
    ]);
    expect(documentFields('a.pptx', { mode: 'native', extendBackgrounds: false })).toContainEqual([
      'extendBackgrounds',
      '0',
    ]);
    expect(
      documentFields('a.pptx', { mode: 'libreoffice', extendBackgrounds: true }, LEGACY_CAPABILITIES),
    ).toEqual([['renderer', 'libreoffice']]);
    expect(documentFields('Notices.pdf', DEFAULT_PPTX_CHOICE)).toEqual([]);
  });

  it('parses a deck on the client for the LibreOffice the hub has, as the hub decides it (M9)', () => {
    const tools = (state: 'checking' | 'available' | 'absent' | 'off' | 'broken') => ({
      ...LEGACY_CAPABILITIES,
      libreoffice: { state },
    });
    expect(hubHasLibreOffice(undefined)).toBe(true);
    expect(hubHasLibreOffice(LEGACY_CAPABILITIES)).toBe(true);
    expect(hubHasLibreOffice(tools('checking'))).toBe(true);
    expect(hubHasLibreOffice(tools('broken'))).toBe(true);
    expect(hubHasLibreOffice(tools('absent'))).toBe(false);
    expect(hubHasLibreOffice(tools('off'))).toBe(false);
  });

  it('a deck dropped before the tab heard the hub waits for its answer: parsed for the LibreOffice it has (r2a repair)', async () => {
    const without = { ...LEGACY_CAPABILITIES, libreoffice: { state: 'absent' as const } };
    let asked = 0;
    // Unknown when the deck is dropped: the answer comes 20 ms later, a hub without LibreOffice.
    const answer = () => {
      asked++;
      return new Promise<typeof without>((r) => setTimeout(() => r(without), 20));
    };
    const caps = await importCaps(undefined, answer, 1_000);
    expect(asked).toBe(1);
    expect(caps).toBe(without);
    // What the documents flow then does: an editable import, parsed in the browser for no LibreOffice.
    expect(documentFields('a.pptx', DEFAULT_PPTX_CHOICE, caps)[0]).toEqual(['renderer', 'native']);
    expect(hubHasLibreOffice(caps)).toBe(false);
    // Known already: no wait, no ask.
    expect(await importCaps(LEGACY_CAPABILITIES, answer, 1_000)).toBe(LEGACY_CAPABILITIES);
    expect(asked).toBe(1);
    // A hub that does not answer in time, or fails: the import goes ahead as before (unknown).
    const never = () => new Promise<undefined>(() => {});
    const t0 = Date.now();
    expect(await importCaps(undefined, never, 30)).toBeUndefined();
    expect(Date.now() - t0).toBeLessThan(budgetMs(1_000));
    expect(await importCaps(undefined, () => Promise.reject(new Error('down')), 1_000)).toBeUndefined();
  });

  it('sends what the import screen shows before the hub says it offers pictures (M9 wave 1 repair)', () => {
    const stored = { mode: 'libreoffice' as const, extendBackgrounds: true };
    // Not known yet (or the hub could not be asked): the screen shows 'Editable', and that is what is sent.
    expect(picturesOffered(undefined)).toBe(false);
    expect(documentFields('a.pptx', stored)).toEqual([
      ['renderer', 'native'],
      ['extendBackgrounds', '1'],
    ]);
    const lite = { ...LEGACY_CAPABILITIES, pptx: { ...LEGACY_CAPABILITIES.pptx, pictures: false } };
    expect(documentFields('a.pptx', stored, lite)[0]).toEqual(['renderer', 'native']);
    expect(picturesOffered(LEGACY_CAPABILITIES)).toBe(true);
  });
});

describe('the import jobs list', () => {
  it('lists imports, not their follow-ups', () => {
    for (const k of ['pptx-native', 'document', 'pro7-import']) expect(isImportJob(k)).toBe(true);
    for (const k of ['pptx-lo', 'pptx-reference', 'pptx-text-repair', 'transcode', 'font-google'])
      expect(isImportJob(k)).toBe(false);
  });

  it('titles a job by what it imports', () => {
    const at = '2026-11-01T10:00:00.000Z';
    expect(importJobTitle({ kind: 'pptx-native', createdAt: at })).toMatch(/^PowerPoint · /);
    expect(importJobTitle({ kind: 'document', createdAt: at })).toMatch(/^PowerPoint or PDF \(images\) · /);
    expect(importJobTitle({ kind: 'pro7-import', createdAt: 'never' })).toBe('ProPresenter');
  });
});

describe('the native import result', () => {
  const ok = {
    presentationId: 'p1',
    slides: 17,
    native: 15,
    hybrid: 1,
    picture: 1,
    compact: 0,
    pending: 2,
    loJobId: 'lo1',
    missingFonts: ['Century Gothic'],
    notes: ['Slide 4: reflection drawn without blur'],
  };

  it('reads what the hub reports', () => {
    expect(readNativeResult(ok)).toEqual(ok);
    expect(readNativeFallback(ok)).toBeUndefined();
  });

  it('reads defensively: wrong types become zero or nothing, text is bounded and single-line', () => {
    const r = readNativeResult({
      presentationId: 'p1',
      slides: 3,
      native: -4,
      hybrid: Number.NaN,
      picture: '2',
      compact: 1e9,
      loJobId: 42,
      missingFonts: ['Tahoma', 7, '', 'x'.repeat(500)],
      notes: [...Array.from({ length: 30 }, (_, i) => `note ${i}`), 'forged\n10:00:00 [error] line'],
    })!;
    expect(r).toMatchObject({ slides: 3, native: 0, hybrid: 0, picture: 0, compact: 100_000, pending: 0 });
    expect(r.loJobId).toBeUndefined();
    expect(r.missingFonts).toHaveLength(2);
    expect(r.missingFonts[1]!.length).toBe(100);
    expect(r.notes).toHaveLength(20);
    const forged = readNativeResult({ ...ok, notes: ['forged\n10:00:00 [error] line'] })!;
    expect(forged.notes).toEqual(['forged 10:00:00 [error] line']);
    for (const bad of [undefined, null, 'x', [], { slides: 2 }, { presentationId: 'p', slides: '2' }])
      expect(readNativeResult(bad)).toBeUndefined();
  });

  it('reads the fallback to the picture import', () => {
    expect(readNativeFallback({ fallback: 'libreoffice', jobId: 'd1', reason: 'no worker' })).toEqual({
      jobId: 'd1',
      reason: 'no worker',
    });
    expect(readNativeFallback({ fallback: 'libreoffice' })).toBeUndefined();
    expect(readNativeFallback({ fallback: 'other', jobId: 'd1' })).toBeUndefined();
  });

  it('counts the slides per class in words', () => {
    expect(classCounts({ native: 15, hybrid: 1, picture: 1 }).map((c) => c.text)).toEqual([
      '15 editable',
      '1 partly an image',
      '1 image',
    ]);
    expect(classCounts({ native: 0, hybrid: 2, picture: 3 }).map((c) => c.text)).toEqual([
      '0 editable',
      '2 partly images',
      '3 images',
    ]);
  });

  it('lists the approximated slides in the editor numbering', () => {
    const p = pres([
      [slide('a'), slide('b', { pptx: pptx({ notes: ['soft edge drawn hard'] }) })],
      [slide('c', { hidden: true, pptx: pptx({ notes: ['inner shadow left out', ''] }) }), slide('d')],
    ]);
    expect(approximatedSlides(p)).toEqual({
      slides: [
        { slideId: 'b', number: 2, hidden: false, notes: ['soft edge drawn hard'] },
        { slideId: 'c', number: 3, hidden: true, notes: ['inner shadow left out'] },
      ],
      more: 0,
    });
    expect(approximatedSlides(p, 1)).toMatchObject({ slides: [{ slideId: 'b' }], more: 1 });
  });

  it('says what LibreOffice is doing', () => {
    const job = (o: Partial<Job>) => ({ state: 'queued', progress: 0, log: [], ...o }) as Job;
    expect(loStatus(0, job({}))).toBeUndefined();
    expect(loStatus(2, undefined)?.text).toBe('LibreOffice will draw what ordo cannot on 2 slides.');
    const waiting = loStatus(1, job({ log: ['10:00:00 waiting: the presentation is live'] }));
    expect(waiting).toMatchObject({ tone: 'amber', detail: 'waiting: the presentation is live' });
    expect(loStatus(1, job({ state: 'running', progress: 0.5 }))?.text).toMatch(/1 slide \(50%\)/);
    expect(loStatus(3, job({ state: 'done' }))).toMatchObject({ tone: 'green' });
    expect(loStatus(3, job({ state: 'failed', error: 'soffice timed out' }))).toMatchObject({
      tone: 'red',
      detail: 'soffice timed out',
    });
    expect(loStatus(1, job({ state: 'failed' }))?.text).toBe(
      'LibreOffice could not finish 1 slide: it shows only its editable parts.',
    );
    // A follow-up that ended with slides it could not draw is not green.
    const partly = loStatus(3, job({ state: 'done', result: { failed: 1 } }));
    expect(partly).toMatchObject({ tone: 'amber' });
    expect(partly?.text).toMatch(/^LibreOffice could not draw 1 slide: it shows only what ordo rebuilt/);
    expect(loStatus(2, job({ state: 'done', result: { failed: 2 } }))).toMatchObject({ tone: 'red' });
    expect(loStatus(2, job({ state: 'done', result: { failed: 'x' } }))).toMatchObject({ tone: 'green' });
  });

  it('counts hidden slides', () => {
    expect(
      hiddenCount(pres([[slide('a'), slide('b', { hidden: true })], [slide('c', { hidden: true })]])),
    ).toBe(2);
  });

  it('reads the newest log line without its time', () => {
    expect(lastLogLine({ log: ['10:00:00 one', '10:00:01 two'] })).toBe('two');
    expect(lastLogLine({ log: [] })).toBeUndefined();
    expect(lastLogLine(undefined)).toBeUndefined();
  });
});

describe('the editor PowerPoint card', () => {
  it('names each slide class', () => {
    expect(slideClassText('native').label).toBe('Editable');
    expect(slideClassText('hybrid').label).toBe('Partly an image');
    expect(slideClassText('picture').label).toBe('Image');
  });

  it('draws originals of shown slides only', () => {
    expect(canDrawOriginal(slide('a', { pptx: pptx() }))).toBe(true);
    expect(canDrawOriginal(slide('a', { pptx: pptx({ shown: undefined }) }))).toBe(false);
    expect(canDrawOriginal(slide('a', { hidden: true, pptx: pptx() }))).toBe(false);
    expect(canDrawOriginal(slide('a'))).toBe(false);
  });

  it('knows when a slide is set to show its picture, and sets it back to its objects', () => {
    const s = slide('a', { pptx: pptx({ refMediaId: 'ref', show: 'picture' }) });
    expect(showsPicture(s)).toBe(true);
    expect(showsPicture(slide('a', { pptx: pptx({ show: 'picture' }) }))).toBe(false);
    const back = showObjects(s);
    expect(back.pptx).toEqual(pptx({ refMediaId: 'ref' }));
    expect(showsPicture(back)).toBe(false);
    const plain = slide('b', { pptx: pptx() });
    expect(showObjects(plain)).toBe(plain);
  });

  it('takes the reference pictures over into a draft with unsaved edits', () => {
    const base = pres([[slide('a', { pptx: pptx() }), slide('b', { pptx: pptx({ index: 1, shown: 1 }) })]]);
    const edited: Slide = { ...slide('a', { pptx: pptx() }), notes: 'my edit' };
    const draft: Presentation = {
      ...base,
      sections: [{ ...base.sections[0]!, slides: [edited, slide('new')] }],
    };
    const latest = pres(
      [
        [
          slide('a', { pptx: pptx({ refMediaId: 'r0' }) }),
          slide('b', { pptx: pptx({ index: 1, shown: 1, refMediaId: 'r1', show: 'picture' }) }),
        ],
      ],
      2,
    );
    const out = withReferences(draft, latest);
    // Its own revision: a save still meets the hub's check (someone else may have saved too).
    expect(out.rev).toBe(1);
    const [a, n] = out.sections[0]!.slides;
    expect(a).toMatchObject({ notes: 'my edit', pptx: { refMediaId: 'r0' } });
    expect(a!.pptx!.show).toBeUndefined();
    expect(n).toEqual(slide('new'));
    // A slide of another deck keeps what it has.
    const other = withReferences(
      {
        ...draft,
        sections: [{ ...draft.sections[0]!, slides: [slide('a', { pptx: pptx({ fileId: 'x' }) })] }],
      },
      latest,
    );
    expect(other.sections[0]!.slides[0]!.pptx!.refMediaId).toBeUndefined();
  });
});

describe("taking the PowerPoint jobs' revisions over", () => {
  it('knows when only PowerPoint jobs saved since a revision', () => {
    const revs = [
      { rev: 4, savedBy: 'pptx-reference' },
      { rev: 3, savedBy: 'pptx-lo' },
      { rev: 2, savedBy: 'edit@10.0.0.2' },
      { rev: 1, savedBy: 'pptx-import' },
    ];
    expect(onlyJobSaves(revs, 2, 4)).toBe(true);
    expect(onlyJobSaves(revs, 2, 3)).toBe(true);
    expect(onlyJobSaves(revs, 1, 4)).toBe(false);
    expect(onlyJobSaves(revs, 4, 4)).toBe(false);
    // A revision missing from the list (pruned) is not assumed to be a job's.
    expect(onlyJobSaves([{ rev: 4, savedBy: 'pptx-lo' }], 2, 4)).toBe(false);
    expect(onlyJobSaves([{ rev: 3 }], 2, 3)).toBe(false);
  });

  it('moves a draft onto version 2: unchanged slides take it, edited ones keep the edit', () => {
    const v1hybrid = slide('h', {
      objects: [],
      pptx: pptx({ class: 'hybrid', pending: true, digest: 'd1' }),
    });
    const base = pres([[v1hybrid, slide('t', { notes: 'x', pptx: pptx({ index: 1, shown: 1 }) })]], 2);
    // The volunteer fixed a typo on slide t; slide h is untouched.
    const draft = pres([[v1hybrid, { ...base.sections[0]!.slides[1]!, notes: 'fixed' }, slide('new')]], 2);
    const v2hybrid = slide('h', { objects: [], pptx: pptx({ class: 'hybrid', digest: 'd2' }) });
    const latest: Presentation = {
      ...pres(
        [[v2hybrid, slide('t', { notes: 'x', pptx: pptx({ index: 1, shown: 1, refMediaId: 'r1' }) })]],
        4,
      ),
      title: 'Sunday (renamed by nobody)',
    };
    const out = rebaseOnJobs(base, draft, latest);
    expect(out.rev).toBe(4);
    const [h, t, n] = out.sections[0]!.slides;
    expect(h).toBe(v2hybrid);
    expect(h!.pptx!.pending).toBeUndefined();
    expect(t).toMatchObject({ notes: 'fixed', pptx: { refMediaId: 'r1' } });
    expect(n).toEqual(slide('new'));
    // A field the draft did not change follows the latest version; one it changed keeps the edit.
    expect(out.title).toBe('Sunday (renamed by nobody)');
    expect(rebaseOnJobs(base, { ...draft, title: 'Mine' }, latest).title).toBe('Mine');
  });
});

describe('following the reference job', () => {
  const job = (state: Job['state']): Job =>
    ({ id: 'j', kind: 'pptx-reference', state, progress: 0, log: [], createdAt: '', updatedAt: '' }) as Job;

  it('polls until the job ends, through failed requests, quickly at first', async () => {
    const answers: (Job | Error)[] = [job('queued'), new Error('offline'), job('running'), job('done')];
    const waits: number[] = [];
    const seen: string[] = [];
    let ended: Job | undefined;
    let t = 0;
    const out = await followJob('j', {
      getJob: async () => {
        const a = answers.shift()!;
        if (a instanceof Error) throw a;
        return a;
      },
      wait: async (ms) => {
        waits.push(ms);
        t += ms;
      },
      now: () => (waits.length >= 2 ? t + 200_000 : t),
      seen: (j) => seen.push(j.state),
      ended: (j) => {
        ended = j;
      },
    });
    expect(out?.state).toBe('done');
    expect(ended?.state).toBe('done');
    expect(seen).toEqual(['queued', 'running', 'done']);
    expect(waits).toEqual([1500, 1500, 5000]);
  });

  it('gives up after its time and reports nothing', async () => {
    let t = 0;
    let ended = false;
    const out = await followJob('j', {
      getJob: async () => job('queued'),
      wait: async (ms) => {
        t += ms;
      },
      now: () => t,
      maxMs: 4000,
      ended: () => {
        ended = true;
      },
    });
    expect(out).toBeUndefined();
    expect(ended).toBe(false);
  });

  it('knows a running job', () => {
    expect(referenceRunning(undefined)).toBe(false);
    expect(referenceRunning({ id: 'j', state: 'running', progress: 0 })).toBe(true);
    expect(referenceRunning({ id: 'j', state: 'failed', progress: 0 })).toBe(false);
  });
});

describe('liftsAnchors: the browser parse keeps moving heavy slides whole only when the hub says moving on (B2)', () => {
  const caps = (prerender: unknown, libreoffice: 'available' | 'absent' = 'absent'): HubCapabilities =>
    ({
      ...LEGACY_CAPABILITIES,
      libreoffice: { state: libreoffice },
      prerender,
    }) as unknown as HubCapabilities;

  it('is on only with the whole-slide answer and moving on; unknown, off or junk is off', () => {
    expect(liftsAnchors(caps({ state: 'on', moving: 'on' }))).toBe(true);
    expect(liftsAnchors(undefined)).toBe(false);
    expect(liftsAnchors(LEGACY_CAPABILITIES)).toBe(false);
    for (const moving of [undefined, 'off', 'ON', 1, true, null])
      expect(liftsAnchors(caps({ state: 'on', moving })), String(moving)).toBe(false);
    // No whole-slide plan (pictures off, or a hub with LibreOffice under Q27.b): never.
    expect(liftsAnchors(caps({ state: 'off', moving: 'on' }))).toBe(false);
    expect(liftsAnchors(caps({ state: 'on', moving: 'on' }, 'available'))).toBe(false);
  });
});

describe('keepsSlidesWhole: the browser parse keeps heavy slides whole when the hub does (Q24.b, C-IW4)', () => {
  /** The hub's answer as store-2 writes it (`HubCapabilities.prerender.state`) beside its LibreOffice state. */
  const caps = (
    prerender: unknown,
    libreoffice: 'available' | 'absent' | 'off' | 'broken' = 'available',
  ): HubCapabilities =>
    ({
      ...LEGACY_CAPABILITIES,
      libreoffice: { state: libreoffice },
      ...(prerender === undefined ? {} : { prerender: { state: prerender } }),
    }) as unknown as HubCapabilities;

  it('is off with no answer, a hub from before and a hub whose switch is off', () => {
    expect(keepsSlidesWhole(undefined)).toBe(false);
    expect(keepsSlidesWhole(LEGACY_CAPABILITIES)).toBe(false);
    for (const state of ['off', 'auto', undefined, 'ON', 1, null, true, {}])
      expect(keepsSlidesWhole(caps(state)), String(state)).toBe(false);
  });

  it('by default (Q27.b, the pinned constant false) follows today\u2019s plan on a hub with LibreOffice and keeps them whole on one without', () => {
    expect(OPERATOR_WHOLE_WITH_LIBREOFFICE).toBe(false);
    for (const lo of ['available', 'broken'] as const)
      expect(keepsSlidesWhole(caps('on', lo)), lo).toBe(false);
    for (const lo of ['absent', 'off'] as const) expect(keepsSlidesWhole(caps('on', lo)), lo).toBe(true);
  });

  it('is on with the switch on, whatever LibreOffice is, where the answer for a hub with LibreOffice is true (Q27.a: the other arm)', () => {
    for (const lo of ['available', 'absent', 'off', 'broken'] as const)
      expect(keepsSlidesWhole(caps('on', lo), true), lo).toBe(true);
  });

  it('follows Q27.b where the answer for a hub with LibreOffice is false: with LibreOffice the hub follows today\u2019s plan, without it keeps them whole', () => {
    expect(keepsSlidesWhole(caps('on', 'available'), false)).toBe(false);
    expect(keepsSlidesWhole(caps('on', 'broken'), false)).toBe(false);
    expect(keepsSlidesWhole(caps('on', 'absent'), false)).toBe(true);
    expect(keepsSlidesWhole(caps('on', 'off'), false)).toBe(true);
    expect(keepsSlidesWhole(caps('off', 'absent'), false)).toBe(false);
  });
});

describe('the operator keeps no import core in its main chunks (M7 bundle, Q24.b)', () => {
  const src = join(import.meta.dirname, '../src');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) ? [p] : [];
    });

  it('no file outside the workers and the lazy parse service imports pptx-core (it carried 138 kB of the import core into the operator\u2019s regular total)', () => {
    const bad = files(src)
      .filter((f) => !/\/(workers|services)\//.test(f))
      .filter((f) => /from '@ordo\/importers\/pptx-core/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });

  it('the pinned copies equal the originals: the answer for a hub with LibreOffice, wholeSlidesFor and the report line', () => {
    expect(OPERATOR_WHOLE_WITH_LIBREOFFICE).toBe(WHOLE_WITH_LIBREOFFICE);
    const c = (p: string, lo: 'available' | 'absent' | 'off' | 'broken') =>
      ({
        ...LEGACY_CAPABILITIES,
        libreoffice: { state: lo },
        prerender: { state: p },
      }) as unknown as HubCapabilities;
    for (const p of ['on', 'off'])
      for (const lo of ['available', 'absent', 'off', 'broken'] as const)
        expect(keepsSlidesWhole(c(p, lo)), `${p} ${lo}`).toBe(
          wholeSlidesFor({ prerender: p === 'on', lo: hubHasLibreOffice(c(p, lo)) }),
        );
    for (const n of [undefined, 0, -1, 1, 2, 17, Number.NaN, Number.POSITIVE_INFINITY])
      for (const dev of [undefined, true, false])
        expect(wholeLine(n, dev), `${n} ${dev}`).toBe(
          keptWholeLine(n ?? 0, dev === false ? { deviceCanBake: false } : {}),
        );
  });
});

describe('pro7Problems', () => {
  const job = (kind: string, log: string[]) => ({ id: 'j', kind, state: 'done', progress: 1, log }) as Job;
  it("lists a ProPresenter import's warnings and errors, not its other lines", () => {
    const log = [
      'reading zip',
      '12:00:00 [info] a.pro: skipped macros (1)',
      '12:00:00 [warn] a.pro: x',
      '[error] b.pro: y',
      '12:00:01 [warn] font not available: Impact',
    ];
    expect(pro7Problems(job('pro7-import', log))).toEqual(['a.pro: x', 'b.pro: y']);
    expect(pro7Problems(job('pptx-native', log))).toEqual([]);
    expect(pro7Problems(undefined)).toEqual([]);
  });
});

describe('pro7Added', () => {
  const job = (result: unknown) =>
    ({ id: 'j', kind: 'pro7-import', state: 'done', progress: 1, log: [], result }) as unknown as Job;
  it('says what a Configuration added, and when it added nothing', () => {
    expect(
      pro7Added(job({ configuration: { lightingPresets: ['Next'], stageLooks: ['A', 'B'], messages: [] } })),
    ).toEqual(['Lighting presets: Next (Settings → MIDI)', 'Stage looks: A, B (Settings → Looks)']);
    expect(pro7Added(job({ configuration: {} }))).toHaveLength(1);
    expect(pro7Added(job({}))).toEqual([]);
    expect(pro7Added(undefined)).toEqual([]);
  });
});
