/**
 * 'Re-import from PowerPoint' (design/27 §11 "Round trip and migration", §14.11, §15 M4; M4 item F,
 * apps/operator/src/views/editor/M4.md): the plan and the merge as pure functions, then the `pptx-reimport`
 * job on the real pool through the routes: a legacy picture presentation and a made-editable slide become
 * native slides keeping their ids, notes, arrangement and the objects added in ordo, as one new revision
 * with no doubled content; edited native slides are kept unless reset; 'Make editable' on a legacy page is
 * rerouted to the job; nothing is written while the presentation is live. Decks are synthetic.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULT_THEME,
  type ImageObject,
  newId,
  type Playlist,
  type Presentation,
  type ShapeObject,
  Slide,
  type SlideObject,
  type TextObject,
} from '@ordo/domain';
import { digestOf } from '@ordo/pptx-scene/emit.ts';
import { splitReveal } from '../../operator/src/views/editor/ops/song.ts';
import { importDigest } from '@ordo/importers/pptx-core.ts';
import { quickBytes } from '@ordo/importers/pptx-ladder.ts';
import { pictureGuardDeck } from '@ordo/importers/pptx-guard.test-util.ts';
import {
  body,
  buildDeck,
  denseTableDeck,
  imageRel,
  NS_A,
  NS_P,
  NS_R,
  para,
  pic,
  run,
  solid,
  sp,
  tableFrame,
  tc,
} from '@ordo/pptx-scene/test-util.ts';
import type { Job, PptxReimportPlan, PptxReimportResult } from '@ordo/protocol';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  deckIndexes,
  earlierWork,
  type FreshDeck,
  importOptionsOf,
  keptBytes,
  keptHeavyBytes,
  type MediaMotion,
  type MediaTags,
  mergeReimport,
  pageFromName,
  planReimport,
  queueReimport,
  rebuildsFromDeck,
  REIMPORT_BY,
  reimportKinds,
  samePlace,
  unedited,
} from '../src/pptx/reimport.ts';
import { patchSlide } from '../src/pptx/fallback.ts';
import { buildNative } from '../src/pptx/nativeJob.ts';
import { prerenderConfig } from '../src/config.ts';
import type { JobCtx } from '../src/jobs.ts';
import {
  CONVERTER_VERSION,
  PPTX_JOB_CLASS,
  PPTX_JOBS,
  type PptxLoPayload,
  type PptxLoSlide,
} from '../src/pptx/shared.ts';
import { ffmpeg } from './fixtures.ts';
import {
  type Client,
  EDIT_PIN,
  login,
  OPERATE_PIN,
  song,
  startHub,
  type TestHub,
  tempDir,
} from './helpers.ts';
import { slidesOf, storeDeck, waitJob, zipDeck } from './pptx-helpers.ts';

// ── Pure: the plan and the merge ────────────────────────────────────────────────────────────────────────

const DECK = 'deck-hash';
const FULL = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
const BOX = { x: 100, y: 100, w: 800, h: 200, rotation: 0 };
const PPTX = { src: 'pptx' } as const;

const text = (id: string, t: string, extra: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  box: { ...BOX },
  text: t,
  style: { ...DEFAULT_THEME.textBoxDefaults },
  opacity: 1,
  ...extra,
});
const image = (id: string, mediaId: string, extra: Partial<ImageObject> = {}): ImageObject => ({
  id,
  type: 'image',
  box: { ...FULL },
  mediaId,
  fit: 'contain',
  opacity: 1,
  radius: 0,
  ...extra,
});
const shape = (id: string, extra: Partial<ShapeObject> = {}): ShapeObject => ({
  id,
  type: 'shape',
  box: { ...BOX },
  shape: 'rect',
  opacity: 1,
  radius: 0,
  ...extra,
});

/** A slide as the native import stores it: parsed, its digest over its objects. */
function native(
  index: number,
  objects: SlideObject[],
  extra: Partial<Slide> = {},
  pptx: Partial<NonNullable<Slide['pptx']>> = {},
): Slide {
  const sl = Slide.parse({
    id: newId(),
    objects,
    pptx: { fileId: DECK, index, shown: index, class: 'native', version: 1, ...pptx },
    ...extra,
  });
  sl.pptx!.digest = digestOf(sl.objects);
  return sl;
}

/** A legacy picture page (before M3). */
const page = (n: number, objects: SlideObject[] = [], extra: Partial<Slide> = {}): Slide =>
  Slide.parse({
    id: newId(),
    objects,
    imported: { fileId: DECK, page: n, imageMediaId: `page-${n}`, textAligned: true },
    ...extra,
  });

function presentation(slides: Slide[][], source: Partial<NonNullable<Presentation['source']>> = {}) {
  const sections = slides.map((list, i) => ({ id: newId(), label: `S${i}`, short: `${i}`, slides: list }));
  return {
    id: newId(),
    rev: 3,
    title: 'Sunday',
    kind: 'slides',
    meta: { tags: [] },
    sections,
    arrangements: [{ id: newId(), name: 'Default', sectionIds: sections.map((s) => s.id).reverse() }],
    source: { kind: 'pptx', fileId: DECK, ...source },
    archived: false,
  } as Presentation;
}

/** A fresh deck from slides by deck index (hidden ones have no `shown`). */
function fresh(
  slides: [number, SlideObject[], Partial<Slide>?][],
  extra: Partial<FreshDeck> = {},
): FreshDeck {
  let shown = 0;
  return {
    slides: slides.map(([index, objects, o]) => {
      const hidden = o?.hidden === true;
      const sl = native(index, objects.map(withOrigin), o ?? {}, hidden ? { shown: undefined } : { shown });
      if (hidden) delete sl.pptx!.shown;
      const s = hidden ? undefined : shown++;
      return { index, ...(s !== undefined ? { shown: s } : {}), slide: sl };
    }),
    ...extra,
  };
}
const withOrigin = <T extends SlideObject>(o: T): T => (o.origin ? o : { ...o, origin: { ...PPTX } });

const tagsOf =
  (map: Record<string, string[]>): MediaTags =>
  (id) =>
    map[id];
const noTags: MediaTags = () => undefined;
const slidesIn = (p: Presentation) => p.sections.flatMap((s) => s.slides);

describe('the plan (GET, nothing read but the presentation)', () => {
  it('tells native, legacy page, made-editable and other slides apart', () => {
    const tagged = tagsOf({ pg: ['document'], photo: [] });
    const p = presentation([
      [
        native(0, [text('a', 'Welcome', { origin: PPTX })]),
        page(2),
        Slide.parse({ id: 'me', objects: [image('bottom', 'pg'), text('t', 'Offering')] }),
        Slide.parse({ id: 'photo', objects: [image('bottom2', 'photo')] }),
        Slide.parse({ id: 'typed', objects: [text('x', 'Typed in ordo')] }),
        { ...native(1, []), pptx: { ...native(1, []).pptx!, fileId: 'another-deck' } },
      ],
    ]);
    expect(reimportKinds(p, tagged)).toEqual(['native', 'page', 'made-editable', 'other', 'other', 'other']);
    // Not a PowerPoint import: nothing is a candidate.
    expect(reimportKinds({ ...p, source: { kind: 'pdf', fileId: DECK } }, tagged)).toEqual(
      Array(6).fill('other'),
    );
  });

  it('regenerates unedited native slides, keeps edited ones, replaces legacy ones unless kept', () => {
    const tagged = tagsOf({ pg: ['document'] });
    const clean = native(0, [text('a', 'Welcome', { origin: PPTX })]);
    // Objects added in ordo (no origin) do not make a slide edited.
    const added = native(1, [text('b', 'Notices', { origin: PPTX })]);
    added.objects.push(shape('mine'));
    const edited = native(2, [text('c', 'Offering', { origin: PPTX })]);
    edited.objects[0] = { ...(edited.objects[0] as TextObject), text: 'Offering today' };
    const copy = { ...native(3, []), pptx: { ...native(3, []).pptx!, digest: undefined } };
    const legacy = page(1, [shape('over')]);
    const made = Slide.parse({
      id: newId(),
      objects: [image('bottom', 'pg'), text('t', 'Offering'), shape('s')],
    });
    const p = presentation([
      [clean, added, edited, copy],
      [legacy, made],
    ]);
    expect([clean, added, edited, copy].map(unedited)).toEqual([true, true, false, false]);
    const plan = planReimport(p, {}, tagged);
    expect(plan).toMatchObject({ presentationId: p.id, fileId: DECK });
    expect(plan.slides.map((s) => [s.number, s.kind, s.action, s.userObjects])).toEqual([
      [1, 'native', 'regenerate', 0],
      [2, 'native', 'regenerate', 1],
      [3, 'native', 'keep-edited', 0],
      [4, 'native', 'keep-edited', 0],
      [5, 'page', 'replace', 1],
      [6, 'made-editable', 'replace', 1],
    ]);
    const asked = planReimport(p, { reset: [edited.id], keep: [made.id] }, tagged);
    expect(asked.slides.map((s) => s.action)).toEqual([
      'regenerate',
      'regenerate',
      'regenerate',
      'keep-edited',
      'replace',
      'keep',
    ]);
    // One slide asked for ('Make editable', 'Reset slide'): the others are kept.
    const one = planReimport(p, { slideIds: [legacy.id] }, tagged);
    expect(one.slides.map((s) => s.action)).toEqual(['keep', 'keep', 'keep', 'keep', 'replace', 'keep']);
  });

  it('keeps every step of a split reveal (B4): none is rebuilt into the whole deck slide', () => {
    const lyr = text('l', 'One\nTwo\nThree', { origin: PPTX });
    const sl = native(0, [lyr], { lyricObjectId: 'l' });
    expect(unedited(sl)).toBe(true);
    const p = presentation([[sl]]);
    const steps = slidesIn(splitReveal(p, sl.id).p);
    expect(steps).toHaveLength(3);
    // Step 0 hides lines of an imported box (an edit of the import); the later steps are copies (no digest).
    expect(steps.map(unedited)).toEqual([false, false, false]);
    const plan = planReimport({ ...p, sections: [{ ...p.sections[0]!, slides: steps }] }, {}, noTags);
    expect(plan.slides.map((s) => [s.kind, s.action])).toEqual([
      ['native', 'keep-edited'],
      ['native', 'keep-edited'],
      ['native', 'keep-edited'],
    ]);
  });
});

describe('what moves on a slide, through a re-import (design/36)', () => {
  const fade = (objectId: string) => ({
    start: 'click' as const,
    ms: 500,
    effect: 'fade' as const,
    target: { objectId },
  });
  const at = (id: string): Partial<TextObject> => ({ origin: { ...PPTX, id } as never });
  it("takes the file's effects, and keeps those on what was added in ordo", () => {
    const cur = native(0, [text('A', 'Hello', at('7')), text('mine', 'Added')], {
      build: [fade('A'), fade('mine')],
    });
    cur.pptx!.digest = digestOf([cur.objects[0]!]);
    const f = fresh([[0, [text('A2', 'Hello!', at('7'))], { build: [{ ...fade('A2'), effect: 'zoom' }] }]]);
    const out = slidesIn(mergeReimport(presentation([[cur]]), f, {}, noTags).p)[0]!;
    expect(out.build?.map((e) => [e.effect, e.target?.objectId])).toEqual([
      ['zoom', out.objects.find((o) => o.type === 'text' && o.text === 'Hello!')!.id],
      ['fade', 'mine'],
    ]);
  });
  it('gives a crossfade made of an unknown transition its style, and leaves one that was changed', () => {
    const push = { kind: 'crossfade' as const, ms: 700, style: { name: 'push' as const, dir: 'r' as const } };
    const run = (transition: Slide['transition']) => {
      const cur = native(0, [text('A', 'Hello', at('7'))], { transition });
      const f = fresh([[0, [text('A2', 'Hello!', at('7'))], { transition: push }]]);
      return slidesIn(mergeReimport(presentation([[cur]]), f, {}, noTags).p)[0]!.transition;
    };
    expect(run({ kind: 'crossfade', ms: 700 })).toEqual(push);
    expect(run({ kind: 'crossfade', ms: 900 })).toEqual({ kind: 'crossfade', ms: 900 });
    expect(run({ kind: 'cut' })).toEqual({ kind: 'cut' });
  });
});

describe('the merge', () => {
  it('review editor-1: objects added in ordo and then grouped (origin src ordo) are kept on top, as added ones', () => {
    // 0.18 ES2 Group gives an origin-less object `{ src: 'ordo', group }`: it is still the volunteer's own.
    const mine = shape('mine', { fill: { r: 255, g: 0, b: 0, a: 1 }, origin: { src: 'ordo', group: 7 } });
    const note = text('note', 'Mine too', { origin: { src: 'ordo', group: 7 } });
    const s0 = native(0, [text('a', 'Welcome', { origin: PPTX })]);
    s0.objects.push(mine, note);
    expect(unedited(s0)).toBe(true);
    const p = presentation([[s0]]);
    expect(planReimport(p, {}, noTags).slides[0]).toMatchObject({ action: 'regenerate', userObjects: 2 });
    const f = fresh([[0, [text('A', 'Welcome!')]]], { source: { kind: 'pptx', fileId: DECK } });
    const m = mergeReimport(p, f, { slideIds: [s0.id], reset: [s0.id] }, noTags);
    expect(slidesIn(m.p)[0]!.objects.map((o) => o.id)).toEqual(['A', 'mine', 'note']);
    expect(unedited(slidesIn(m.p)[0]!)).toBe(true);
  });

  it('rebuilds unedited native slides keeping ids, settings and the objects added in ordo on top', () => {
    const user = shape('mine', { fill: { r: 255, g: 0, b: 0, a: 1 } });
    const s0 = native(0, [text('a', 'Welcome', { origin: PPTX })], {
      notes: 'My notes',
      durationMs: 5000,
      backgroundMediaId: 'bg-mine',
      transition: { kind: 'cut' },
      theme: 'theme-mine',
    });
    s0.objects.push(user);
    const s1 = native(1, [text('b', 'Offering', { origin: PPTX })]);
    s1.objects[0] = { ...(s1.objects[0] as TextObject), text: 'Offering (edited)' };
    const typed = Slide.parse({ id: newId(), objects: [text('x', 'Typed')] });
    const p = presentation([[s0, s1], [typed]], {
      native: { version: 1, slides: 2, native: 2, hybrid: 0, picture: 0 },
      log: 'first import',
    });
    // A newer converter writes the first slide differently.
    const f = fresh(
      [
        [0, [text('A', 'Welcome!')], { notes: 'Deck notes', lyricObjectId: 'A' }],
        [1, [text('B', 'Offering')]],
      ],
      { whole: true, source: { kind: 'pptx', fileId: DECK, log: 'converted again' } },
    );
    const m = mergeReimport(p, f, {}, noTags);
    expect(m.counts).toEqual({ regenerated: 1, keptEdited: 1, replaced: 0, userObjects: 1 });
    const [a, b, c] = slidesIn(m.p);
    expect(a!.id).toBe(s0.id);
    expect(a!.objects.map((o) => o.id)).toEqual(['A', 'mine']);
    expect(a!.objects[1]).toEqual(user);
    expect(a).toMatchObject({
      notes: 'My notes',
      durationMs: 5000,
      backgroundMediaId: 'bg-mine',
      transition: { kind: 'cut' },
      theme: 'theme-mine',
      lyricObjectId: 'A',
    });
    // The digest covers the import's objects only: the one added in ordo is left out (`digest.ts`).
    expect(a!.pptx!.digest).toBe(digestOf(a!.objects.filter((o) => o.origin)));
    expect(unedited(a!)).toBe(true);
    expect(b).toBe(s1);
    expect(c).toBe(typed);
    expect(m.p.arrangements).toEqual(p.arrangements);
    expect(m.p.sections.map((s) => s.id)).toEqual(p.sections.map((s) => s.id));
    expect(m.p.source!.log).toMatch(/^converted again\nre-imported from PowerPoint: 1 slide\(s\) rebuilt/);
    expect(m.p.source!.native).toMatchObject({ slides: 2, native: 2, hybrid: 0, picture: 0 });

    // Merging the same deck again changes nothing: the same object comes back (no revision is saved).
    const again = mergeReimport(m.p, f, {}, noTags);
    expect(again.p).toBe(m.p);
    expect(again.counts).toEqual({ regenerated: 0, keptEdited: 1, replaced: 0, userObjects: 0 });

    // 'Reset slide from PowerPoint': the edited slide is rebuilt.
    const reset = mergeReimport(m.p, { ...f, whole: false }, { slideIds: [s1.id], reset: [s1.id] }, noTags);
    expect(reset.counts).toEqual({ regenerated: 1, keptEdited: 0, replaced: 0, userObjects: 0 });
    const r = slidesIn(reset.p)[1]!;
    expect(r.id).toBe(s1.id);
    expect((r.objects[0] as TextObject).text).toBe('Offering');
    expect(slidesIn(reset.p)[0]).toBe(slidesIn(m.p)[0]);
    // A partial re-import appends to the import log.
    expect(reset.p.source!.log!.split('\n')).toHaveLength(3);
  });

  it('keeps the Bottom-Third Stream text and the outgoing MIDI cues through a re-import and a Reset slide', () => {
    const cue = { id: 'm1', channel: 1, type: 'noteOn' as const, number: 64, value: 127 };
    // A strap text, an emptied strap (it silences the lower third) and MIDI cues set in the Slide panel.
    const s0 = native(0, [text('a', 'Welcome', { origin: PPTX })], { bottomThirdText: 'Welcome, friends' });
    const trigger = { kind: 'preset' as const, presetId: 'lights-half' };
    const s1 = native(1, [text('b', 'Offering', { origin: PPTX })], {
      bottomThirdText: '',
      midiCues: [cue],
      midi: trigger,
    });
    const p = presentation([[s0, s1]], {
      native: { version: 1, slides: 2, native: 2, hybrid: 0, picture: 0 },
    });
    const f = fresh(
      [
        [0, [text('A', 'Welcome!')]],
        [1, [text('B', 'Offering!')]],
      ],
      { whole: true, source: { kind: 'pptx', fileId: DECK, log: 'converted again' } },
    );
    const m = mergeReimport(p, f, {}, noTags);
    expect(m.counts.regenerated).toBe(2);
    const [a, b] = slidesIn(m.p);
    expect((a!.objects[0] as TextObject).text).toBe('Welcome!');
    expect(a!.bottomThirdText).toBe('Welcome, friends');
    expect(b!.bottomThirdText).toBe('');
    expect(b!.midiCues).toEqual([cue]);
    expect(b!.midi).toEqual(trigger);
    // 'Reset slide from PowerPoint' rebuilds the slide's objects and keeps its settings the same way.
    const reset = mergeReimport(m.p, { ...f, whole: false }, { slideIds: [b!.id], reset: [b!.id] }, noTags);
    const r = slidesIn(reset.p)[1]!;
    expect(r.bottomThirdText).toBe('');
    expect(r.midiCues).toEqual([cue]);
    expect(r.midi).toEqual(trigger);
  });

  it('leaves a slide alone that the converter would write again as it is', () => {
    // Version 2 added the art; a fresh conversion is version 1 again, waiting for LibreOffice.
    const art = image('art', 'art-picture', { locked: true, origin: { src: 'pptx', role: 'art' } });
    const hybrid = native(0, [text('a', 'Chart', { origin: PPTX }), art], {}, { class: 'hybrid' });
    const p = presentation([[hybrid]]);
    const f = fresh([[0, [text('A', 'Chart')], {}]]);
    f.slides[0]!.slide.pptx = { ...f.slides[0]!.slide.pptx!, class: 'hybrid', pending: true };
    expect(mergeReimport(p, f, {}, noTags).p).toBe(p);
    // Unless it is reset, or LibreOffice failed on it: then it waits for LibreOffice again, with its plan.
    const plan: PptxLoSlide = {
      slideId: f.slides[0]!.slide.id,
      index: 0,
      shown: 0,
      class: 'hybrid',
      digest: 'v1',
      art: { elements: [], box: BOX, at: 1, replaces: [], text: '' } as never,
    };
    f.lo = [plan];
    const failed = presentation([[{ ...hybrid, pptx: { ...hybrid.pptx!, failed: true } }]]);
    const m = mergeReimport(failed, f, {}, noTags);
    expect(m.counts.regenerated).toBe(1);
    const sl = slidesIn(m.p)[0]!;
    expect(sl.pptx).toMatchObject({ pending: true, class: 'hybrid' });
    expect(sl.pptx!.failed).toBeUndefined();
    expect(m.lo).toEqual([{ ...plan, slideId: hybrid.id, digest: sl.pptx!.digest }]);
  });

  it('replaces legacy picture pages by their deck slides, by the shown-slide page rule', () => {
    const over = text('mine', 'Coffee after the service');
    const p = presentation([[page(1, [over], { notes: '' }), page(2, [], { notes: 'Pass the plate.' })]], {
      renderer: 'libreoffice',
    });
    // Deck slide 2 is hidden: LibreOffice printed slides 1 and 3 as pages 1 and 2.
    const f = fresh(
      [
        [0, [text('A', 'Welcome home')], { notes: 'Greet everyone' }],
        [1, [text('B', 'Prayer requests')], { hidden: true }],
        [2, [text('C', 'Offering')], { notes: 'Deck notes' }],
      ],
      { backgroundMediaId: 'deck-bg' },
    );
    const m = mergeReimport(p, f, {}, noTags);
    expect(m.counts).toEqual({ regenerated: 0, keptEdited: 0, replaced: 2, userObjects: 1 });
    const [one, two] = slidesIn(m.p);
    expect(one!.id).toBe(slidesIn(p)[0]!.id);
    expect(one!.imported).toBeUndefined();
    expect(one!.objects.map((o) => o.id)).toEqual(['A', 'mine']);
    expect(one).toMatchObject({ notes: 'Greet everyone', pptx: { index: 0, shown: 0, fileId: DECK } });
    expect(two!.objects.map((o) => (o as TextObject).text)).toEqual(['Offering']);
    expect(two).toMatchObject({ notes: 'Pass the plate.', pptx: { index: 2, shown: 1 } });
    // The deck's one background is the presentation's again: every slide came from the deck.
    expect(m.p.backgroundMediaId).toBe('deck-bg');
    expect(one!.backgroundMediaId).toBeUndefined();
    // It is a native import now (the follow-ups and the editor treat it as one).
    expect(m.p.source).toMatchObject({
      kind: 'pptx',
      renderer: 'libreoffice',
      native: { version: CONVERTER_VERSION, slides: 2, native: 2, hybrid: 0, picture: 0 },
    });
  });

  it('keeps a legacy page whose deck slide is a picture again, and a page it cannot place', () => {
    const p = presentation([[page(1), page(7)]]);
    const f = fresh([[0, [], {}]]);
    f.slides[0]!.slide.pptx = { ...f.slides[0]!.slide.pptx!, class: 'picture', pending: true };
    const m = mergeReimport(p, f, {}, noTags);
    expect(m.p).toBe(p);
    expect(m.counts.replaced).toBe(0);
  });

  it('gives a background to the slides that took it when others stay as they are', () => {
    const p = presentation([[page(1), Slide.parse({ id: newId(), objects: [text('x', 'Typed')] })]]);
    const f = fresh([[0, [text('A', 'Welcome')]]], { backgroundMediaId: 'deck-bg' });
    const m = mergeReimport(p, f, {}, noTags);
    expect(m.p.backgroundMediaId).toBeUndefined();
    expect(slidesIn(m.p)[0]!.backgroundMediaId).toBe('deck-bg');
    expect(slidesIn(m.p)[1]!.backgroundMediaId).toBeUndefined();
  });

  it('replaces a made-editable slide’s page picture and the boxes that repeat the deck, keeping the rest', () => {
    const tagged = tagsOf({ pg: ['document'] });
    const made = Slide.parse({
      id: newId(),
      objects: [
        image('bottom', 'pg'),
        text('same', 'Offering'),
        text('spaced', ' Offering\n'),
        text('edited', 'Offering (second service)'),
        shape('logo'),
      ],
      notes: 'Pass the plate.',
    });
    const p = presentation([[page(1), made]]);
    const f = fresh([
      [0, [text('A', 'Welcome')]],
      [1, [text('C', 'Offering')]],
    ]);
    f.texts = [
      { index: 0, texts: ['Welcome'] },
      { index: 1, texts: ['Offering'] },
    ];
    // By its picture's name ('<title> – 2': page 2), else by the deck slide its boxes repeat.
    for (const names of [(id: string) => (id === 'pg' ? 'Sunday – 2' : undefined), undefined]) {
      const m = mergeReimport(p, f, {}, tagged, names);
      expect(m.counts).toEqual({ regenerated: 0, keptEdited: 0, replaced: 2, userObjects: 2 });
      const sl = slidesIn(m.p)[1]!;
      expect(sl.id).toBe(made.id);
      expect(sl.objects.map((o) => o.id)).toEqual(['C', 'edited', 'logo']);
      expect(sl.notes).toBe('Pass the plate.');
      expect(sl.pptx).toMatchObject({ index: 1 });
    }
    // 'Keep as it is' in the dialog.
    const kept = mergeReimport(p, f, { keep: [made.id] }, tagged);
    expect(slidesIn(kept.p)[1]).toBe(made);
    // A made-editable slide whose deck slide is unknown (no name, no matching text) stays.
    const lone = Slide.parse({ id: newId(), objects: [image('bottom', 'pg'), text('t', 'Elsewhere')] });
    const other = mergeReimport(presentation([[lone]]), f, {}, tagged);
    expect(other.counts.replaced).toBe(0);
  });

  it('keeps a made-editable slide whose text box the volunteer corrected, instead of doubling its text', () => {
    const tagged = tagsOf({ pg: ['document'] });
    const at = (y: number) => ({ x: 100, y, w: 1200, h: 150, rotation: 0 });
    // The old 'Make editable': the page picture at the bottom, the extracted boxes on top; the volunteer
    // then fixed the date ('12 May' in the deck), the reason the slide was made editable.
    const made = Slide.parse({
      id: newId(),
      objects: [
        image('page', 'pg'),
        text('t1', 'Potluck on Sunday', { box: at(100) }),
        text('t2', 'Sunday 26 May, after the service', { box: { ...at(300), x: 104, w: 1190 } }),
        text('mine', 'Bring a dish', { box: at(700) }),
      ],
    });
    const p = presentation([[made]]);
    const f = fresh([
      [
        0,
        [
          text('A', 'Potluck on Sunday', { box: at(100) }),
          text('B', 'Sunday 12 May, after the service', { box: at(300) }),
        ],
      ],
    ]);
    f.texts = [
      {
        index: 0,
        texts: ['Potluck on Sunday', 'Sunday 12 May, after the service'],
        boxes: [
          { text: 'Potluck on Sunday', box: at(100) },
          { text: 'Sunday 12 May, after the service', box: at(300) },
        ],
      },
    ];
    const names = (id: string) => (id === 'pg' ? 'Sunday – 1' : undefined);
    const m = mergeReimport(p, f, {}, tagged, names);
    // Kept as it is: the rebuild would bring '12 May' back, and keeping the box on top would show both.
    expect(m.p).toBe(p);
    expect(m.counts).toEqual({ regenerated: 0, keptEdited: 1, replaced: 0, userObjects: 0 });
    // Reset: the slide is rebuilt and the corrected box goes with the page picture (nothing doubled); the
    // box the volunteer added elsewhere stays on top.
    const r = mergeReimport(p, f, { reset: [made.id] }, tagged, names);
    const texts = slidesIn(r.p)[0]!.objects.map((o) => (o.type === 'text' ? o.text : o.id));
    expect(texts).toEqual(['Potluck on Sunday', 'Sunday 12 May, after the service', 'Bring a dish']);
    expect(r.counts).toMatchObject({ replaced: 1, userObjects: 1 });
    // Unedited boxes (the deck's text at the deck's place) are replaced as before.
    const plain = Slide.parse({
      id: newId(),
      objects: [image('page', 'pg'), text('t1', 'Potluck on Sunday', { box: at(100) })],
    });
    const q = mergeReimport(presentation([[plain]]), f, {}, tagged, names);
    expect(q.counts).toMatchObject({ replaced: 1, keptEdited: 0, userObjects: 0 });
    expect(samePlace(at(300), { ...at(300), x: 104, w: 1190 })).toBe(true);
    expect(samePlace(at(300), at(700))).toBe(false);
  });

  it('objects added in ordo never make a slide edited, before or after a re-import kept them on top', () => {
    const user = shape('mine', { fill: { r: 255, g: 0, b: 0, a: 1 } });
    const s0 = native(0, [text('a', 'Welcome', { origin: PPTX })]);
    s0.objects.push(user);
    expect(unedited(s0)).toBe(true);
    const f = fresh([[0, [text('A', 'Welcome!')]]]);
    const after = slidesIn(mergeReimport(presentation([[s0]]), f, {}, noTags).p)[0]!;
    expect(after.objects.map((o) => o.id)).toEqual(['A', 'mine']);
    expect(unedited(after)).toBe(true);
    // The volunteer moves or deletes their own shape: still unedited, so the next re-import rebuilds it.
    const moved: Slide = {
      ...after,
      objects: after.objects.map((o) => (o.id === 'mine' ? { ...o, box: { ...o.box, x: 400 } } : o)),
    };
    const deleted: Slide = { ...after, objects: after.objects.filter((o) => o.id !== 'mine') };
    expect(unedited(moved)).toBe(true);
    expect(unedited(deleted)).toBe(true);
    expect(planReimport(presentation([[moved]]), {}, noTags).slides[0]!.action).toBe('regenerate');
    const again = mergeReimport(presentation([[moved]]), fresh([[0, [text('A2', 'Welcome!!')]]]), {}, noTags);
    expect(slidesIn(again.p)[0]!.objects.map((o) => o.id)).toEqual(['A2', 'mine']);
    // An edit of an imported object still counts.
    const typed: Slide = {
      ...after,
      objects: after.objects.map((o) =>
        o.id === 'A' ? { ...o, text: 'Welcome, friends' } : o,
      ) as SlideObject[],
    };
    expect(unedited(typed)).toBe(false);
  });

  it('B4: maps a lyric box across the translation role (a deck imported before B4, or re-marked in the editor)', () => {
    const s0 = native(0, [
      text('en', 'Amazing grace', { origin: { src: 'pptx', shapeId: 2, role: 'body', ph: 'body:1' } }),
      text('es', 'Sublime gracia', { origin: { src: 'pptx', shapeId: 3, role: 'body', ph: 'body:2' } }),
      text('pic', 'x', { origin: { src: 'pptx', shapeId: 4, role: 'shape' } }),
    ]);
    // The volunteer chose the second language as the lyric box; the converter now marks it 'translation'.
    const picked: Slide = { ...s0, lyricObjectId: 'es' };
    const f = fresh([
      [
        0,
        [
          text('EN', 'Amazing grace!', { origin: { src: 'pptx', shapeId: 2, role: 'body', ph: 'body:1' } }),
          text('ES', 'Sublime gracia!', {
            origin: { src: 'pptx', shapeId: 3, role: 'translation', ph: 'body:2' },
          }),
          text('PIC', 'x', { origin: { src: 'pptx', shapeId: 4, role: 'shape' } }),
          text('NEW', 'A box added to the deck', { origin: { src: 'pptx', shapeId: 5, role: 'text' } }),
        ],
      ],
    ]);
    const r = mergeReimport(presentation([[picked]]), f, { reset: [picked.id] }, noTags);
    expect(slidesIn(r.p)[0]!.lyricObjectId).toBe('ES');
  });

  it('keeps the lyric box the volunteer chose, mapped to the fresh object of the same shape', () => {
    const s0 = native(0, [
      text('title', 'Amazing grace', { origin: { src: 'pptx', shapeId: 2, role: 'title' } }),
      text('body', 'How sweet the sound', { origin: { src: 'pptx', shapeId: 3, role: 'body' } }),
    ]);
    const picked: Slide = { ...s0, lyricObjectId: 'body' };
    expect(unedited(picked)).toBe(true);
    const f = fresh([
      [
        0,
        [
          text('T', 'Amazing grace', { origin: { src: 'pptx', shapeId: 2, role: 'title' } }),
          text('B', 'How sweet the sound!', { origin: { src: 'pptx', shapeId: 3, role: 'body' } }),
        ],
      ],
    ]);
    const m = mergeReimport(presentation([[picked]]), f, {}, noTags);
    expect(slidesIn(m.p)[0]!.lyricObjectId).toBe('B');
    // 'Reset slide' keeps it too; without shape ids it goes by order among the imported text boxes.
    const r = mergeReimport(presentation([[picked]]), f, { reset: [picked.id] }, noTags);
    expect(slidesIn(r.p)[0]!.lyricObjectId).toBe('B');
    const bare = native(0, [
      text('t', 'Amazing grace', { origin: PPTX }),
      text('b', 'How sweet', { origin: PPTX }),
    ]);
    const f2 = fresh([[0, [text('T', 'Amazing grace'), text('B', 'How sweet the sound')]]]);
    const m2 = mergeReimport(presentation([[{ ...bare, lyricObjectId: 'b' }]]), f2, {}, noTags);
    expect(slidesIn(m2.p)[0]!.lyricObjectId).toBe('B');
    // A converter that writes the slide again as it is: nothing changes (the choice is not an edit).
    const same = native(0, [
      text('T', 'Amazing grace', { origin: { src: 'pptx', shapeId: 2, role: 'title' } }),
      text('B', 'How sweet the sound!', { origin: { src: 'pptx', shapeId: 3, role: 'body' } }),
    ]);
    const chosen = { ...same, lyricObjectId: 'B' };
    const p3 = presentation([[chosen]]);
    const f3 = fresh([
      [
        0,
        [
          text('T2', 'Amazing grace', { origin: { src: 'pptx', shapeId: 2, role: 'title' } }),
          text('B2', 'How sweet the sound!', { origin: { src: 'pptx', shapeId: 3, role: 'body' } }),
        ],
      ],
    ]);
    expect(mergeReimport(p3, f3, {}, noTags).p).toBe(p3);
  });

  it('0.17.0 Q3: a lock is not an edit, and a re-import carries it to the fresh object of the same shape id', () => {
    const imported = native(0, [
      text('title', 'Amazing grace', { origin: { src: 'pptx', shapeId: 2, role: 'title' } }),
      text('body', 'How sweet the sound', { origin: { src: 'pptx', shapeId: 3, role: 'body' } }),
      text('foot', 'Verse 1', { origin: { src: 'pptx', shapeId: 4, role: 'text' } }),
    ]);
    // The volunteer locks two of them in the editor: the digest still matches (locking is not an edit).
    const locked: Slide = {
      ...imported,
      objects: imported.objects.map((o) =>
        o.id === 'title'
          ? { ...o, lock: 'all' as const }
          : o.id === 'body'
            ? { ...o, lock: 'position' as const }
            : o,
      ),
    };
    expect(unedited(locked)).toBe(true);
    const f = fresh([
      [
        0,
        [
          text('T', 'Amazing grace', { origin: { src: 'pptx', shapeId: 2, role: 'title' } }),
          text('B', 'How sweet the sound!', { origin: { src: 'pptx', shapeId: 3, role: 'body' } }),
          text('F', 'Verse 1', { origin: { src: 'pptx', shapeId: 4, role: 'text' } }),
          text('N', 'A box added to the deck', { origin: { src: 'pptx', shapeId: 5, role: 'text' } }),
        ],
      ],
    ]);
    const locks = (s: Slide) => s.objects.map((o) => [o.id, o.lock]);
    for (const req of [{}, { reset: [locked.id] }]) {
      const out = slidesIn(mergeReimport(presentation([[locked]]), f, req, noTags).p)[0]!;
      expect(locks(out)).toEqual([
        ['T', 'all'],
        ['B', 'position'],
        ['F', undefined],
        ['N', undefined],
      ]);
      // The carried lock is not an edit either: the rebuilt slide reads as unedited.
      expect(unedited(out)).toBe(true);
    }
    // Without a lock nothing is carried: the fresh objects are as the converter wrote them.
    const plain = slidesIn(mergeReimport(presentation([[imported]]), f, {}, noTags).p)[0]!;
    expect(plain.objects.every((o) => !('lock' in o))).toBe(true);
  });

  it('a LibreOffice patch keeps a slide with an object added in ordo unedited', () => {
    const chart = text('chart-text', 'Q3 giving', { origin: PPTX });
    const v1 = native(
      0,
      [text('title', 'Giving', { origin: PPTX }), chart],
      {},
      { class: 'hybrid', pending: true },
    );
    const withMine: Slide = { ...v1, objects: [...v1.objects, shape('mine')] };
    expect(unedited(withMine)).toBe(true);
    const lo = {
      slideId: v1.id,
      index: 0,
      shown: 0,
      class: 'hybrid' as const,
      digest: v1.pptx!.digest!,
      art: { elements: [], box: BOX, at: 1, replaces: ['chart-text'], text: 'Q3 giving' },
      replaced: [['chart-text', digestOf([chart])]] as [string, string][],
    } as PptxLoSlide;
    const patched = patchSlide(withMine, lo, { art: { mediaId: 'art-1', box: BOX } }, DECK);
    expect(patched.objects.map((o) => o.id)).not.toContain('chart-text');
    expect(patched.objects.map((o) => o.id)).toContain('mine');
    expect(unedited(patched)).toBe(true);
    expect(planReimport(presentation([[patched]]), {}, noTags).slides[0]!.action).toBe('regenerate');
  });

  it('counts the bytes of the slides a re-import keeps for the size budget of those it builds', () => {
    const big = native(0, [text('a', 'x'.repeat(5000), { origin: PPTX })]);
    const pg = page(2);
    const mine = Slide.parse({ id: newId(), objects: [text('m', 'y'.repeat(3000))] });
    const p = presentation([[big, pg, mine]]);
    const bytes = (sl: Slide) => Buffer.byteLength(JSON.stringify(sl));
    // 'Make editable' on the page: every other slide stays and shares the budget.
    const one = planReimport(p, { slideIds: [pg.id] }, noTags);
    expect(keptBytes(p, one, true)).toBe(bytes(big) + bytes(mine));
    // A whole re-import converts every deck slide: only the slides not from the deck are kept.
    expect(keptBytes(p, planReimport(p, {}, noTags), false)).toBe(bytes(mine));
  });

  it('places legacy pages and made-editable pictures on deck slides', () => {
    const tagged = tagsOf({ pg: ['document'] });
    const made = Slide.parse({ id: 'm', objects: [image('b', 'pg')] });
    const p = presentation([[page(1), page(2), made]], { renderer: 'libreoffice' });
    const listed = [
      { index: 0, hidden: false, shown: 0 },
      { index: 1, hidden: true },
      { index: 2, hidden: false, shown: 1 },
      { index: 3, hidden: false, shown: 2 },
    ];
    const at = deckIndexes(p, listed, tagged, (id) => (id === 'pg' ? 'Sunday – 3' : undefined));
    expect([...at.values()]).toEqual([0, 2, 3]);
    expect(pageFromName('Easter – 12')).toBe(12);
    expect(pageFromName('Easter - 3')).toBe(3);
    expect(pageFromName('Easter')).toBeUndefined();
    expect(pageFromName('Easter – 0')).toBeUndefined();
  });
});

describe('reimport.ts helpers', () => {
  it("tells the pages 'Make editable' rebuilds from the deck by their class, never their note", () => {
    const imported = { fileId: DECK, page: 1, imageMediaId: 'm' };
    // Version 2 on purpose: slides as an older converter (before Q24.b) stored them, the ones a rebuild may replace.
    const v2 = (cls: 'native' | 'hybrid' | 'picture', fileId = DECK) =>
      native(0, [], { imported }, { class: cls, fileId, version: 2, notes: ['anything'] });
    // LibreOffice's page a native import stored (version 2), and a legacy page, of the stored deck.
    expect(rebuildsFromDeck(v2('picture'), DECK)).toBe(true);
    expect(rebuildsFromDeck(Slide.parse({ id: newId(), objects: [], imported }), DECK)).toBe(true);
    // Not a native or hybrid slide, nor a page of another deck.
    expect(rebuildsFromDeck(v2('native'), DECK)).toBe(false);
    expect(rebuildsFromDeck(v2('hybrid'), DECK)).toBe(false);
    expect(rebuildsFromDeck(v2('picture', 'other-deck'), DECK)).toBe(false);
    expect(rebuildsFromDeck(Slide.parse({ id: newId(), objects: [], imported }), 'other-deck')).toBe(false);
  });

  it('queueReimport puts only the fields asked for in the payload', () => {
    const queued: unknown[] = [];
    const jobs = {
      enqueue: (kind: string, payload: unknown, cls: string) => {
        queued.push([kind, payload, cls]);
        return { id: 'j', kind } as Job;
      },
    };
    queueReimport({ jobs } as never, 'p1', 'h', { slideIds: ['s1'] }, 'edit');
    queueReimport({ jobs } as never, 'p2', 'h', {}, undefined, { extendBackgrounds: false });
    expect(queued).toEqual([
      ['pptx-reimport', { presentationId: 'p1', hash: 'h', by: 'edit', slideIds: ['s1'] }, 'light'],
      ['pptx-reimport', { presentationId: 'p2', hash: 'h', options: { extendBackgrounds: false } }, 'light'],
    ]);
    expect(PPTX_JOBS.reimport).toBe('pptx-reimport');
    expect(PPTX_JOB_CLASS['pptx-reimport']).toBe('light');
  });

  it("Reset slide's rasters 'off' travels in the payload only with slide ids (RS5, Q57.d)", () => {
    const queued: { payload: Record<string, unknown> }[] = [];
    const jobs = {
      enqueue: (_k: string, payload: Record<string, unknown>) => {
        queued.push({ payload });
        return { id: 'j' } as Job;
      },
    };
    queueReimport({ jobs } as never, 'p1', 'h', { slideIds: ['s1'], reset: ['s1'], rasters: 'off' });
    queueReimport({ jobs } as never, 'p1', 'h', { rasters: 'off' });
    expect(queued[0]!.payload.rasters).toBe('off');
    expect(queued[1]!.payload.rasters).toBeUndefined();
  });

  it('reads the first import’s options and the pictures earlier follow-ups stored', () => {
    const db = (rows: unknown[]) => ({ prepare: () => ({ get: () => rows[0], all: () => rows }) });
    const options = importOptionsOf(
      {
        lib: {
          db: db([{ payload: JSON.stringify({ options: { extendBackgrounds: false, x: 1 } }) }]),
        },
      } as never,
      'p',
      'h',
    );
    expect(options).toEqual({ extendBackgrounds: false });
    expect(importOptionsOf({ lib: { db: db([]) } } as never, 'p', 'h')).toBeUndefined();

    const elements = [{ shapeId: 4 }];
    const earlier = {
      payload: JSON.stringify({
        hash: 'h',
        slides: [
          { slideId: 's1', index: 0, shown: 0, class: 'hybrid', art: { elements } },
          { slideId: 's2', index: 1, shown: 1, class: 'picture' },
          { slideId: 's3', index: 2, shown: 2, class: 'hybrid', art: { elements: [{ shapeId: 9 }] } },
        ],
        done: [
          ['s1:art', 'art1'],
          ['s2:page', 'page2'],
          ['s3:art', 'art3'],
          ['mf:ppt/media/image1.emf', 'mf1'],
          ['mf:ppt/media/other.emf', 'mf2'],
          ['s1:gone', 'gone'],
        ],
        placed: [
          ['s1:art', BOX],
          ['s3:art', BOX],
        ],
      }),
    };
    const lib = { db: db([earlier]), media: { get: (id: string) => (id === 'gone' ? undefined : { id }) } };
    const plans: PptxLoSlide[] = [
      { slideId: 's1', index: 0, shown: 0, class: 'hybrid', digest: 'd', art: { elements } as never },
      { slideId: 's2', index: 1, shown: 1, class: 'picture', digest: 'd' },
      // The art of a slide whose elements changed is drawn again.
      { slideId: 's3', index: 2, shown: 2, class: 'hybrid', digest: 'd', art: { elements } as never },
      {
        slideId: 's4',
        index: 3,
        shown: 3,
        class: 'native',
        digest: 'd',
        metafiles: [['ppt/media/image1.emf', ['o']]],
      },
    ];
    expect(earlierWork({ lib } as never, 'p', 'h', plans)).toEqual({
      done: [
        ['s1:art', 'art1'],
        ['s2:page', 'page2'],
        ['mf:ppt/media/image1.emf', 'mf1'],
      ],
      placed: [['s1:art', BOX]],
    });
    expect(earlierWork({ lib } as never, 'p', 'another-deck', plans)).toEqual({});
  });
});

// ── Through the hub: the job on the real pool ───────────────────────────────────────────────────────────

const EMU = 914_400;
const enc = new TextEncoder();
const NS = `xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"`;
const WELCOME = 'Welcome home';
const PRAYER = 'Prayer requests';
const OFFERING = 'Offering';

let hub: TestHub;
let ed: Client;
let dir: string;
let hash: string;
let photo: Uint8Array;

const box = (id: number, t: string, y = 1) =>
  sp({ id, x: EMU, y: y * EMU, cx: 8 * EMU, cy: EMU, txBox: true, txBody: body(para(run(t))) });

/** Speaker notes for deck slide `n` (1-based). */
function withNotes(parts: Map<string, Uint8Array>, n: number, t: string): void {
  parts.set(
    `ppt/notesSlides/notesSlide${n}.xml`,
    enc.encode(
      `<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
        `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>` +
        `<p:txBody><a:bodyPr/>${para(run(t))}</p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
    ),
  );
}

beforeAll(async () => {
  hub = await startHub();
  ed = await login(hub.url, EDIT_PIN);
  dir = tempDir('ordo-reimport-');
  mkdirSync(join(dir, 'media'), { recursive: true });
  photo = await readFile(
    ffmpeg(join(dir, 'media'), 'photo.png', ['-f', 'lavfi', '-i', 'color=c=red:s=320x180', '-frames:v', '1']),
  );
  // Three slides, the second hidden: LibreOffice printed slides 1 and 3 as pages 1 and 2.
  const parts = buildDeck({
    slides: [
      {
        shapes: box(2, WELCOME) + sp({ id: 3, x: 0, y: 5 * EMU, cx: EMU, cy: EMU, fill: solid('336699') }),
        rels: [{ id: 'rId8', type: 'notesSlide', target: '../notesSlides/notesSlide1.xml' }],
      },
      { shapes: box(2, PRAYER), hidden: true },
      {
        shapes:
          box(2, OFFERING) + pic({ id: 4, x: 5 * EMU, y: 2 * EMU, cx: 3 * EMU, cy: 2 * EMU, rId: 'rId2' }),
        rels: [imageRel('rId2', '../media/image1.png')],
      },
    ],
    media: { 'ppt/media/image1.png': photo },
  });
  withNotes(parts, 1, 'Greet everyone');
  hash = await storeDeck(hub, await zipDeck(parts, dir));
}, 60_000);
afterAll(async () => {
  await hub?.cleanup();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** A page picture as the 'Pictures (LibreOffice)' import stored it: tagged 'document', '<title> – N'. */
async function pagePicture(n: number): Promise<string> {
  const file = ffmpeg(join(dir, 'media'), `page-${n}.png`, [
    '-f',
    'lavfi',
    '-i',
    `color=c=gray:s=192x108`,
    '-frames:v',
    '1',
  ]);
  const m = await hub.media.addReadyImage(file, `Sunday – ${n}`, {
    width: 1920,
    height: 1080,
    tags: ['document'],
  });
  return m.id;
}

/**
 * A presentation as an older build imported the deck as pictures: page 1 with a box added over it, page 2
 * made editable by the older 'Make editable' (the page picture at the bottom, the extracted text over it,
 * the page record gone) with a shape added, and a slide typed in ordo.
 */
async function legacy(): Promise<Presentation> {
  const sid = newId();
  const p: Presentation = {
    id: newId(),
    rev: 1,
    title: 'Sunday',
    kind: 'slides',
    meta: { tags: [] },
    sections: [
      {
        id: sid,
        label: 'Slides',
        short: 'S',
        slides: [
          Slide.parse({
            id: newId(),
            objects: [text(newId(), 'Coffee after the service')],
            imported: { fileId: hash, page: 1, imageMediaId: await pagePicture(1), textAligned: true },
          }),
          Slide.parse({
            id: newId(),
            objects: [image(newId(), await pagePicture(2)), text(newId(), OFFERING), shape(newId())],
            notes: 'Pass the plate.',
          }),
          Slide.parse({ id: newId(), objects: [text(newId(), 'Typed in ordo')] }),
        ],
      },
    ],
    arrangements: [{ id: newId(), name: 'Default', sectionIds: [sid, sid] }],
    source: { kind: 'pptx', fileId: hash, renderer: 'libreoffice' },
    archived: false,
  };
  return hub.lib.savePresentation(p, { create: true, by: 'pptx-import' });
}

async function reimport(id: string, req: Record<string, unknown> = {}): Promise<Job> {
  const res = await ed.fetch(`/presentations/${id}/pptx-reimport`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req),
  });
  expect(res.status, await res.clone().text()).toBe(202);
  const job = await waitJob(hub, ((await res.json()) as Job).id, 120_000);
  expect(job.state, `${job.error}\n${job.log.join('\n')}`).toBe('done');
  return job;
}

const textsOf = (s: Slide) => s.objects.filter((o) => o.type === 'text').map((o) => (o as TextObject).text);

describe("'Re-import from PowerPoint' through the hub", () => {
  it('makes a legacy picture deck and a made-editable slide editable, as one revision, nothing doubled', async () => {
    const before = await legacy();
    const [page1, made, typed] = slidesOf(before);
    const plan = await ed.json<PptxReimportPlan>(`/presentations/${before.id}/pptx-reimport`);
    expect(plan.slides.map((s) => [s.kind, s.action])).toEqual([
      ['page', 'replace'],
      ['made-editable', 'replace'],
      ['other', 'keep'],
    ]);

    const job = await reimport(before.id);
    const result = job.result as PptxReimportResult;
    expect(result).toEqual({
      presentationId: before.id,
      rev: before.rev + 1,
      regenerated: 0,
      keptEdited: 0,
      replaced: 2,
      userObjects: 2,
    });
    const after = hub.lib.presentations.must(before.id);
    expect(after.rev).toBe(before.rev + 1);
    expect(hub.lib.revisions(before.id).find((r) => r.rev === after.rev)?.savedBy).toBe(REIMPORT_BY);
    // Slide ids, sections and the arrangement are kept; the typed slide is untouched.
    expect(after.sections.map((s) => s.id)).toEqual(before.sections.map((s) => s.id));
    expect(after.arrangements).toEqual(before.arrangements);
    const [one, two, three] = slidesOf(after);
    expect([one!.id, two!.id, three!.id]).toEqual([page1!.id, made!.id, typed!.id]);
    expect(three).toEqual(typed);
    // Page 1 is deck slide 1, native, the box added over the page on top; its notes come from the deck.
    expect(one!.imported).toBeUndefined();
    expect(one!.pptx).toMatchObject({ fileId: hash, index: 0, shown: 0, class: 'native' });
    expect(one!.objects.at(-1)).toEqual(page1!.objects[0]);
    expect(textsOf(one!)).toEqual([WELCOME, 'Coffee after the service']);
    expect(one!.notes).toBe('Greet everyone');
    // Page 2 is deck slide 3 (slide 2 is hidden): the page picture and the repeated box are gone, the
    // shape stays on top, and its own notes are kept. Nothing is doubled.
    expect(two!.pptx).toMatchObject({ index: 2, shown: 1 });
    expect(textsOf(two!)).toEqual([OFFERING]);
    expect(
      two!.objects.some((o) => o.type === 'image' && o.mediaId === (made!.objects[0] as ImageObject).mediaId),
    ).toBe(false);
    expect(two!.objects.filter((o) => o.type === 'image')).toHaveLength(1);
    expect(two!.objects.at(-1)).toEqual(made!.objects[2]);
    expect(two!.notes).toBe('Pass the plate.');
    for (const s of [one!, two!]) {
      expect(unedited(s)).toBe(true);
      for (const o of s.objects.slice(0, -1)) expect(o.origin?.src).toBe('pptx');
    }
    expect(after.source).toMatchObject({ kind: 'pptx', fileId: hash, native: { slides: 2, native: 2 } });
    expect(after.source!.log).toContain('re-imported from PowerPoint: 0 slide(s) rebuilt, 2 legacy slide(s)');

    // Again: nothing to change, nothing saved.
    const again = (await reimport(before.id)).result as PptxReimportResult;
    expect(again.rev).toBeUndefined();
    expect(hub.lib.presentations.must(before.id).rev).toBe(after.rev);
  }, 180_000);

  it('keeps edited native slides unless reset, and the objects added in ordo on top', async () => {
    const queued = hub.imports.pptx.queueNative(hash, 'Sunday.pptx');
    const imp = await waitJob(hub, queued.id, 120_000);
    expect(imp.state, imp.log.join('\n')).toBe('done');
    const p0 = hub.lib.presentations.must((imp.result as { presentationId: string }).presentationId);
    const [s0, s1] = slidesOf(p0);
    const t0 = s0!.objects.findIndex((o) => o.type === 'text');
    const edited: Slide = {
      ...s0!,
      objects: s0!.objects.map((o, i) => (i === t0 ? { ...(o as TextObject), text: 'Welcome back' } : o)),
    };
    const added: Slide = { ...s1!, objects: [...s1!.objects, text(newId(), 'Added in ordo')] };
    const p1 = hub.lib.savePresentation(
      {
        ...p0,
        sections: p0.sections.map((sec) => ({ ...sec, slides: [edited, added, ...sec.slides.slice(2)] })),
      },
      { expectedRev: p0.rev, by: 'edit' },
    );
    // Nothing the converter would write differently: the edited slide is kept, nothing is saved.
    const r1 = (await reimport(p1.id)).result as PptxReimportResult;
    expect(r1).toMatchObject({ regenerated: 0, keptEdited: 1, replaced: 0 });
    expect(r1.rev).toBeUndefined();
    // 'Reset slide from PowerPoint' on the edited slide.
    const r2 = (await reimport(p1.id, { slideIds: [s0!.id], reset: [s0!.id] })).result as PptxReimportResult;
    expect(r2).toMatchObject({ regenerated: 1, keptEdited: 0, rev: p1.rev + 1 });
    const p2 = hub.lib.presentations.must(p1.id);
    const [r0, r1s] = slidesOf(p2);
    expect(r0!.id).toBe(s0!.id);
    expect(textsOf(r0!)).toEqual([WELCOME]);
    expect(r0!.notes).toBe('Greet everyone');
    expect(r1s).toEqual(slidesOf(p1)[1]);
    expect(textsOf(r1s!).at(-1)).toBe('Added in ordo');
  }, 180_000);

  it("reroutes 'Make editable' on a legacy page to the native re-import of that page", async () => {
    const p = await legacy();
    const [page1, made] = slidesOf(p);
    const res = await ed.fetch(`/presentations/${p.id}/slides/${page1!.id}/make-editable`, {
      method: 'POST',
    });
    expect(res.status).toBe(202);
    const queued = (await res.json()) as Job;
    expect(queued.kind).toBe('pptx-reimport');
    const job = await waitJob(hub, queued.id, 120_000);
    expect(job.state, job.log.join('\n')).toBe('done');
    expect(job.result).toMatchObject({ replaced: 1, userObjects: 1 });
    const after = hub.lib.presentations.must(p.id);
    const [one, two] = slidesOf(after);
    expect(one!.pptx).toMatchObject({ index: 0 });
    expect(textsOf(one!)).toEqual([WELCOME, 'Coffee after the service']);
    // Only that page: the made-editable slide is as it was.
    expect(two).toEqual(made);
    // A page whose deck is not stored keeps today's 'Make editable' (text boxes over the picture).
    const pdf = hub.lib.savePresentation(
      {
        ...p,
        id: newId(),
        source: { kind: 'pdf', fileId: hash },
        sections: [
          {
            ...p.sections[0]!,
            slides: [
              Slide.parse({
                id: newId(),
                objects: [],
                imported: {
                  fileId: hash,
                  page: 1,
                  imageMediaId: page1!.imported!.imageMediaId,
                  textBoxes: [{ text: 'Page text', box: BOX }],
                },
              }),
            ],
          },
        ],
      },
      { create: true },
    );
    const slideId = pdf.sections[0]!.slides[0]!.id;
    const legacyRes = await ed.fetch(`/presentations/${pdf.id}/slides/${slideId}/make-editable`, {
      method: 'POST',
    });
    expect(legacyRes.status).toBe(200);
    const converted = (await legacyRes.json()) as Presentation;
    expect(textsOf(converted.sections[0]!.slides[0]!)).toEqual(['Page text']);
  }, 180_000);

  it('refuses without a stored deck, a bad body, and writes nothing while live', async () => {
    const plain = await ed.json<Presentation>('/presentations', { method: 'POST', json: song() });
    expect((await ed.fetch(`/presentations/${plain.id}/pptx-reimport`, { method: 'POST' })).status).toBe(400);
    expect((await ed.fetch(`/presentations/${plain.id}/pptx-reimport`)).status).toBe(400);
    const p = await legacy();
    const bad = await ed.fetch(`/presentations/${p.id}/pptx-reimport`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ everything: true }),
    });
    expect(bad.status).toBe(400);
    // Q57.d: rasters 'off' is for Reset slide: without slide ids it is refused, and only 'off' is a value (RS5).
    for (const body of [
      { rasters: 'off' },
      { slideIds: [], rasters: 'off' },
      { slideIds: ['x'], rasters: 'on' },
    ]) {
      const res = await ed.fetch(`/presentations/${p.id}/pptx-reimport`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(400);
    }

    const op = await login(hub.url, OPERATE_PIN);
    const pl = await ed.json<Playlist>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: newId(), kind: 'presentation', presentationId: p.id }] },
    });
    await op.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
    try {
      expect((await ed.fetch(`/presentations/${p.id}/pptx-reimport`, { method: 'POST' })).status).toBe(423);
      // A job queued before the service began waits: it defers itself and writes nothing.
      const job = hub.imports.pptx.queueReimport(p.id, hash, {});
      const t0 = Date.now();
      while (!hub.jobs.get(job.id).log.some((l) => l.includes('waiting')) && Date.now() - t0 < 10_000)
        await new Promise((r) => setTimeout(r, 20));
      const waiting = hub.jobs.get(job.id);
      expect(waiting.state).toBe('queued');
      expect(waiting.log.join('\n')).toContain('the presentation is live');
      // The same request again joins it.
      expect(hub.imports.pptx.queueReimport(p.id, hash, {}).id).toBe(job.id);
      expect(hub.lib.presentations.must(p.id).rev).toBe(p.rev);
    } finally {
      await op.json('/live/events', { method: 'POST', json: { k: 'endService', at: Date.now() } });
    }
  }, 60_000);

  it("waits for the presentation's LibreOffice follow-up, whose plans name the slides as they are", async () => {
    const p = await legacy();
    const lo = newId();
    const now = new Date().toISOString();
    hub.lib.db
      .prepare(
        `INSERT INTO jobs (id, kind, class, state, progress, payload, log, result, created_at, updated_at)
         VALUES (?, 'pptx-lo', 'heavy', 'running', 0, ?, '[]', NULL, ?, ?)`,
      )
      .run(lo, JSON.stringify({ presentationId: p.id, hash, version: 1, slides: [] }), now, now);
    try {
      const job = hub.imports.pptx.queueReimport(p.id, hash, {});
      const t0 = Date.now();
      while (!hub.jobs.get(job.id).log.some((l) => l.includes('waiting')) && Date.now() - t0 < 10_000)
        await new Promise((r) => setTimeout(r, 20));
      const waiting = hub.jobs.get(job.id);
      expect(waiting.state).toBe('queued');
      expect(waiting.log.join('\n')).toContain('LibreOffice is still drawing part of this presentation');
      expect(hub.lib.presentations.must(p.id).rev).toBe(p.rev);
    } finally {
      hub.lib.db.prepare(`DELETE FROM jobs WHERE id = ?`).run(lo);
    }
  }, 60_000);
});

describe("a table slide an older import stored as LibreOffice's page (M9: every table is the table object)", () => {
  /** The reading plan of 28 rows (`denseTableDeck`): its M6 group passes 64 KB, the table object does not. */
  let plan: string;
  beforeAll(async () => {
    plan = await storeDeck(hub, await zipDeck(denseTableDeck(28), dir, 'plan.pptx'));
  }, 60_000);

  /**
   * A presentation as a hub with LibreOffice stored the deck: its one slide LibreOffice's page (version 2: no
   * objects, the page picture in `imported`), with the note of the build that made it the page.
   */
  async function storedAsPage(note: string): Promise<Presentation> {
    const sid = newId();
    const slide = Slide.parse({
      id: newId(),
      objects: [],
      notes: 'Read one psalm a day.',
      imported: { fileId: plan, page: 1, imageMediaId: await pagePicture(1), textAligned: true },
      pptx: {
        fileId: plan,
        index: 0,
        shown: 0,
        class: 'picture',
        version: CONVERTER_VERSION,
        digest: importDigest([]),
        notes: [note],
        artText: 'Day 1: Psalm 1, verses 1-9',
      },
    });
    return hub.lib.savePresentation(
      {
        id: newId(),
        rev: 1,
        title: 'Reading plan',
        kind: 'slides',
        meta: { tags: [] },
        sections: [{ id: sid, label: 'Slides', short: 'S', slides: [slide] }],
        arrangements: [{ id: newId(), name: 'Default', sectionIds: [sid] }],
        source: { kind: 'pptx', fileId: plan },
        archived: false,
      },
      { create: true, by: 'pptx-import' },
    );
  }

  const tablesOf = (s: Slide) => s.objects.filter((o) => o.type === 'shape' && (o as ShapeObject).table);

  for (const [label, note, req] of [
    // r2b's interim rule (tables-conv's TABLE_PAGE_NOTE; no released build carries it), by a whole re-import.
    ['the interim rule', 'its tables as shapes would be over 64 KB: LibreOffice draws its page', 'all'],
    // main's 64 KB rule (62a1c3a: the M6 group stored plain or minimal kept LibreOffice's page), by Reset slide.
    ["main's 64 KB rule", 'over 64 KB: LibreOffice draws its page', 'reset'],
  ] as const)
    it(`turns a page kept by ${label} into the table object (${req === 'all' ? 're-import' : 'Reset slide'})`, async () => {
      const before = await storedAsPage(note);
      const [page] = slidesOf(before);
      const job = await reimport(before.id, req === 'all' ? {} : { slideIds: [page!.id], reset: [page!.id] });
      expect(job.result).toMatchObject({ regenerated: 1, keptEdited: 0, rev: before.rev + 1 });
      const [one] = slidesOf(hub.lib.presentations.must(before.id));
      expect(one!.id).toBe(page!.id);
      expect(one!.pptx).toMatchObject({ fileId: plan, index: 0, class: 'native' });
      expect(one!.imported).toBeUndefined();
      expect(one!.pptx!.notes ?? []).not.toContain(note);
      expect((one!.pptx!.notes ?? []).some((n) => /LibreOffice draws its page/.test(n))).toBe(false);
      const tables = tablesOf(one!);
      expect(tables).toHaveLength(1);
      expect((tables[0] as ShapeObject).table!.cells).toHaveLength(140);
      expect(one!.notes).toBe('Read one psalm a day.');
      expect(unedited(one!)).toBe(true);
    }, 180_000);
});

describe("'Make editable' on LibreOffice's page a native import stored (version 2): the table, else its text boxes", () => {
  /** The reading plan of 28 rows (`denseTableDeck`): the table object fits 64 KB, its M6 group did not. */
  let plan: string;
  /**
   * Eight boxes of 400 differently coloured runs: over 64 KB with their formatting, so a hub with LibreOffice
   * keeps LibreOffice's page for it (pptx-native.test.ts): a page that is no table.
   */
  let big: string;
  beforeAll(async () => {
    plan = await storeDeck(hub, await zipDeck(denseTableDeck(28), dir, 'plan-me.pptx'));
    const runs = Array.from({ length: 400 }, (_, i) =>
      run(`w${i} `, '', solid(i % 2 ? 'FF0000' : '00FF00')),
    ).join('');
    const shapes = Array.from({ length: 8 }, (_, i) =>
      sp({ id: 2 + i, x: EMU, y: i * 0.6 * EMU, cx: 6 * EMU, cy: EMU / 2, txBody: body(para(runs)) }),
    ).join('');
    big = await storeDeck(hub, await zipDeck(buildDeck({ slides: [{ shapes }] }), dir, 'big-me.pptx'));
  }, 60_000);

  const PAGE_TEXT = {
    text: 'Day 1: Psalm 1',
    box: { x: 120, y: 90, w: 600, h: 60, rotation: 0 },
    fontSizePx: 40,
  };

  /**
   * A presentation whose one slide is LibreOffice's page of `deck`'s first slide as a hub with LibreOffice
   * stored it (version 2: no objects, the page and its extracted text in `imported`), with `note`.
   */
  async function storedPage(deck: string, note: string, title: string): Promise<Presentation> {
    const sid = newId();
    const slide = Slide.parse({
      id: newId(),
      objects: [],
      notes: 'Read one psalm a day.',
      imported: {
        fileId: deck,
        page: 1,
        imageMediaId: await pagePicture(1),
        textBoxes: [PAGE_TEXT],
        textAligned: true,
      },
      pptx: {
        fileId: deck,
        index: 0,
        shown: 0,
        class: 'picture',
        version: CONVERTER_VERSION,
        digest: importDigest([]),
        notes: [note],
      },
    });
    return hub.lib.savePresentation(
      {
        id: newId(),
        rev: 1,
        title,
        kind: 'slides',
        meta: { tags: [] },
        sections: [{ id: sid, label: 'Slides', short: 'S', slides: [slide] }],
        arrangements: [{ id: newId(), name: 'Default', sectionIds: [sid] }],
        source: { kind: 'pptx', fileId: deck },
        archived: false,
      },
      { create: true, by: 'pptx-import' },
    );
  }

  /** 'Make editable' as the operator asks for it: 202 and the re-import job, followed to its end. */
  async function makeEditable(p: Presentation): Promise<Job> {
    const [page] = slidesOf(p);
    const res = await ed.fetch(`/presentations/${p.id}/slides/${page!.id}/make-editable`, { method: 'POST' });
    expect(res.status, 'the route answers 202 and the job').toBe(202);
    const queued = (await res.json()) as Job;
    expect(queued.kind).toBe('pptx-reimport');
    const job = await waitJob(hub, queued.id, 120_000);
    expect(job.state, `${job.error}\n${job.log.join('\n')}`).toBe('done');
    return job;
  }

  const tablesOf = (s: Slide) => s.objects.filter((o) => o.type === 'shape' && (o as ShapeObject).table);

  for (const [label, note] of [
    // main's 64 KB rule (62a1c3a: the M6 group stored plain or minimal kept LibreOffice's page): the pages
    // churches' libraries hold.
    ["main's 64 KB rule", 'over 64 KB: LibreOffice draws its page'],
    // r2b's interim rule (tables-conv's TABLE_PAGE_NOTE; no released build carries it).
    ['the interim rule', 'its tables as shapes would be over 64 KB: LibreOffice draws its page'],
  ] as const)
    it(`rebuilds a table page kept by ${label} as the table object`, async () => {
      const before = await storedPage(plan, note, 'Reading plan');
      const [page] = slidesOf(before);
      const job = await makeEditable(before);
      // A page made editable, as a legacy page is (the editor's message reads `replaced`).
      expect(job.result).toMatchObject({ replaced: 1, regenerated: 0, keptEdited: 0, rev: before.rev + 1 });
      const [one] = slidesOf(hub.lib.presentations.must(before.id));
      expect(one!.id).toBe(page!.id);
      expect(one!.pptx).toMatchObject({ fileId: plan, index: 0, class: 'native' });
      expect(one!.imported).toBeUndefined();
      const tables = tablesOf(one!);
      expect(tables).toHaveLength(1);
      expect((tables[0] as ShapeObject).table!.cells).toHaveLength(140);
      // No text box over a page: the page is gone with its picture.
      expect(one!.objects.some((o) => o.type === 'image' && o.origin?.role === 'bg')).toBe(false);
      expect(one!.notes).toBe('Read one psalm a day.');
      expect(unedited(one!)).toBe(true);
    }, 180_000);

  it("lays a page's text boxes over it, as before, when its deck slide is LibreOffice's page again (no table)", async () => {
    const before = await storedPage(big, 'over 64 KB: LibreOffice draws its page', 'Announcements');
    const [page] = slidesOf(before);
    const job = await makeEditable(before);
    // Not rebuilt (still a page past 64 KB), made editable the way 'Make editable' did before: one revision.
    expect(job.result).toMatchObject({ replaced: 0, regenerated: 0, keptEdited: 0, rev: before.rev + 1 });
    expect(job.log.join('\n')).toMatch(/LibreOffice's page again/);
    const [one] = slidesOf(hub.lib.presentations.must(before.id));
    expect(one!.id).toBe(page!.id);
    expect(one!.imported).toBeUndefined();
    expect(one!.pptx).toMatchObject({ fileId: big, index: 0, class: 'picture' });
    // The page picture at the bottom, its text over it: the import's (Show PowerPoint picture leaves them out).
    expect(one!.objects.map((o) => [o.type, o.origin?.role])).toEqual([
      ['image', 'bg'],
      ['text', 'text'],
    ]);
    expect((one!.objects[0] as ImageObject).mediaId).toBe(page!.imported!.imageMediaId);
    const t = one!.objects[1] as TextObject;
    expect(t).toMatchObject({ text: PAGE_TEXT.text, box: PAGE_TEXT.box });
    expect(t.style.fontSizePx).toBe(PAGE_TEXT.fontSizePx);
    expect(one!.notes).toBe('Read one psalm a day.');
    // Nothing is waiting for LibreOffice: the page it drew is kept.
    expect(one!.pptx!.pending).toBeUndefined();
  }, 180_000);
});

describe("a table with East Asian vertical cells an older import stored as LibreOffice's art (sub-wave 1c: rule V)", () => {
  /**
   * The Korean bulletin's slide 2 in small: a narrow first column whose '1년차' and '２년차' cells are eaVert,
   * centred over four rows each, beside the years, under a table-level outer shadow. Until sub-wave 1c every
   * table with a vertical cell was LibreOffice's art (hybrid): LibreOffice 24.2 draws eaVert cells as horizontal
   * ones (probe deck A), so the converter now writes the table object for it, on every kind of hub.
   */
  let deck: string;
  beforeAll(async () => {
    const ea = (t: string) => tc(t, { tcPr: ' vert="eaVert" anchor="ctr"', attrs: 'rowSpan="4"' });
    const merged = () => tc('', { attrs: 'vMerge="1"' });
    const rows = [
      { h: EMU / 3, cells: [ea('1년차'), tc('2019'), tc('3일간')] },
      { h: EMU / 3, cells: [merged(), tc('2020'), tc('4일간')] },
      { h: EMU / 3, cells: [merged(), tc('2021'), tc('4일간')] },
      { h: EMU / 3, cells: [merged(), tc('2022'), tc('4일간')] },
      { h: EMU / 3, cells: [ea('２년차'), tc('2023'), tc('3일간')] },
      { h: EMU / 3, cells: [merged(), tc('2024'), tc('4일간')] },
      { h: EMU / 3, cells: [merged(), tc('2025'), tc('4일간')] },
      { h: EMU / 3, cells: [merged(), tc('2026'), tc('4일간')] },
    ];
    const shadow =
      '<a:tblPr firstRow="1" bandRow="1"><a:effectLst><a:outerShdw blurRad="50800" dist="38100" dir="16200000" rotWithShape="0"><a:prstClr val="black"><a:alpha val="40000"/></a:prstClr></a:outerShdw></a:effectLst></a:tblPr>';
    const shapes = tableFrame({
      id: 5,
      x: EMU / 4,
      y: EMU / 2,
      cols: [EMU / 2, EMU, 2 * EMU],
      rows,
      tblPr: shadow,
    });
    deck = await storeDeck(hub, await zipDeck(buildDeck({ slides: [{ shapes }] }), dir, 'years.pptx'));
  }, 60_000);

  /**
   * A presentation as a 1b-era hub with LibreOffice stored the deck: its one slide hybrid, the table LibreOffice's
   * art (a locked picture, `origin.role` 'art'), the converter's note, unedited (its digest over its objects).
   */
  async function storedHybrid(): Promise<Presentation> {
    const sid = newId();
    const art = image(newId(), await pagePicture(1), {
      box: { x: 30, y: 70, w: 560, h: 380, rotation: 0 },
      fit: 'stretch',
      locked: true,
      origin: { src: 'pptx', role: 'art' },
    });
    const slide = Slide.parse({
      id: newId(),
      objects: [art],
      notes: 'Two years, year by year.',
      pptx: {
        fileId: deck,
        index: 0,
        shown: 0,
        class: 'hybrid',
        version: CONVERTER_VERSION,
        digest: '',
        notes: ['a table with vertical cell text is drawn by LibreOffice (M8)'],
      },
    });
    // Unedited: the digest over the objects as stored (after the schema's parse), as the import writes it.
    slide.pptx!.digest = importDigest(slide.objects);
    return hub.lib.savePresentation(
      {
        id: newId(),
        rev: 1,
        title: 'Years',
        kind: 'slides',
        meta: { tags: [] },
        sections: [{ id: sid, label: 'Slides', short: 'S', slides: [slide] }],
        arrangements: [{ id: newId(), name: 'Default', sectionIds: [sid] }],
        source: { kind: 'pptx', fileId: deck },
        archived: false,
      },
      { create: true, by: 'pptx-import' },
    );
  }

  for (const req of ['all', 'reset'] as const)
    it(`${req === 'all' ? 'a re-import' : 'Reset slide'} gives the table object, its vertical cells kept, no art and no stored shadow`, async () => {
      const before = await storedHybrid();
      const [hybrid] = slidesOf(before);
      expect(unedited(hybrid!)).toBe(true);
      const job = await reimport(
        before.id,
        req === 'all' ? {} : { slideIds: [hybrid!.id], reset: [hybrid!.id] },
      );
      expect(job.result).toMatchObject({ regenerated: 1, keptEdited: 0, rev: before.rev + 1 });
      const [one] = slidesOf(hub.lib.presentations.must(before.id));
      expect(one!.id).toBe(hybrid!.id);
      expect(one!.notes).toBe('Two years, year by year.');
      expect(one!.pptx).toMatchObject({ fileId: deck, index: 0, class: 'native' });
      // Nothing waits for LibreOffice, and its art is gone with the class.
      expect(one!.pptx!.pending).toBeUndefined();
      expect(one!.objects.some((o) => o.origin?.role === 'art')).toBe(false);
      expect(one!.pptx!.notes ?? []).not.toContain(
        'a table with vertical cell text is drawn by LibreOffice (M8)',
      );
      expect(one!.pptx!.notes ?? []).toContain("a table's shadow is not drawn");
      const tables = one!.objects.filter(
        (o): o is ShapeObject => o.type === 'shape' && o.table !== undefined,
      );
      expect(tables).toHaveLength(1);
      const t = tables[0]!.table!;
      expect(tables[0]!.shadow).toBeUndefined();
      // The two vertical cells, each over four rows, keep the deck's eaVert; the others have none.
      const vertical = t.cells.flatMap((c, i) => {
        const v = c.style === undefined ? undefined : t.styles?.[c.style]?.vert;
        return v ? [[i, c.text, c.rowSpan, v]] : [];
      });
      expect(vertical).toEqual([
        [0, '1년차', 4, 'eaVert'],
        [9, '２년차', 4, 'eaVert'],
      ]);
      expect(unedited(one!)).toBe(true);
    }, 180_000);
});

// ── Q24.b: the pre-render record stays true through a re-import, Reset slide and the follow-up (D11) ───────────

/** 'n' imported shapes (each carries its origin, as the converter writes it). */
const crowd = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) =>
    shape(`${prefix}${i}`, {
      origin: { ...PPTX },
      box: { x: (i % 40) * 40, y: Math.floor(i / 40) * 40, w: 30, h: 30, rotation: 0 },
    }),
  );
const recordOf = (s: Slide) => (s as { prerender?: { why: string[]; live: string[] } }).prerender;
const withRecord = (why: string[]): Partial<Slide> =>
  ({ prerender: { why, live: [] } }) as unknown as Partial<Slide>;

describe('the pre-render record through a re-import, Reset slide and the LibreOffice follow-up (Q24.b, D11)', () => {
  /** A fresh deck slide as the version-3 converter stores it. */
  const fresh3 = (
    objects: SlideObject[],
    extra: Partial<Slide> = {},
    pptx: Partial<NonNullable<Slide['pptx']>> = {},
  ) => {
    const f = fresh([[0, objects, extra]], { whole: true, keepsWhole: true, clipIds: [] });
    f.slides[0]!.slide.pptx = { ...f.slides[0]!.slide.pptx!, version: 3, ...pptx };
    return f;
  };
  const motion = (videos: string[] = [], stills: string[] = []): MediaMotion & ReturnType<typeof vi.fn> =>
    vi.fn((id: string) => (videos.includes(id) ? true : stills.includes(id) ? false : undefined)) as never;

  it('regenerates a crowded slide an older converter stored whole with its record (T1), an edited one is kept and named', () => {
    const old = native(0, crowd('o', 210), {}, { version: 2 });
    const edited = native(1, crowd('e', 210), {}, { version: 2 });
    edited.objects[0] = { ...edited.objects[0]!, box: { ...BOX, x: 1 } };
    const p = presentation([[old, edited]], {
      native: { version: 2, slides: 2, native: 2, hybrid: 0, picture: 0 },
    });
    const f = fresh(
      [
        [0, crowd('n', 210)],
        [1, crowd('m', 210)],
      ],
      { whole: true, keepsWhole: true, clipIds: [] },
    );
    for (const x of f.slides) x.slide.pptx = { ...x.slide.pptx!, version: 3 };
    const m = mergeReimport(p, f, {}, noTags, undefined, motion());
    expect(m.counts).toMatchObject({ regenerated: 1, keptEdited: 1 });
    const [a, b] = slidesIn(m.p);
    expect(recordOf(a!)).toEqual({ why: ['count'], live: [] });
    expect(b).toBe(edited);
    // A re-import of what is stored changes nothing (the record is already the plan's).
    expect(mergeReimport(m.p, f, {}, noTags, undefined, motion()).p).toBe(m.p);
  });

  it('writes no record when the hub keeps nothing whole (T7: the flag off)', () => {
    const old = native(0, crowd('o', 210), {}, { version: 2 });
    const p = presentation([[old]], { native: { version: 2, slides: 1, native: 1, hybrid: 0, picture: 0 } });
    const f = fresh([[0, crowd('n', 210)]], { whole: true });
    const m = mergeReimport(p, f, {}, noTags, undefined, motion());
    expect(recordOf(slidesIn(m.p)[0]!)).toBeUndefined();
  });

  it("Reset slide counts the operator's objects on top: 195 fresh and 10 added make 205 (T2)", () => {
    const cur = native(0, crowd('o', 195), {}, { version: 3 });
    cur.objects.push(
      ...Array.from({ length: 10 }, (_, i) =>
        shape(`mine${i}`, { box: { x: i * 10, y: 900, w: 8, h: 8, rotation: 0 } }),
      ),
    );
    const p = presentation([[cur]], { native: { version: 3, slides: 1, native: 1, hybrid: 0, picture: 0 } });
    const f = fresh3(crowd('n', 195));
    const m = mergeReimport(p, f, { slideIds: [cur.id], reset: [cur.id] }, noTags, undefined, motion());
    const next = slidesIn(m.p)[0]!;
    expect(next.objects).toHaveLength(205);
    expect(recordOf(next)).toEqual({ why: ['count'], live: [] });
    // Without the 10 the fresh slide alone is not heavy: no record.
    const bare = presentation([[native(0, crowd('o', 195), {}, { version: 2 })]], {
      native: { version: 2, slides: 1, native: 1, hybrid: 0, picture: 0 },
    });
    expect(recordOf(slidesIn(mergeReimport(bare, f, {}, noTags, undefined, motion()).p)[0]!)).toBeUndefined();
  });

  it('skips a slide its LibreOffice work is done on when the converter is the same, and rebuilds one an older converter wrote (T3)', () => {
    const waiting = (version: number) => {
      const cur = native(0, crowd('o', 30), {}, { version, class: 'hybrid' });
      return presentation([[cur]], { native: { version, slides: 1, native: 0, hybrid: 1, picture: 0 } });
    };
    const f = fresh3(crowd('n', 30), {}, { class: 'hybrid', pending: true });
    expect(mergeReimport(waiting(3), f, {}, noTags, undefined, motion()).counts.regenerated).toBe(0);
    expect(mergeReimport(waiting(2), f, {}, noTags, undefined, motion()).counts.regenerated).toBe(1);
  });

  it('counts the bytes of the kept slides that carry a record against the share of the slides it builds (T4)', () => {
    const big = (n: number, prefix: string) =>
      native(n, crowd(prefix, 210), withRecord(['bytes']), { version: 3 });
    const a = big(0, 'a');
    const b = big(1, 'b');
    const plain = native(2, crowd('c', 210), {}, { version: 3 });
    const c = native(3, crowd('d', 30), {}, { version: 3 });
    const p = presentation([[a, b, plain, c]], {
      native: { version: 3, slides: 4, native: 4, hybrid: 0, picture: 0 },
    });
    // A partial re-import of the plain slide: every other slide is kept, and a and b carry records.
    const plan = planReimport(p, { slideIds: [plain.id] }, noTags);
    expect(keptHeavyBytes(p, plan, true)).toBe(quickBytes(a) + quickBytes(b));
    // The slide it rebuilds is not counted (the build counts it), and a whole one counts only the slides of no deck.
    const planA = planReimport(p, { slideIds: [a.id] }, noTags);
    expect(keptHeavyBytes(p, planA, true)).toBe(quickBytes(b));
    expect(keptHeavyBytes(p, plan, false)).toBe(0);
  });

  /** A hybrid slide waiting for LibreOffice's art: `n` imported shapes, the art replacing none and added on top. */
  const waitingSlide = (n: number, extra: Partial<Slide> = {}) => {
    const slide: Slide = Slide.parse({
      id: 's1',
      objects: crowd('w', n),
      pptx: { fileId: 'deck', index: 1, shown: 1, class: 'hybrid', version: 3, pending: true, digest: '' },
      ...extra,
    });
    slide.pptx!.digest = digestOf(slide.objects);
    const lo: PptxLoSlide = {
      slideId: 's1',
      index: 1,
      shown: 1,
      class: 'hybrid',
      digest: slide.pptx!.digest!,
      art: {
        elements: [{ from: 'slide', shapeId: 4, nth: 0 }],
        box: { x: 1, y: 1, w: 9, h: 9 },
        at: n,
        replaces: [],
        text: '',
      },
    };
    return { slide, lo, work: { art: { mediaId: 'art1', box: { x: 1, y: 1, w: 9, h: 9 } } } };
  };
  const stills = { isMotion: () => false };

  it('patchSlide plans the record of the slide with its art added: 200 objects and the art make 201 (T5)', () => {
    const { slide, lo, work } = waitingSlide(200);
    expect(recordOf(patchSlide(slide, lo, work, 'deck', stills))).toEqual({ why: ['count'], live: [] });
    // Without the option (a hub that keeps nothing whole) no record is written.
    expect(recordOf(patchSlide(slide, lo, work, 'deck'))).toBeUndefined();
    // A slide that is not heavy stays without one.
    const small = waitingSlide(20);
    expect(recordOf(patchSlide(small.slide, small.lo, small.work, 'deck', stills))).toBeUndefined();
  });

  it('patchSlide refreshes the record a slide already had, on an unedited slide and on an edited one (T5)', () => {
    for (const edit of [false, true]) {
      const { slide, lo, work } = waitingSlide(200, withRecord(['bytes']));
      const cur = edit
        ? {
            ...slide,
            objects: slide.objects.map((o, i) => (i === 0 ? { ...o, box: { ...o.box, x: 5 } } : o)),
          }
        : slide;
      const next = patchSlide(cur, lo, work, 'deck', stills);
      expect(recordOf(next), `edited ${edit}`).toEqual({ why: ['count'], live: [] });
    }
  });

  it('a slide with its own background PICTURE keeps its record, one with a background VIDEO has none, an unknown media is an anchor (T5b, Q25.c.b)', () => {
    const run = (bg: string, record?: unknown) => {
      const { slide, lo, work } = waitingSlide(200, {
        backgroundMediaId: bg,
        ...(record ? { prerender: record } : {}),
      } as Partial<Slide>);
      const spy = motion(['vid'], ['pic']);
      // The gate off (a hub with ORDO_PRERENDER_MOVING=off, B1's rule), injected as the follow-up passes it.
      const patched = patchSlide(slide, lo, work, 'deck', { isMotion: spy, anchored: false });
      // The same slide through a re-import.
      const cur = native(
        0,
        crowd('o', 210),
        { backgroundMediaId: bg, ...(record ? { prerender: record } : {}) } as Partial<Slide>,
        { version: 2 },
      );
      const p = presentation([[cur]], {
        native: { version: 2, slides: 1, native: 1, hybrid: 0, picture: 0 },
      });
      const spy2 = motion(['vid'], ['pic']);
      const merged = slidesIn(mergeReimport(p, fresh3(crowd('n', 210)), {}, noTags, undefined, spy2).p)[0]!;
      return { patched, merged, spy, spy2 };
    };
    const pic = run('pic');
    expect(recordOf(pic.patched)).toEqual({ why: ['count'], live: [] });
    expect(recordOf(pic.merged)).toEqual({ why: ['count'], live: [] });
    // The accessor was asked at both sites.
    expect(pic.spy).toHaveBeenCalledWith('pic');
    expect(pic.spy2).toHaveBeenCalledWith('pic');
    const vid = run('vid', { why: ['count'], live: [] });
    expect(recordOf(vid.patched)).toBeUndefined();
    expect(recordOf(vid.merged)).toBeUndefined();
    const unknown = run('who');
    expect(recordOf(unknown.patched)).toBeUndefined();
    expect(recordOf(unknown.merged)).toBeUndefined();
    // B2, the gate on: a moving own background is its own layer, so the slide keeps a record with no live set.
    const { slide, lo, work } = waitingSlide(200, { backgroundMediaId: 'vid' } as Partial<Slide>);
    const on = patchSlide(slide, lo, work, 'deck', { isMotion: motion(['vid'], []), anchored: true });
    expect(recordOf(on)).toEqual({ why: ['count'], live: [] });
  });

  it('a clip of the fresh import is a motion whatever the hub knows of it (the rebuild has the import core)', () => {
    const cur = native(0, crowd('o', 210), {}, { version: 2 });
    const p = presentation([[cur]], { native: { version: 2, slides: 1, native: 1, hybrid: 0, picture: 0 } });
    const f = fresh3(crowd('n', 210), { backgroundMediaId: 'clip1' } as Partial<Slide>);
    const withBg = presentation(
      [[native(0, crowd('o', 210), { backgroundMediaId: 'clip1' } as Partial<Slide>, { version: 2 })]],
      { native: { version: 2, slides: 1, native: 1, hybrid: 0, picture: 0 } },
    );
    const known = mergeReimport(withBg, { ...f, clipIds: ['clip1'] }, {}, noTags, undefined, () => false);
    expect(recordOf(slidesIn(known.p)[0]!)).toBeUndefined();
    const stillPicture = mergeReimport(withBg, f, {}, noTags, undefined, () => false);
    expect(recordOf(slidesIn(stillPicture.p)[0]!)).toEqual({ why: ['count'], live: [] });
    expect(p).toBeDefined();
  });
});

describe("the pre-render record through the hub's re-import and the follow-up (Q24.b)", () => {
  let hub2: TestHub;
  let dir2: string;
  beforeAll(async () => {
    // LibreOffice off: the follow-up of a hybrid slide would outlive the test.
    hub2 = await startHub({ libreoffice: { mode: 'off', exe: '' } });
    dir2 = tempDir('ordo-reimport-whole-');
  }, 60_000);
  afterAll(async () => {
    await hub2?.cleanup();
    if (dir2) rmSync(dir2, { recursive: true, force: true });
  });
  /** The switch of store-2 (`HubConfig.prerender`), flipped on the running hub: read at each job. */
  const setSwitch = (on: boolean) =>
    Object.assign(hub2.imports.pptx.deps.cfg, { prerender: prerenderConfig(on ? 'on' : 'off') });

  it('a crowded slide stored before the switch is regenerated whole with its record by a re-import, and the next one changes nothing (T1)', async () => {
    setSwitch(false);
    const hash2 = await storeDeck(hub2, await zipDeck(pictureGuardDeck(24), dir2, 'crowd.pptx'));
    const job = await waitJob(hub2, hub2.imports.pptx.queueNative(hash2, 'Crowd.pptx').id, 120_000);
    expect(job.state, `${job.error}`).toBe('done');
    const id = (job.result as { presentationId: string }).presentationId;
    const before = slidesOf(hub2.lib.presentations.must(id))[0]!;
    expect(before.objects.filter((o) => o.type === 'image')).toHaveLength(16);
    expect(recordOf(before)).toBeUndefined();
    setSwitch(true);
    const ed2 = await login(hub2.url, EDIT_PIN);
    const post = async () => {
      const res = await ed2.fetch(`/presentations/${id}/pptx-reimport`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(res.status, await res.clone().text()).toBe(202);
      const done = await waitJob(hub2, ((await res.json()) as Job).id, 120_000);
      expect(done.state, `${done.error}\n${done.log.join('\n')}`).toBe('done');
      return done.result as PptxReimportResult;
    };
    const first = await post();
    expect(first).toMatchObject({ regenerated: 1 });
    const after = slidesOf(hub2.lib.presentations.must(id))[0]!;
    expect(after.objects.filter((o) => o.type === 'image')).toHaveLength(24);
    expect(recordOf(after)?.why.length).toBeGreaterThan(0);
    expect(recordOf(after)?.live).toEqual([]);
    // Again: nothing to change, nothing saved.
    expect((await post()).rev).toBeUndefined();
  }, 240_000);

  it('buildNative hands heavyReserve to the import core: with the share nearly used the next heavy slide is cut to the counts (T4)', async () => {
    setSwitch(true);
    const hash3 = await storeDeck(hub2, await zipDeck(pictureGuardDeck(24), dir2, 'reserve.pptx'));
    const build = async (heavyReserve?: number) => {
      const pid = newId();
      const nctx: JobCtx<{
        hash: string;
        name: string;
        done: { media: [string, string][]; presentationId: string };
      }> = {
        id: `build-${pid}`,
        payload: { hash: hash3, name: 'Reserve.pptx', done: { media: [], presentationId: pid } },
        signal: new AbortController().signal,
        log: () => undefined,
        progress: () => undefined,
        setPayload: (pl: unknown) => {
          nctx.payload = pl as never;
        },
      } as never;
      return buildNative(hub2.imports.pptx.deps, nctx as never, {
        ...(heavyReserve !== undefined ? { heavyReserve } : {}),
      });
    };
    const free = await build();
    expect(free.keepsWhole).toBe(true);
    expect(free.whole).toBe(1);
    expect(slidesOf(free.p)[0]!.objects.filter((o) => o.type === 'image')).toHaveLength(24);
    const used = await build(2 * 1024 * 1024 - 10);
    expect(slidesOf(used.p)[0]!.objects.filter((o) => o.type === 'image')).toHaveLength(16);
    expect(used.whole).toBe(0);
  }, 240_000);

  it('a queued pptx-lo job whose payload says version 2 (written before this track) finishes at the head: no version gate (T6)', async () => {
    setSwitch(true);
    // A hybrid slide waiting for LibreOffice's art, as a version-2 import left it; LibreOffice is off here, so the job only clears `pending`.
    const slide = Slide.parse({
      id: newId(),
      objects: crowd('p', 5),
      pptx: { fileId: DECK, index: 0, shown: 0, class: 'hybrid', version: 2, pending: true },
    });
    slide.pptx!.digest = digestOf(slide.objects);
    const p = hub2.lib.savePresentation(
      presentation([[slide]], { native: { version: 2, slides: 1, native: 0, hybrid: 1, picture: 0 } }),
      {
        create: true,
        by: 'pptx-import',
      },
    );
    const { loJob } = await import('../src/pptx/fallback.ts');
    const ctx: JobCtx<PptxLoPayload> = {
      id: 'lo-v2',
      payload: {
        presentationId: p.id,
        hash: DECK,
        version: 2,
        slides: [{ slideId: slide.id, index: 0, shown: 0, class: 'hybrid', digest: slide.pptx!.digest! }],
      },
      signal: new AbortController().signal,
      log: () => undefined,
      progress: () => undefined,
      setPayload: (pl: PptxLoPayload) => {
        ctx.payload = pl;
      },
    } as never;
    const out = (await loJob(hub2.imports.pptx.deps)(ctx)) as { cleared?: number };
    expect(out.cleared).toBe(1);
    expect(slidesOf(hub2.lib.presentations.must(p.id))[0]!.pptx!.pending).toBeUndefined();
  }, 120_000);
});
