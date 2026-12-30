/** Its fonts, and the characters they lack. */
import {
  type AssetJob,
  FALLBACK_FAMILIES,
  type FontLoad,
  FontResolver,
  GlyphCoverage,
  contextMetrics,
  installFontEnv,
  jobFontFamilies,
  registerBlankFace,
} from '@ordo/renderer';
import type { Steps } from '../lanes.ts';
import { readFile } from './files.ts';
import { post, scope } from './state.ts';
import type { DrawTiming } from './surface.ts';

// Fonts (design/27 §10): every face under a fresh internal family name, so a face that loads late (a retry,
// a font added during the service) is used by the next draw without restarting this worker. Text of every
// kind resolves families through it.
const fonts = new FontResolver({
  set: scope.fonts,
  data: async (f) => (await readFile(f.hash)).blob.arrayBuffer(),
});
installFontEnv(fonts);
// A retry that loaded a face: tell the link, which draws again the slides that fell back for it.
/** Counts the face changes: a frame's key follows it, so a frame of fallback glyphs is never copied once a face has arrived. */
export let fontEpoch = 0;
fonts.onChange((c) => {
  fontEpoch++;
  if (!c.late) return;
  const { loaded, failed } = fonts.stats();
  post({ t: 'fonts', loaded, failed, ready: c.families });
});

// Font coverage (design/27 §10): the characters a job drew that no face of this worker covers, so the
// machine's own fallback face drew them. The drawing surface's text calls are noted (`measuring`) and probed
// on a 1x1 canvas of their own after the job's picture is sent; verdicts are kept until the faces change.
// The probe measures each character with the stack's faces before ordo's blank face, which every code point
// lands on as nothing, so its verdict never depends on the fonts this computer has (blankface.ts). It is
// registered once here, beside the resolver's faces and under a name no font string holds.
const blank = registerBlankFace(scope.fonts);
let probe: ((font: string, text: string) => ArrayLike<number>) | null = null;
export const coverage = new GlyphCoverage((font, text) => {
  if (!probe) {
    const c = new OffscreenCanvas(1, 1).getContext('2d');
    if (!c) throw new Error('2D context unavailable'); // the probe fails: no miss is reported
    probe = contextMetrics(c);
  }
  return probe(font, text);
}, blank);
fonts.onChange(() => coverage.reset());

export async function loadFonts(list: FontLoad[]): Promise<void> {
  const r = await fonts.sync(list);
  post({ t: 'fonts', loaded: r.loaded, failed: r.failed, ready: r.ready.length ? r.ready : undefined });
}

/** Missing families a 'done' message reports: as many as the link keeps (FromAsset, protocol health). */
const MAX_FONT_FALLBACKS = 20;
/** Characters without a face a 'done' message reports. */
const MAX_UNCOVERED = 32;

export function fontFallbacks(job: AssetJob): string[] | undefined {
  const missing = jobFontFamilies(job, { fallbacks: false }).filter(
    (f) => !fonts.isLoaded(f) && !FALLBACK_FAMILIES.has(f),
  );
  return missing.length ? missing.slice(0, MAX_FONT_FALLBACKS) : undefined;
}

/** Characters probed per slice for coverage (about 1.5 ms for new Han characters on this container). */
const PROBE_CHARS = 32;
/** Probe slices per job at most; what is left is probed in the last one. */
const PROBE_SLICES = 256;

/**
 * The characters of a job's text no face covers, probed in slices of PROBE_CHARS after it was sent. Nothing
 * has a verdict before the blank face has loaded (once, as the worker starts): a job drawn before then waits
 * for it, so its characters are still reported; a blank face that could not load reports nothing.
 */
export async function probeCoverage(timing: DrawTiming, steps: Steps): Promise<string> {
  const text = timing.text;
  if (!text?.size) return '';
  if (!(await blank.loaded)) return '';
  // Characters seen before have their verdicts: lookups only, no slice.
  if (coverage.probeSome(text, 0)) return coverage.misses(text, MAX_UNCOVERED);
  for (let i = 0; i < PROBE_SLICES; i++)
    if (await steps.slice(() => coverage.probeSome(text, PROBE_CHARS), 'probe')) break;
  return steps.slice(() => coverage.misses(text, MAX_UNCOVERED), 'probe-misses');
}
