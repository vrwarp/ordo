/** Scoring one deck of the reference corpus: import, draw, mask, compare (the protocol is in ../README.md). */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Slide } from '@ordo/domain';
import { importPro7, pro7UrlPath } from '@ordo/importers';
import { type AcceptedReason, acceptedFacts, acceptedReasons } from './accepted.ts';
import {
  acceptSeeThrough,
  type BackdropCheck,
  BACKDROP_STEP,
  checkBackdrop,
  clearSquares,
  colourWithoutAlpha,
  plainColour,
  splitBackdrop,
} from './backdrop.ts';
import {
  applyMask,
  buildMask,
  type ExclusionReason,
  type MaskReason,
  type Quad,
  type SlideFacts,
  type SlideMask,
  slideFacts,
  staticExclusion,
  strayLinkPixels,
} from './classify.ts';
import { type ExtraFace, withExtraFaces } from './extra-faces.ts';
import { extractDeckSlideSources } from './features.ts';
import { planFonts } from './fonts.ts';
import { plateMae, plateSsim, reduce, scorePlates } from './ink.ts';
import { decodePng, hasTransparency, readPng } from './png.ts';
import { type ReferenceDeck, readReferencePro, safeFolderName, sampleEvenly } from './reference.ts';
import { referenceTags } from './reference-tags.ts';
import type { Pro7HeadlessRenderer } from './renderer.ts';
import type { RgbaImage, SlideDiagnosticSource, SlideScore } from './types.ts';

export type SlideOutcome =
  | {
      n: number;
      status: 'scored';
      score: SlideScore;
      /** Pixels masked, by reason. */
      masked: Partial<Record<MaskReason, number>>;
      backdrop: BackdropCheck;
      /** Pixels in the link outline's colour nothing in the document explains. */
      strayLink: number;
      /** Differences ordo keeps on purpose (`accepted.ts`): the slide is counted apart. */
      accepted?: AcceptedReason[];
    }
  | { n: number; status: 'excluded'; reason: ExclusionReason; backdrop?: BackdropCheck }
  /** Left out by `--max-slides`. */
  | { n: number; status: 'unsampled' };

export type ReferenceDeckResult = {
  name: string;
  title: string;
  /** Its folder under `renders/`. */
  folder: string;
  slideCount: number;
  slides: SlideOutcome[];
  /** Names the fonts (`FontPlan.fingerprint`) and the browser the deck was drawn with. */
  fonts: string;
  /** Families drawn with other widths than the reference's: [asked for, drawn with]. */
  substituted: [string, string][];
  /** What the import should have said about a font and did not (`FontPlan.problems`). */
  fontProblems: string[];
  importNotes: string[];
  ms: number;
};

export type ReferenceDeckOptions = {
  outDir: string;
  exportCompat: boolean;
  /** ProPresenter's picture for missing media (`findPlaceholder`). */
  placeholderPath?: string;
  maxSlides?: number;
  /** Only these slides (1-based). */
  only?: readonly number[];
  /** Faces to try under the names of families the decks ask for (`--extra-faces`). */
  extraFaces?: readonly ExtraFace[];
};

export type LoadedDeck = {
  title: string;
  slides: Slide[];
  sources: SlideDiagnosticSource[];
  facts: SlideFacts[];
  mediaFiles: Map<string, string>;
  presentationBackgroundMediaId?: string;
  importNotes: string[];
};

type Msg = Record<string, unknown>;

/** Every media path a deck's slides name. */
function mediaPaths(sources: readonly SlideDiagnosticSource[]): Set<string> {
  const out = new Set<string>();
  const add = (url: unknown) => {
    const p = pro7UrlPath(url as Parameters<typeof pro7UrlPath>[0])?.replace(/^\/+/, '');
    if (p) out.add(p);
  };
  for (const s of sources) {
    for (const a of (s.pro7SlideJson.mediaActions as Msg[] | undefined) ?? [])
      add(((a.media as Msg | undefined)?.element as Msg | undefined)?.url);
    for (const e of (s.baseSlide?.elements as Msg[] | undefined) ?? [])
      add((((e.element as Msg | undefined)?.fill as Msg | undefined)?.media as Msg | undefined)?.url);
  }
  return out;
}

/**
 * Import a deck. The corpus has no media, so every media path it names is given ProPresenter's own placeholder: both sides
 * then show the same picture, and the text over it can be compared.
 */
export async function loadDeck(
  deck: ReferenceDeck,
  opts: Pick<ReferenceDeckOptions, 'exportCompat' | 'placeholderPath'>,
): Promise<LoadedDeck> {
  const bytes = await readReferencePro(deck);
  const sources = extractDeckSlideSources(bytes, { exportCompat: opts.exportCompat });
  const files = new Map<string, Uint8Array>([[deck.proPath.split('/').pop()!, bytes]]);
  if (opts.placeholderPath) {
    const picture = new Uint8Array(await readFile(opts.placeholderPath));
    for (const p of mediaPaths(sources)) if (!files.has(p)) files.set(p, picture);
  }
  const imported = await importPro7(files, { phase: 'documents', exportCompat: opts.exportCompat });
  const pres = imported.presentations[0];
  if (!pres || imported.presentations.length !== 1)
    throw new Error(
      `imported ${imported.presentations.length} presentations: ${imported.log.map((l) => l.message).join('; ')}`,
    );
  const slides = pres.sections.flatMap((s) => s.slides);
  for (const [what, n] of [
    ['imported', slides.length],
    ['decoded', sources.length],
  ] as const)
    if (n !== deck.slideCount)
      throw new Error(`${what} ${n} slides, ProPresenter exported ${deck.slideCount}`);
  return {
    title: pres.title,
    slides,
    sources,
    facts: sources.map(slideFacts),
    mediaFiles: new Map(imported.media.map((m) => [m.key, opts.placeholderPath!])),
    presentationBackgroundMediaId: pres.backgroundMediaId,
    importNotes: imported.log.map((l) => `[${l.level}] ${l.message}`),
  };
}

/** The slide without the text of live elements: its words are arbitrary and may spill out of the masked box. */
function withoutLiveText(slide: Slide, live: readonly Quad[]): Slide {
  if (!live.length) return slide;
  const near = (a: number, b: number) => Math.abs(a - b) <= 2;
  const isLive = (b: { x: number; y: number; w: number; h: number }) =>
    live.some((q) => near(q.x, b.x) && near(q.y, b.y) && near(q.w, b.w) && near(q.h, b.h));
  return { ...slide, objects: slide.objects.filter((o) => o.type !== 'text' || !isLive(o.box)) };
}

/** Whether next to nothing of the slide is empty, so that ink cannot be told by alpha. */
function isOpaque(img: RgbaImage, m: SlideMask): boolean {
  let clear = 0;
  let count = 0;
  for (let i = 0; i < m.mask.length; i++) {
    if (m.mask[i]) continue;
    count++;
    if (img.data[i * 4 + 3]! < 24) clear++;
  }
  return clear < count * 0.01;
}

const round = (x: number, digits = 4) => Math.round(x * 10 ** digits) / 10 ** digits;

function rounded(s: SlideScore): SlideScore {
  const out = { ...s, ssim: round(s.ssim), overallMae: round(s.overallMae), alphaMae: round(s.alphaMae) };
  out.backgroundMae = round(s.backgroundMae);
  if (s.ssimBlack !== undefined) out.ssimBlack = round(s.ssimBlack);
  if (s.ssimWhite !== undefined) out.ssimWhite = round(s.ssimWhite);
  out.boxMaes = s.boxMaes.map((b) => ({ ...b, mae: round(b.mae) }));
  if (s.ms1920 !== undefined) out.ms1920 = round(s.ms1920, 1);
  if (s.ink)
    out.ink = {
      ...s.ink,
      score: round(s.ink.score),
      ssim: round(s.ink.ssim),
      iou: round(s.ink.iou),
      tone: round(s.ink.tone),
      box: round(s.ink.box),
      active: round(s.ink.active),
    };
  return out;
}

export async function scoreReferenceDeck(
  renderer: Pro7HeadlessRenderer,
  deck: ReferenceDeck,
  opts: ReferenceDeckOptions,
): Promise<ReferenceDeckResult> {
  const t0 = performance.now();
  const loaded = await loadDeck(deck, opts);
  const { facts, sources } = loaded;
  const placeholder = opts.placeholderPath ? await readPng(opts.placeholderPath) : undefined;

  const outcomes = new Map<number, SlideOutcome>();
  const wanted = opts.only ? new Set(opts.only) : undefined;
  const scorable: number[] = [];
  for (let n = 1; n <= deck.slideCount; n++) {
    if (wanted && !wanted.has(n)) continue;
    const reason = staticExclusion(facts[n - 1]!, !!placeholder);
    if (reason) outcomes.set(n, { n, status: 'excluded', reason });
    else scorable.push(n);
  }
  const chosen = new Set(sampleEvenly(scorable, opts.maxSlides));
  for (const n of scorable) if (!chosen.has(n)) outcomes.set(n, { n, status: 'unsampled' });

  // The whole deck's fonts, not the sample's: the fingerprint must not depend on which slides were drawn.
  const plan = withExtraFaces(planFonts(loaded.slides), loaded.slides, opts.extraFaces);
  const folder = safeFolderName(deck.name);
  const dir = join(opts.outDir, 'renders', folder);
  await mkdir(dir, { recursive: true });
  const page = await renderer.openDeck({
    slides: loaded.slides,
    presentationBackgroundMediaId: loaded.presentationBackgroundMediaId,
    mediaFiles: loaded.mediaFiles,
    fonts: plan.fonts,
  });
  try {
    for (const n of chosen) {
      const f = facts[n - 1]!;
      const source = sources[n - 1]!;
      const whole = loaded.slides[n - 1]!;
      const refPngPath = deck.pngPaths[n - 1]!;
      const png = await readPng(refPngPath);
      const mask = buildMask(png, f);
      const ref = applyMask(png, mask);

      const split = splitBackdrop(whole);
      const leftOut = f.drawsBackgroundColor || hasTransparency(png);
      const slide = withoutLiveText(leftOut ? split.content : whole, f.live);

      const drawn = await page.render(slide);
      const ordoPngPath = join(dir, `${n}.png`);
      await writeFile(ordoPngPath, drawn.png);
      const cand = applyMask(decodePng(drawn.png), mask);

      const squares = clearSquares(
        png,
        f.drawsBackgroundColor && f.backgroundMedia ? placeholder : undefined,
      );
      const jpeg = await page.sample(deck.jpegPaths[n - 1]!, BACKDROP_STEP);
      if (jpeg.width !== 1920 || jpeg.height !== 1080)
        throw new Error(`slide ${n}: the JPEG is ${jpeg.width}×${jpeg.height}`);
      const colour = plainColour(split.backdrop);
      const backdrop = acceptSeeThrough(
        checkBackdrop(squares, jpeg.rgb, colour ?? decodePng((await page.render(split.backdrop!)).png)),
        split.backdrop,
        colourWithoutAlpha(source.baseSlide),
        squares,
        jpeg.rgb,
      );

      let ground: RgbaImage | undefined;
      const opaque = isOpaque(ref, mask);
      if (opaque && slide.objects.some((o) => o.type === 'text')) {
        const bare = { ...slide, objects: slide.objects.filter((o) => o.type !== 'text') };
        ground = applyMask(decodePng((await page.render(bare)).png), mask);
      }
      const media = f.backgroundMedia || f.fullMedia.length > 0;
      const r = reduce(ref);
      const c = reduce(cand);
      const blocks = plateSsim(r, c);
      const under = ground ?? (media && placeholder && opaque ? applyMask(placeholder, mask) : undefined);
      let ink = scorePlates(r, c, blocks, under && reduce(under));
      // An opaque slide without text is all ground and no ink; the ground itself is then what there is to compare.
      if (!ink && !media) ink = scorePlates(r, c, blocks);
      if (!ink) {
        const reason = f.live.length ? 'live-text-only' : media ? 'placeholder-only' : 'blank';
        outcomes.set(n, { n, status: 'excluded', reason, backdrop });
        continue;
      }
      const features = [...source.features, ...referenceTags(source, slide, f, plan.substituted)];
      const mae = plateMae(
        r,
        c,
        slide.objects.map((o) => o.box),
      );
      const score: SlideScore = {
        n,
        ssim: opaque ? blocks.black : Math.min(blocks.black, blocks.white),
        ssimBlack: blocks.black,
        ssimWhite: blocks.white,
        transparentRef: !opaque,
        overallMae: mae.all,
        backgroundMae: mae.outside,
        alphaMae: mae.alpha,
        boxMaes: slide.objects.map((o, i) => ({
          objectId: o.id,
          type: o.type,
          box: { x: o.box.x, y: o.box.y, w: o.box.w, h: o.box.h },
          mae: mae.boxes[i]!,
        })),
        features,
        refPngPath,
        ordoPngPath,
        ms1920: drawn.ms1920,
        ink,
      };
      const accepted = acceptedReasons(acceptedFacts(source, f), r, c);
      const masked: Partial<Record<MaskReason, number>> = {};
      for (const [k, v] of Object.entries(mask.pixels)) if (v) masked[k as MaskReason] = v;
      outcomes.set(n, {
        n,
        status: 'scored',
        score: rounded(score),
        masked,
        backdrop,
        strayLink: strayLinkPixels(png, mask),
        ...(accepted.length ? { accepted } : {}),
      });
    }
  } finally {
    await page.close();
  }
  return {
    name: deck.name,
    title: loaded.title,
    folder,
    slideCount: deck.slideCount,
    slides: [...outcomes.values()].sort((a, b) => a.n - b.n),
    fonts: `${plan.fingerprint}@${renderer.version.split('.')[0]}`,
    substituted: [...plan.substituted].sort(),
    fontProblems: plan.problems,
    importNotes: loaded.importNotes,
    ms: Math.round(performance.now() - t0),
  };
}
