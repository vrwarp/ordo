import { type ImportLog, missingFonts } from '../pptx-report.ts';
import type { NamedGeomFile } from '../pptx-geoms.ts';
import { type PlacedLayouts, placeLayouts } from '../pptx-layouts.ts';
import type { Assembled, AssembleInput, Converted, Draft, ImportCoreOptions } from './types.ts';
import {
  keptWholeLine,
  selectWhole,
  WHOLE_BACKGROUND_ANCHORS,
  WHOLE_SHARE_BYTES,
  type WholeCut,
} from './whole.ts';
import { addNote, type EmittedSlide, type SlideRef } from '@ordo/pptx-scene';
import type { SceneScan } from '../pptx-scan.ts';
import { SLIDE_BUDGET_NOTE, SLIDE_BYTES_NOTE } from '@ordo/pptx-scene/emit.ts';
import {
  backgroundOnWhite,
  cutLine,
  fontFamilies,
  imported,
  isLoop,
  LOOP_IMPORT_NOTE,
  sectionsOf,
} from './parts.ts';
import {
  compactSlideBytes,
  drawnShapeFileRefs,
  formatBytes,
  IMPORT_RESERVE_BYTES,
  liveNumbers,
  minimalSlide,
  missingEntry,
  type MissingKind,
  missingLabel,
  moveSlideLinks,
  newId,
  numbered,
  Presentation,
  SIZE_BUDGETS,
  Slide,
  slideBytes,
  slideNumber,
  type TextObject,
  utf8Bytes,
} from '@ordo/domain';
import { addMissing, artKinds, leftOut, loSlides, provenance, record, toPicture } from './art.ts';
import { type LadderSlide, planLadder, storedWithin, withoutFiles } from '../pptx-ladder.ts';
import { DIGEST_STANDIN, importDigest } from './digest.ts';
import { ART_TEXT_CHARS, cutText, rescuedTexts } from './texts.ts';
import { MAX_DRAWN_OBJECTS, MAX_DRAWN_PICTURES } from '@ordo/pptx-scene/budget.ts';
import { planRecord } from '@ordo/domain/prerender.ts';
import { putBackRaster } from '../pptx-raster.ts';
import { remapMediaIds } from '../remap.ts';
import { sanitizePresentation } from '../sanitize.ts';
import { CONVERTER_VERSION } from '@ordo/pptx-scene/version.ts';

/** Speaker notes kept for the whole presentation (§3.4: notes travel with every presentation); past it, cut. */
export const NOTES_TOTAL_BYTES = 1024 * 1024;

/** Notes of a slide past `NOTES_TOTAL_BYTES` keep this many characters. */
const NOTES_CUT_CHARS = 200;

/** That text on a deck too large for its budget even with every slide compact (§3.4). */
const COMPACT_TEXT_CHARS = 200;

/** What a slide's `theme` adds to it. */
const THEME_BYTES = 64;

/** One import's steps 3-5 and the state they share (see the module comment). */
export class ImportCore {
  readonly log: ImportLog;
  /** LibreOffice can draw what ordo cannot (decided once the tools are known). */
  lo: boolean;
  /** The deck's shape files (geometry and M9 decoration files) by name: what the kept slides' refs name. */
  readonly geomFiles = new Map<string, NamedGeomFile>();
  /** Bytes of `geomFiles`. */
  geomBytes = 0;
  /** The names of files dropped past the import's budget as they arrived. */
  readonly geomDropped = new Set<string>();
  private readonly warnTo: (kind: string, msg: string) => void;
  private readonly geomFileBytes: number;
  private readonly reserve: number;
  /**
   * Q24.b: heavy, eligible slides stay whole (`ImportCoreOptions.whole`). Decided by the caller once (the hub's job sets
   * it with `lo`, when its tools are known) before the slides are drafted.
   */
  whole: boolean;
  /** B2: the gate of `easyPlan`/`planRecord` for this import (`ImportCoreOptions.anchored`), set by the caller with `whole`. */
  anchored: boolean | undefined;
  /** The file's layouts and themes (`pptx-layouts.ts`), set by the caller before `assemble`; absent: none are kept. */
  layouts: PlacedLayouts | undefined;
  private readonly heavyReserve: number;
  private readonly wholeAnchors: 'own' | 'motion';
  /** The drafts `budget` found light (`isLight`): `assemble` does not plan their records. */
  private readonly light = new WeakSet<Draft>();

  constructor(o: ImportCoreOptions) {
    this.log = o.log;
    this.lo = o.lo;
    this.warnTo = o.warn;
    this.geomFileBytes = o.geomFileBytes;
    this.reserve = Number.isFinite(o.reserve) && (o.reserve ?? 0) > 0 ? o.reserve! : 0;
    this.whole = o.whole === true;
    this.anchored = o.anchored;
    this.heavyReserve = Number.isFinite(o.heavyReserve) && (o.heavyReserve ?? 0) > 0 ? o.heavyReserve! : 0;
    this.wholeAnchors = o.wholeAnchors ?? WHOLE_BACKGROUND_ANCHORS;
  }

  /** A warning (`ImportCoreOptions.warn`). */
  warn(kind: string, msg: string): void {
    this.warnTo(kind, msg);
  }

  /**
   * An outline file of the deck as it arrives (a batch's, or a client scene's after its check): kept within
   * the import's budget, else dropped at once (step 3 leaves out what names it). A file known already is
   * left as it is.
   */
  addGeomFile(f: NamedGeomFile): void {
    if (this.geomFiles.has(f.hash) || this.geomDropped.has(f.hash)) return;
    if (this.geomBytes + f.bytes.length > this.geomFileBytes) {
      this.geomDropped.add(f.hash);
      return;
    }
    this.geomFiles.set(f.hash, f);
    this.geomBytes += f.bytes.length;
  }

  /**
   * The slides (`SlideRef.index`) whose XML is past the reader's bounds (a part the converter refused, or one the reader left out for
   * its size): the job fills it before `drafts`, and their missing entry is `slide:detail` (W9) instead of `slide`, whether the text
   * rescue could read what is left or not.
   */
  readonly pastBounds = new Set<number>();

  /** Step 3: one draft per listed slide with its class, notes, hidden flag, transition and timing. */
  drafts(listed: readonly SlideRef[], converted: Map<number, Converted>, scan: SceneScan): Draft[] {
    const notes = new Map(scan.notes);
    let notesBytes = 0;
    let notesCut = 0;
    const drafts = listed.map((ref) => {
      const c = converted.get(ref.index);
      const label = `slide ${ref.index + 1}`;
      // The converter's budget notes: the job notes what its own budget ladder did (step 3).
      const own = c ? c.s.notes.filter((n) => n !== SLIDE_BUDGET_NOTE && n !== SLIDE_BYTES_NOTE) : [];
      const d: Draft = c
        ? {
            ref,
            slide: { ...c.s.slide, objects: c.s.slide.objects.map(imported) },
            media: c.media,
            cls: c.s.classification.class,
            notes: own,
            ...(c.s.art && !c.rescued ? { art: c.s.art, artText: c.s.art.text } : {}),
            ...(c.s.clips?.length && !c.rescued ? { clips: c.s.clips } : {}),
            ...(c.s.rasters?.length && !c.rescued ? { rasters: c.s.rasters } : {}),
          }
        : {
            // Nothing of it could be read, not even its text (M9: never a picture).
            ref,
            slide: { id: newId(), objects: [] },
            media: new Map(),
            cls: 'hybrid',
            notes: ['not converted: nothing of it could be read'],
            dropped: [missingEntry('slide', this.pastBounds.has(ref.index) ? 'detail' : undefined)],
          };
      if (c?.rescued) {
        d.cls = 'hybrid';
        d.dropped = addMissing(d.dropped, this.pastBounds.has(ref.index) ? 'slide:detail' : 'slide');
      } else if (
        c?.s.classification.reasons.includes('unreadable') &&
        c.s.classification.reasons.includes('detail')
      ) {
        // A client scene's slide the converter could not read for its detail (nothing rescued it here).
        d.dropped = addMissing(d.dropped, 'slide:detail');
      }
      if (d.cls !== 'picture' && (c?.geomLeft?.dropped || c?.geomLeft?.unmasked))
        this.leftOut(d, c.geomLeft, 'batch');
      for (const n of own) this.log.add('info', `${label}: ${n}`);
      if (c?.s.classification.class === 'picture')
        this.log.add('info', `${label}: image class (${c.s.classification.reasons.join(', ')})`);
      if (ref.hidden) d.slide.hidden = true;
      let text = notes.get(ref.index);
      if (text) {
        const bytes = utf8Bytes(text);
        if (notesBytes + bytes > NOTES_TOTAL_BYTES) {
          text = text.slice(0, NOTES_CUT_CHARS);
          notesCut++;
        }
        notesBytes += utf8Bytes(text);
        d.slide.notes = text;
      }
      const x = c?.extra;
      if (x?.transition) d.slide.transition = x.transition;
      if (x?.advanceMs !== undefined && x.advanceMs > 0) d.slide.durationMs = x.advanceMs;
      if (x?.note) {
        addNote(d.notes, x.note);
        this.log.add('info', `${label}: ${x.note}`);
      }
      // The metafiles the slide draws, set aside by the converter (item D): LibreOffice converts them.
      const mf = c?.rescued ? undefined : c?.s.metafiles;
      if (mf?.length && d.cls !== 'picture') {
        if (this.lo) {
          d.metafiles = mf.map((m) => ({ ...m, object: imported(m.object) }));
          addNote(d.notes, `${mf.length} metafile image(s) wait for LibreOffice`);
        } else {
          d.missing = addMissing(d.missing, 'metafile');
          addNote(d.notes, `not drawn: ${mf.length} vector image(s) (EMF, WMF)`);
        }
      }
      if (c && !c.rescued && d.cls !== 'picture') {
        if (this.lo) {
          if (d.art) d.artKinds = artKinds(c.s.classification.reasons);
          this.budgetLeft(d, c.s);
        } else this.gaps(d, c.s);
      }
      if (d.cls === 'picture') toPicture(d);
      return d;
    });
    if (notesCut)
      this.warn(
        'notes',
        `the speaker notes of ${notesCut} slide(s) were cut: a presentation keeps at most ${NOTES_TOTAL_BYTES / 1024 ** 2} MB of notes`,
      );
    return drafts;
  }

  /**
   * The report's lines for what an import still cuts (design/29 section 3, once for each kind, in slide order): W9 for the slides
   * whose XML is past the reader's bounds (only their text was imported) and for the slides whose design is (its artwork was left
   * out), W10 for the slides cut at the shape or object cap. Read from what the drafts list as missing, so the hub's import and
   * the browser's give the same lines. Call it once, after `drafts`.
   */
  cutWarnings(drafts: readonly Draft[]): void {
    const slides: number[] = [];
    const designs: number[] = [];
    const shapes: number[] = [];
    for (const d of drafts) {
      const n = d.ref.index + 1;
      const entries = [...(d.dropped ?? []), ...(d.missing ?? [])];
      if (entries.includes('slide:detail')) slides.push(n);
      if (
        entries.some(
          (e) => e === 'decoration:layout' || e === 'decoration:master' || e === 'decoration:theme',
        )
      )
        designs.push(n);
      if (entries.includes('element:shapes')) shapes.push(n);
    }
    if (slides.length) this.warn('detail', cutLine('detail', slides));
    if (designs.length) this.warn('detail', cutLine('design', designs));
    if (shapes.length) this.warn('shapes', cutLine('shapes', shapes));
  }

  /**
   * M9, with LibreOffice: what the slide budgets' guard left out and nothing draws (`EmittedSlide.missing`,
   * which lists nothing else when the converter plans for LibreOffice) is listed as dropped (`provenance`
   * writes it to `Slide.pptx.missing` either way); the slide is then hybrid. Since `lo-forms` the converter
   * gives the guard's left-outs to LibreOffice's art on such a hub (`budget:shapes` / `budget:pictures`, the
   * owner's decision of 2026-11-13), so its scenes list nothing here; one that still lists them (a converter
   * that culled them) has them listed. The hub's job and the client parse both run it, through these drafts.
   */
  budgetLeft(d: Draft, e: EmittedSlide): void {
    for (const m of Array.isArray(e.missing) ? e.missing : [])
      if (typeof m === 'string') d.dropped = addMissing(d.dropped, m);
    if (d.dropped?.length && d.cls === 'native') d.cls = 'hybrid';
  }

  /**
   * M9, without LibreOffice: what LibreOffice would have drawn on this slide is listed (`Draft.missing`). A
   * converter told so lists it itself (`EmittedSlide.missing`, its note already in the slide's notes); one
   * that still planned the art has it dropped here, by the kinds of the art's reasons (`artKinds`). The slide
   * is then hybrid with no art object (design/27 M9 decision 8), its art's text kept for search.
   */
  gaps(d: Draft, e: EmittedSlide): void {
    for (const m of Array.isArray(e.missing) ? e.missing : [])
      if (typeof m === 'string') d.missing = addMissing(d.missing, m);
    if (e.artText && !d.artText) d.artText = e.artText;
    if (d.art) {
      const kinds = artKinds(e.classification.reasons);
      for (const k of kinds) d.missing = addMissing(d.missing, k);
      if (kinds.length) addNote(d.notes, `not drawn: ${kinds.map(missingLabel).join(', ')}`);
      delete d.art;
    }
    if (d.missing?.length && d.cls === 'native') d.cls = 'hybrid';
    // An art that only improved on what version 1 draws (flat 3-D past the object budget): nothing is missing.
    else if (!d.missing?.length && !d.dropped?.length && d.cls === 'hybrid') d.cls = 'native';
  }

  /**
   * Objects of `d` left out for its outline files (M9 `ladder.ts` `withoutFiles`): past the batch's or the
   * import's budget of files, or files the store could not take. What they drew is missing (class hybrid).
   */
  leftOut(
    d: Draft,
    left: { dropped: number; unmasked: number; missing: MissingKind[] },
    why: 'batch' | 'import' | 'store',
  ): void {
    for (const k of left.missing) d.dropped = addMissing(d.dropped, k);
    if (left.dropped && d.cls === 'native') d.cls = 'hybrid';
    const parts = [
      ...(left.dropped ? [`${left.dropped} shape(s) left out`] : []),
      ...(left.unmasked ? [`${left.unmasked} image(s) drawn without their outline`] : []),
    ].join(', ');
    const n = d.ref.index + 1;
    if (why === 'store') {
      addNote(d.notes, `its shape outlines could not be stored: ${parts}`);
      return;
    }
    addNote(d.notes, `over the import budget of shape outlines: ${parts}`);
    this.warn(
      'budget',
      why === 'batch'
        ? `slide ${n}'s shape outlines pass what one conversion batch may return: ${parts}`
        : `slide ${n}'s shape outlines pass the import's ${formatBytes(this.geomFileBytes)} of outline files: ${parts}`,
    );
  }

  /**
   * With LibreOffice: the size of LibreOffice's page form of a slide the ladder stores as `r` (picture class,
   * its text kept for search, the follow-up draws the page), when the slide keeps that form instead, as every
   * slide over 64 KB did before M9; else undefined. Only for a slide over 64 KB that the ladder fitted by
   * leaving something out ('plain': its formatting; 'minimal': its decorations), and never a slide that holds
   * a table object: the owner decided (2026-11-15, question 3 of the LibreOffice inventory) that every table
   * is the table object on every hub, so such a slide keeps the ladder's level (the interim rule that kept the
   * page of a slide whose tables as their M6 group would pass 64 KB is gone too); only when the page form
   * (`compactSlideBytes`, with
   * version 2's page record) is within 64 KB, and only while it grows the presentation by no more than
   * `room`, so the presentation's plan still holds. The presentation's tail stays minimal on every hub (its
   * slides are whole text slides past the 6 MiB mark: editable, and no page to wait for), so a hub with LibreOffice
   * shows it as one without does. The 2026-11-13 review measured 22 worship slides of E that a hub with
   * LibreOffice showed far worse stored plain or minimal (0.13-0.94) than as LibreOffice's page (0.90-0.999):
   * the exit gate of M9 decision 2 for such hubs.
   */
  pageForBudget(d: Draft, r: LadderSlide, room: number): number | undefined {
    if (!this.lo || d.cls === 'picture' || r.tail) return undefined;
    if (!leftOut(r)) return undefined;
    // Every table is the table object on every hub (the owner, 2026-11-15): never LibreOffice's page for its size.
    if (d.slide.objects.some((o) => o.type === 'shape' && !!o.table)) return undefined;
    const bytes = compactSlideBytes(record(d, DIGEST_STANDIN, true), d.artText);
    if (bytes > SIZE_BUDGETS.slideMax || bytes - r.bytes > Math.max(0, room)) return undefined;
    return bytes;
  }

  /**
   * Step 3: the §3.4 budgets, M9's budget ladder (`ladder.ts`): outline files within the import's budget,
   * each slide within 64 KB (`fitSlideBudget`), the presentation within the budget (8 MiB; its tail stored minimal).
   * Without LibreOffice no slide becomes a picture; with it, a slide over 64 KB that would be stored plain or
   * minimal keeps LibreOffice's page (`pageForBudget`), unless it holds a table object. Returns how many slides
   * it simplified (formatting or decorations left out).
   */
  budget(drafts: Draft[]): number {
    // Shape files (geometry and M9 decoration files), admitted one by one in slide order while the import's
    // budget holds; what names one past it (or one dropped as its batch arrived) is left out.
    const admitted = new Set<string>();
    let fileBytes = 0;
    for (const d of drafts) {
      if (d.cls === 'picture') continue;
      const refs = drawnShapeFileRefs(d.slide);
      if (!refs.length) continue;
      const keep = new Set<string>();
      for (const name of refs) {
        if (admitted.has(name)) {
          keep.add(name);
          continue;
        }
        if (this.geomDropped.has(name)) continue;
        const f = this.geomFiles.get(name);
        // Not this import's file (the store's already, `storeGeomFiles`): it costs nothing here.
        if (!f) {
          keep.add(name);
          continue;
        }
        if (fileBytes + f.bytes.length > this.geomFileBytes) continue;
        admitted.add(name);
        keep.add(name);
        fileBytes += f.bytes.length;
      }
      if (keep.size === refs.length) continue;
      const left = withoutFiles(d.slide, (ref) => keep.has(ref));
      d.slide = left.slide;
      this.leftOut(d, left, 'import');
    }
    // Q24.b: the heavy, eligible slides within the presentation's share stay whole; the rest of them are cut.
    const recs = drafts.map((d) => record(d, DIGEST_STANDIN, this.lo));
    const sel = this.whole ? this.keepWhole(drafts, recs) : undefined;
    const whole = sel?.kept ?? new Set<number>();
    // Each slide fitted, then the presentation's tail (a re-import's kept slides take their part, `reserve`).
    const max = SIZE_BUDGETS.slideMax;
    const { slides, plan } = planLadder(
      drafts.map((d, i) => {
        // A slide `keepWhole` cut was changed: its record is made again, and its measure is not the one taken.
        const cut = sel?.cut.has(i) === true;
        return {
          slide: cut ? record(d, DIGEST_STANDIN, this.lo) : recs[i]!,
          fixed: d.cls === 'picture',
          ...(whole.has(i) ? { whole: true as const } : {}),
          ...(!cut && sel?.sizes.has(i) ? { size: sel.sizes.get(i)! } : {}),
        };
      }),
      IMPORT_RESERVE_BYTES + this.reserve,
    );
    let simplified = 0;
    let pages = 0;
    // What the presentation may still grow by within its budget (LibreOffice's page forms, `pageForBudget`).
    let room = SIZE_BUDGETS.presentationMax - (IMPORT_RESERVE_BYTES + this.reserve) - plan.total;
    drafts.forEach((d, i) => {
      const r = slides[i]!;
      if (d.cls === 'picture' || r.level === 'full') return;
      const n = d.ref.index + 1;
      if (r.whole) {
        // Kept whole (Q24.b): its outlines re-gridded, nothing left out, nothing said but the log: it is not simplified.
        const { pptx: _, ...slide } = r.slide;
        d.slide = slide;
        this.log.add('info', `slide ${n}: its outlines were redrawn on a 1/16 px grid, and it is kept whole`);
        return;
      }
      const page = this.pageForBudget(d, r, room);
      if (page !== undefined) {
        // The slide as converted (not the ladder's form): its whole text is kept for search.
        toPicture(d);
        room -= page - r.bytes;
        pages++;
        addNote(d.notes, `over ${max / 1024} KB: LibreOffice draws its page`);
        this.log.add(
          'info',
          `slide ${n} is over ${max / 1024} KB: LibreOffice draws its page (fitted, it would leave out ${r.level === 'plain' ? 'its formatting' : 'its decorations'})`,
        );
        return;
      }
      const { pptx: _, ...slide } = r.slide;
      d.slide = slide;
      if (r.level === 'grid')
        this.log.add(
          'info',
          `slide ${n}: its outlines were redrawn on a 1/16 px grid to fit the slide budget`,
        );
      // Re-gridded, or over the budget with nothing it may leave out (its text alone): kept whole.
      if (r.level === 'grid' || (!r.tail && !r.dropped && !r.plain)) {
        if (r.bytes > max)
          this.warn(
            'budget',
            `slide ${n} is over ${max / 1024} KB with only its text and images (${formatBytes(r.bytes)}): it keeps them all`,
          );
        return;
      }
      d.simplified = true;
      simplified++;
      for (const k of r.missing) d.dropped = addMissing(d.dropped, k);
      if (r.missing.length && d.cls === 'native') d.cls = 'hybrid';
      if (r.tail) {
        addNote(d.notes, 'the presentation reached its size budget: only its text and images are kept');
        return;
      }
      const what = [
        ...(r.plain ? [`the formatting of ${r.plain} text box(es)`] : []),
        ...(r.dropped ? [`${r.dropped} decoration shape(s)`] : []),
      ].join(' and ');
      addNote(d.notes, `simplified to fit the slide budget: ${what} left out`);
      this.warn(
        'budget',
        r.bytes > max
          ? `slide ${n} is over ${max / 1024} KB: ${what} left out, and it is still ${formatBytes(r.bytes)} with only its text and images`
          : `slide ${n} is over ${max / 1024} KB: ${what} left out to fit`,
      );
    });
    if (pages)
      this.warn('budget', `${pages} slide(s) over their size budget show a LibreOffice-rendered page`);
    if (plan.tailFrom >= 0)
      this.warn(
        'budget',
        `the presentation reached its size budget (${SIZE_BUDGETS.presentationMax / 1024 ** 2} MB): slide ${plan.tailFrom + 1} and later keep only their text and images`,
      );
    if (!plan.fits) {
      // Even minimal the slides are over the budget (their text alone): the tail's text, and what picture
      // slides keep for search, is cut.
      let cut = 0;
      for (const [i, d] of drafts.entries()) {
        if (d.cls === 'picture') {
          if (!d.artText || d.artText.length <= COMPACT_TEXT_CHARS) continue;
          d.artText = cutText(d.artText, COMPACT_TEXT_CHARS);
          cut++;
          continue;
        }
        if (!slides[i]!.tail) continue;
        let changed = false;
        d.slide = {
          ...d.slide,
          objects: d.slide.objects.map((o) => {
            if (o.type !== 'text' || o.text.length <= COMPACT_TEXT_CHARS) return o;
            changed = true;
            return { ...o, text: cutText(o.text, COMPACT_TEXT_CHARS) } satisfies TextObject;
          }),
        };
        if (changed) {
          cut++;
          addNote(
            d.notes,
            `its text was cut to ${COMPACT_TEXT_CHARS} characters per box: the deck is too large`,
          );
        }
      }
      this.warn(
        'budget',
        `the deck is over ${SIZE_BUDGETS.presentationMax / 1024 ** 2} MB even with every slide minimal: the text of ${cut} slide(s) was cut to ${COMPACT_TEXT_CHARS} characters per box`,
      );
    }
    return simplified;
  }

  /**
   * Q24.b: which slides stay whole. `easyPlan` (not a copy of its rule) says which are heavy and eligible (`record`:
   * over 200 objects, 16 pictures or 64 KiB with nothing playing or stepping), the clips as their placeholders say
   * (`isMotion`: only a video counts, Q25.c.b). In deck order they are kept whole while their bytes, with a re-import's
   * kept ones (`heavyReserve`), stay within `WHOLE_SHARE_BYTES` (Q28.a); one past it is cut to the screens' counts
   * (`trimToCounts`: what is left out is listed as missing, the slide is hybrid and says so), and the cuts are one
   * report line. A slide that has nothing past the counts stays as the ladder would have it (it is not "cut").
   */
  private keepWhole(
    drafts: Draft[],
    recs: readonly Slide[],
  ): { kept: Set<number>; cut: Map<number, WholeCut>; sizes: Map<number, number> } {
    const { kept, cut, light, sizes } = selectWhole(
      drafts.map((d, i) => ({
        picture: d.cls === 'picture',
        slide: d.slide,
        rec: d.cls === 'picture' ? d.slide : recs[i]!,
      })),
      this.heavyReserve,
      this.anchored !== undefined ? { anchored: this.anchored } : {},
    );
    for (const i of light) this.light.add(drafts[i]!);
    const cutAt: number[] = [];
    for (const [i, c] of cut) {
      const d = drafts[i]!;
      d.slide = c.slide;
      for (const k of c.kinds) d.dropped = addMissing(d.dropped, k);
      if (d.cls === 'native') d.cls = 'hybrid';
      addNote(
        d.notes,
        `past the ${WHOLE_SHARE_BYTES / 1024 ** 2} MB of detailed slides a presentation keeps whole: only its first ${MAX_DRAWN_OBJECTS} shapes and ${MAX_DRAWN_PICTURES} images are kept`,
      );
      cutAt.push(d.ref.index + 1);
    }
    if (cutAt.length)
      this.warn(
        'budget',
        `${cutAt.length} slide${cutAt.length === 1 ? '' : 's'} past the ${WHOLE_SHARE_BYTES / 1024 ** 2} MB of detailed slides a presentation keeps whole ${cutAt.length === 1 ? 'shows' : 'show'} only ${cutAt.length === 1 ? 'its' : 'their'} first ${MAX_DRAWN_OBJECTS} shapes and ${MAX_DRAWN_PICTURES} images`,
      );
    return { kept, cut, sizes };
  }

  /**
   * Q24.b: the slides that are heavy and eligible get their record, the others none, from `planRecord`, the one writer
   * (contract C-IW1): the slide as it is stored, the presentation's kind, the deck's own size measure (a slide the hub has
   * not stored yet is measured as the hub will), and `isMotion` from the deck's clips (only a video is a moving
   * background, Q25.c.b: under the arm 'own' none is passed and any own background keeps a slide out). Never fails an
   * import: a slide that cannot be planned is stored without a record. Returns how many slides carry one.
   */
  private writeRecords(p: Presentation, a: AssembleInput, light: ReadonlySet<string>): number {
    const opts = {
      kind: p.kind,
      ...(this.anchored !== undefined ? { anchored: this.anchored } : {}),
      size: (s: Slide) => storedWithin(s, SIZE_BUDGETS.slideMax),
      ...(this.wholeAnchors === 'motion' ? { isMotion: (id: string) => a.clipIds.has(id) } : {}),
    };
    let n = 0;
    for (const sec of p.sections)
      sec.slides = sec.slides.map((sl) => {
        // A light slide (`budget` measured it far from every bound) needs no record and is not planned.
        if (light.has(sl.id)) return sl;
        let next = sl;
        try {
          next = planRecord(sl, opts);
        } catch {
          this.log.add(
            'info',
            `slide ${(sl.pptx?.index ?? 0) + 1}: its pre-render record could not be planned`,
          );
        }
        if (next.prerender) n++;
        return next;
      });
    return n;
  }

  /** A slide shown as a ready-made picture is drawn as it is stored: its number is written into it. */
  private fixNumbers(p: Presentation): void {
    for (const sec of p.sections)
      sec.slides = sec.slides.map((s) => {
        if (!s.prerender || s.prerender.file) return s;
        const n = slideNumber(p, s.id);
        const objects = s.objects.map((o) => numbered(o, n));
        if (objects.every((o, i) => o === s.objects[i])) return s;
        return { ...s, objects, ...(s.pptx ? { pptx: { ...s.pptx, digest: importDigest(objects) } } : {}) };
      });
  }

  /** The file's layouts and themes put into `p`; whatever fails leaves it as it was. */
  private addLayouts(p: Presentation, stored: ReadonlyMap<string, string>, a: AssembleInput): void {
    try {
      const got = placeLayouts(p, this.layouts!, stored, {
        hasAlpha: a.hasAlpha,
        onWhite: (id) => backgroundOnWhite(id, a.slideRect),
        reserve: this.reserve,
      });
      if (!got) return;
      p.meta = { ...p.meta, themes: got.themes, ...(got.layouts.length ? { layouts: got.layouts } : {}) };
      for (const s of p.sections.flatMap((sec) => sec.slides)) {
        const theme = s.pptx && got.of.get(s.pptx.index);
        if (!theme) continue;
        // A slide at its size bound stays within it: it goes without rather than lose anything.
        const bytes = slideBytes(s);
        if (bytes <= SIZE_BUDGETS.slideMax && bytes + THEME_BYTES > SIZE_BUDGETS.slideMax) continue;
        s.theme = theme;
      }
    } catch {
      // the import is whole without them
    }
  }

  /** Step 5: remap, assemble, sanitize, digest; the follow-up's plan. */
  assemble(drafts: Draft[], stored: ReadonlyMap<string, string>, a: AssembleInput): Assembled {
    const { hash, slideRect, scan } = a;
    // Q53: a picture of shapes the job could not make is put back as its shapes BEFORE the placeholders are mapped (the
    // mapping would drop an image whose picture is not stored); the words of one that was made join the slide's text.
    for (const d of drafts) {
      if (!d.rasters?.length) continue;
      const words: string[] = [];
      for (const r of d.rasters) {
        const part = d.media.get(r.id);
        if (part !== undefined && stored.get(part)) {
          if (r.words) words.push(r.words);
          continue;
        }
        d.slide = putBackRaster(d.slide, r);
      }
      if (words.length) d.artText = [d.artText, ...words].filter(Boolean).join('\n').slice(0, ART_TEXT_CHARS);
    }
    // Remap each slide with its own batch's placeholders.
    for (const d of drafts) {
      const map = new Map<string, string>();
      for (const [ph, part] of d.media) {
        const id = stored.get(part);
        if (id) map.set(ph, id);
      }
      const before = d.slide.objects.length;
      d.slide = remapMediaIds(d.slide, map);
      if (d.slide.objects.length < before)
        addNote(d.notes, `${before - d.slide.objects.length} image(s) could not be imported`);
      if (d.slide.lyricObjectId && !d.slide.objects.some((o) => o.id === d.slide.lyricObjectId))
        delete d.slide.lyricObjectId;
      // Q53, C-SR17: the deck and the place a picture of shapes was made from, written again to tell a transplanted one.
      for (const o of d.slide.objects)
        if (o.origin?.role === 'raster' && o.origin.raster) {
          o.origin = { ...o.origin, raster: { ...o.origin.raster, file: hash, slide: d.ref.index } };
        }
      const bg = d.slide.backgroundMediaId;
      if (bg && a.hasAlpha(bg)) {
        // A picture with alpha is drawn on white, as PowerPoint lays every background (design/27 §4).
        delete d.slide.backgroundMediaId;
        if (d.cls !== 'picture') d.slide.objects.unshift(...backgroundOnWhite(bg, slideRect));
        addNote(d.notes, 'a background image with transparency is drawn on white');
      }
    }
    const p: Presentation = {
      id: a.id,
      rev: 1,
      title: a.title,
      kind: 'slides',
      meta: { tags: [] },
      sections: [],
      arrangements: [],
      source: { kind: 'pptx', fileId: hash },
      archived: false,
    };
    if (isLoop(drafts, scan.loop)) this.log.add('info', LOOP_IMPORT_NOTE);
    // One background on every slide becomes the presentation's, so the pickers swap it (the pro7 pattern). A
    // motion background stays the slides': goLive does not wait for a slide's clip (design/27 §8).
    const bgs = new Set(drafts.map((d) => d.slide.backgroundMediaId));
    const [onlyBg] = bgs;
    if (bgs.size === 1 && onlyBg && !a.clipIds.has(onlyBg)) {
      p.backgroundMediaId = onlyBg;
      for (const d of drafts) delete d.slide.backgroundMediaId;
    }
    // Provenance (the digest is set once the objects are final).
    for (const d of drafts) d.slide.pptx = provenance(d, hash, this.lo);
    // A link to a slide names its part until here.
    const ids = new Map(drafts.map((d) => [d.ref.part, d.slide.id]));
    for (const d of drafts) moveSlideLinks(d.slide, (part) => ids.get(part));
    p.sections = sectionsOf(drafts, a.sections);
    p.arrangements = [{ id: newId(), name: 'Default', sectionIds: p.sections.map((s) => s.id) }];
    sanitizePresentation(p);
    // A slide the schema refuses is stored minimal (its text, pictures and background), else as its text
    // alone, rather than failing the deck (M9: never a picture).
    const byId = new Map(drafts.map((d) => [d.slide.id, d]));
    for (const sec of p.sections)
      sec.slides = sec.slides.map((sl) => {
        const ok = Slide.safeParse(sl);
        if (ok.success) return ok.data;
        const d = byId.get(sl.id);
        this.warn(
          'slide',
          `slide ${(sl.pptx?.index ?? 0) + 1} could not be stored as converted: only its text and images are kept`,
        );
        if (!d) return Slide.parse({ id: sl.id, objects: [] });
        const kept = d.slide.objects.length;
        d.slide = minimalSlide(d.slide);
        if (d.slide.objects.length < kept) d.dropped = addMissing(d.dropped, 'decoration');
        if (d.cls === 'native') d.cls = 'hybrid';
        addNote(d.notes, 'not storable as converted: only its text and images are kept');
        d.slide.pptx = provenance(d, hash, this.lo);
        const again = Slide.safeParse(d.slide);
        if (again.success) return again.data;
        // The text rescue: each text object rebuilt from its text and box alone.
        d.slide = { ...d.slide, objects: rescuedTexts(d.slide.objects) };
        delete d.slide.lyricObjectId;
        d.dropped = addMissing(d.dropped, 'slide');
        d.slide.pptx = provenance(d, hash, this.lo);
        const text = Slide.safeParse(d.slide);
        return text.success ? text.data : Slide.parse({ id: sl.id, objects: [], pptx: d.slide.pptx });
      });
    const parsed = liveNumbers(Presentation.parse(p));
    // The digest of the import's objects (every object here has an origin, `imported`): the "unedited" test
    // of the follow-up and re-import (`digest.ts`).
    for (const sl of parsed.sections.flatMap((s) => s.slides))
      if (sl.pptx) sl.pptx.digest = importDigest(sl.objects);
    // Q24.b: the pre-render record of each slide in its final stored form, written by `planRecord` alone.
    const lightIds = new Set(
      drafts.filter((d) => this.light.has(d) && d.cls !== 'picture').map((d) => d.slide.id),
    );
    const kept = this.whole ? this.writeRecords(parsed, a, lightIds) : 0;
    if (kept) this.fixNumbers(parsed);
    const slides = parsed.sections.flatMap((s) => s.slides);
    const classes = slides.map((sl) => sl.pptx?.class ?? 'native');
    const counts = {
      native: classes.filter((c) => c === 'native').length,
      hybrid: classes.filter((c) => c === 'hybrid').length,
      picture: classes.filter((c) => c === 'picture').length,
    };
    parsed.source = {
      kind: 'pptx',
      fileId: hash,
      native: { version: CONVERTER_VERSION, slides: slides.length, ...counts, slideRect },
    };
    this.log.add(
      'info',
      `${slides.length} slide(s): ${counts.native} native, ${counts.hybrid} hybrid, ${counts.picture} image`,
    );
    const line = keptWholeLine(kept);
    if (line) this.log.add('info', line);
    const lo = loSlides(drafts, slides);
    if (lo.length) this.log.add('info', `${lo.length} slide(s) wait for LibreOffice`);
    const gaps = slides.filter((sl) => sl.pptx?.missing?.length).length;
    if (gaps)
      this.log.add('info', `${gaps} slide(s) have something ordo cannot draw (no LibreOffice on this hub)`);
    const fonts = missingFonts(fontFamilies(slides), a.libraryFamilies);
    for (const f of fonts) this.log.add('info', `font not available: ${f}`);
    parsed.source.log = this.log.toString();
    if (this.layouts) this.addLayouts(parsed, stored, a);
    return { p: parsed, lo, missingFonts: fonts, whole: kept };
  }
}
