/**
 * The reference mode's baseline: one line of text per deck, so that 1,980 slides take tens of kilobytes and a diff shows
 * which decks moved.
 *
 * `slides`: space-separated entries in slide order, `<n>:<ssim>/<ink>` in ten-thousandths, with `b` after it when the backdrop
 * colour is known to be wrong and `~<reason>+<reason>` when it has an accepted difference (`accepted.ts`), or `<n>:-<reason>`
 * for an excluded slide. `fonts` is the deck's font fingerprint and the browser's major version: a deck drawn
 * with others here than where the baseline was written gets wider limits, and is named.
 */
import { ACCEPTED, type AcceptedReason } from './accepted.ts';
import type { ExclusionReason } from './classify.ts';
import type { ReferenceDeckResult, SlideOutcome } from './reference-deck.ts';

export const REFERENCE_BASELINE_VERSION = 1;

export type BaselineSlide =
  | { ssim: number; ink: number; badBackdrop: boolean; accepted?: AcceptedReason[] }
  | { excluded: ExclusionReason; badBackdrop: boolean };
export type BaselineDeck = { fonts: string; slides: Map<number, BaselineSlide> };
export type ReferenceBaseline = Map<string, BaselineDeck>;

type BaselineFile = {
  version: number;
  about: string;
  decks: Record<string, { fonts: string; slides: string }>;
};

const tenThousandths = (x: number) => Math.round(x * 10_000);

export function baselineSlide(s: SlideOutcome): BaselineSlide | undefined {
  if (s.status === 'unsampled') return undefined;
  const badBackdrop = s.backdrop?.verdict === 'mismatch';
  if (s.status === 'excluded') return { excluded: s.reason, badBackdrop };
  return {
    ssim: s.score.ssim,
    ink: s.score.ink?.score ?? 0,
    badBackdrop,
    ...(s.accepted?.length ? { accepted: s.accepted } : {}),
  };
}

export function baselineOf(results: readonly ReferenceDeckResult[]): ReferenceBaseline {
  const out: ReferenceBaseline = new Map();
  for (const r of results) {
    const slides = new Map<number, BaselineSlide>();
    for (const s of r.slides) {
      const b = baselineSlide(s);
      if (b) slides.set(s.n, b);
    }
    out.set(r.name, { fonts: r.fonts, slides });
  }
  return out;
}

export function encodeBaseline(b: ReferenceBaseline): string {
  const file: BaselineFile = {
    version: REFERENCE_BASELINE_VERSION,
    about: 'Written by `pro7-fidelity --reference --write-baseline`; format in src/reference-baseline.ts',
    decks: {},
  };
  // By code unit, not by locale: the order must not depend on the machine.
  for (const name of [...b.keys()].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0))) {
    const d = b.get(name)!;
    file.decks[name] = {
      fonts: d.fonts,
      slides: [...d.slides]
        .sort((x, y) => x[0] - y[0])
        .map(([n, s]) => {
          const mark = s.badBackdrop ? 'b' : '';
          return 'excluded' in s
            ? `${n}:-${s.excluded}${mark && '+b'}`
            : `${n}:${tenThousandths(s.ssim)}/${tenThousandths(s.ink)}${mark}${s.accepted ? `~${s.accepted.join('+')}` : ''}`;
        })
        .join(' '),
    };
  }
  return `${JSON.stringify(file, null, 2)}\n`;
}

export function decodeBaseline(text: string): ReferenceBaseline {
  const file = JSON.parse(text) as BaselineFile;
  if (file.version !== REFERENCE_BASELINE_VERSION || !file.decks)
    throw new Error(`not a version ${REFERENCE_BASELINE_VERSION} reference baseline`);
  const out: ReferenceBaseline = new Map();
  for (const [name, d] of Object.entries(file.decks)) {
    const slides = new Map<number, BaselineSlide>();
    for (const e of d.slides.split(' ').filter(Boolean)) {
      const m = /^(\d+):(?:-([a-z-]+)(\+b)?|(\d+)\/(\d+)(b)?(?:~([a-z+-]+))?)$/.exec(e);
      const accepted = m?.[7]?.split('+') as AcceptedReason[] | undefined;
      if (!m || accepted?.some((a) => !ACCEPTED.some((k) => k.reason === a)))
        throw new Error(`baseline of "${name}": cannot read "${e}"`);
      slides.set(
        Number(m[1]),
        m[2]
          ? { excluded: m[2] as ExclusionReason, badBackdrop: !!m[3] }
          : {
              ssim: Number(m[4]) / 10_000,
              ink: Number(m[5]) / 10_000,
              badBackdrop: !!m[6],
              ...(accepted ? { accepted } : {}),
            },
      );
    }
    out.set(name, { fonts: d.fonts, slides });
  }
  return out;
}

/** The baseline with the decks and slides of a partial run put over it. */
export function mergeBaseline(old: ReferenceBaseline, run: ReferenceBaseline): ReferenceBaseline {
  const out: ReferenceBaseline = new Map(old);
  for (const [name, d] of run) {
    const before = old.get(name);
    // Slides drawn with other fonts cannot share an entry: its fingerprint stands for all of them.
    const keep = before && before.fonts === d.fonts ? before.slides : new Map<number, BaselineSlide>();
    out.set(name, { fonts: d.fonts, slides: new Map([...keep, ...d.slides]) });
  }
  return out;
}

export type ReferenceLimits = {
  maxSlideDrop: number;
  maxDeckDrop: number;
  maxSlideInkDrop: number;
  maxDeckInkDrop: number;
  /** × the limits, for a deck drawn with other fonts or another browser than the baseline's. */
  fontDriftSlack: number;
  requireGain: boolean;
};

export const DEFAULT_LIMITS: ReferenceLimits = {
  maxSlideDrop: 0.005,
  maxDeckDrop: 0.002,
  maxSlideInkDrop: 0.03,
  maxDeckInkDrop: 0.01,
  fontDriftSlack: 3,
  requireGain: false,
};

export type ReferenceComparison = {
  passed: boolean;
  /** Why it failed, one line each. */
  failures: string[];
  /** What changed without failing. */
  notes: string[];
  compared: number;
  ssim: { before: number; after: number };
  ink: { before: number; after: number };
  /** The same for the slides with an accepted difference, which are in none of the above. */
  accepted: {
    compared: number;
    ssim: { before: number; after: number };
    ink: { before: number; after: number };
  };
};

type Scores = Record<'ssimB' | 'ssimA' | 'inkB' | 'inkA', number[]>;
const scores = (): Scores => ({ ssimB: [], ssimA: [], inkB: [], inkA: [] });
/** The two groups of slides, and what their means are called. */
const GROUPS = ['', ' of accepted differences'] as const;

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

/** The means that fell by more than a deck may, as text. */
function meanDrops(s: Scores, limits: ReferenceLimits, slack: number): string[] {
  return (
    [
      ['SSIM', s.ssimB, s.ssimA, limits.maxDeckDrop],
      ['ink', s.inkB, s.inkA, limits.maxDeckInkDrop],
    ] as const
  )
    .filter(([, b, a, limit]) => mean(b) - mean(a) > limit * slack + 1e-9)
    .map(([what, b, a]) => `${what} ${pct(mean(b))} -> ${pct(mean(a))} over ${b.length} slides`);
}

/**
 * A run against the baseline. Fails when a slide or a deck drops by more than its limit on either metric, when a slide that
 * was scored no longer is, when a slide that agreed with a blank reference now draws something, when a backdrop goes wrong,
 * when the import has a font problem, and when a deck of `expected` (the decks the run was meant to score) has no result.
 *
 * Slides with an accepted difference are held to the same limits against their own scores, in means of their own. Which
 * group a slide is in is the baseline's word: one that turns into an accepted difference is still compared as before.
 *
 * Other fonts or another browser than the baseline's widen a deck's limits (`fontDriftSlack`), but never the limits on the mean of all
 * slides: another build of a font moves single slides, not every slide the same way.
 */
export function compareReference(
  results: readonly ReferenceDeckResult[],
  baseline: ReferenceBaseline,
  expected: readonly string[],
  limits: ReferenceLimits = DEFAULT_LIMITS,
): ReferenceComparison {
  const failures: string[] = [];
  const notes: string[] = [];
  const all = [scores(), scores()] as const;
  const done = new Set(results.map((r) => r.name));
  for (const name of expected)
    if (!done.has(name))
      failures.push(`"${name}": no result${baseline.has(name) ? '' : ' (and no baseline)'}`);

  let fresh = 0;
  let drifted = 0;
  for (const r of results) {
    for (const p of r.fontProblems ?? []) failures.push(`"${r.name}": font ${p}`);
    const before = baseline.get(r.name);
    if (!before) {
      fresh += r.slides.length;
      notes.push(`"${r.name}": not in the baseline`);
      continue;
    }
    const drift = before.fonts !== r.fonts;
    if (drift) drifted++;
    if (drift)
      notes.push(
        `"${r.name}": drawn with other fonts or another browser than the baseline (${before.fonts} -> ${r.fonts}); limits ×${limits.fontDriftSlack}`,
      );
    const slack = drift ? limits.fontDriftSlack : 1;
    const groups = [scores(), scores()] as const;
    for (const s of r.slides) {
      const now = baselineSlide(s);
      if (!now) continue;
      const was = before.slides.get(s.n);
      const where = `"${r.name}" slide ${s.n}`;
      if (!was) {
        fresh++;
        continue;
      }
      if (now.badBackdrop && !was.badBackdrop)
        failures.push(
          `${where}: the backdrop no longer matches the JPEG (${JSON.stringify(s.status !== 'unsampled' && s.backdrop)})`,
        );
      if (was.badBackdrop && !now.badBackdrop) notes.push(`${where}: the backdrop now matches the JPEG`);
      if ('excluded' in was) {
        if ('excluded' in now) continue;
        if (was.excluded !== 'missing-media' && now.ink < 0.5)
          failures.push(
            `${where}: was ${was.excluded}, now draws what the reference does not have (ink ${pct(now.ink)})`,
          );
        else notes.push(`${where}: was excluded (${was.excluded}), now scored`);
        continue;
      }
      if ('excluded' in now) {
        failures.push(`${where}: was scored, now excluded (${now.excluded})`);
        continue;
      }
      const own = groups[was.accepted ? 1 : 0];
      const [had, has] = [was.accepted?.join('+') ?? 'none', now.accepted?.join('+') ?? 'none'];
      if (had !== has) notes.push(`${where}: accepted differences ${had} -> ${has}`);
      own.ssimB.push(was.ssim);
      own.ssimA.push(now.ssim);
      own.inkB.push(was.ink);
      own.inkA.push(now.ink);
      // The baseline keeps four digits.
      if (was.ssim - now.ssim > limits.maxSlideDrop * slack + 1e-9)
        failures.push(`${where}: SSIM ${pct(was.ssim)} -> ${pct(now.ssim)}`);
      if (was.ink - now.ink > limits.maxSlideInkDrop * slack + 1e-9)
        failures.push(`${where}: ink ${pct(was.ink)} -> ${pct(now.ink)}`);
    }
    for (const [i, own] of groups.entries()) {
      failures.push(...meanDrops(own, limits, slack).map((d) => `"${r.name}": mean ${d}${GROUPS[i]}`));
      for (const k of Object.keys(own) as (keyof Scores)[]) all[i]![k].push(...own[k]);
    }
  }
  // Of one deck it would say the same thing twice.
  if (results.length > 1)
    for (const [i, own] of all.entries())
      failures.push(...meanDrops(own, limits, 1).map((d) => `all decks: mean ${d}${GROUPS[i]}`));
  if (drifted > results.length / 2)
    notes.push(
      `${drifted} of ${results.length} decks are drawn with other fonts or another browser: install the fonts of CI's fidelity job, or write the baseline again from its artifact`,
    );
  if (fresh) notes.push(`${fresh} slide(s) are not in the baseline and were not compared`);
  const [main, apart] = all.map((s) => ({
    compared: s.ssimB.length,
    ssim: { before: mean(s.ssimB), after: mean(s.ssimA) },
    ink: { before: mean(s.inkB), after: mean(s.inkA) },
  })) as [ReferenceComparison['accepted'], ReferenceComparison['accepted']];
  const { ssim, ink } = main;
  if (!main.compared && !apart.compared) failures.push('no slide could be compared with the baseline');
  if (limits.requireGain && !(ssim.after > ssim.before + 1e-6 || ink.after > ink.before + 1e-6))
    failures.push('--require-gain: neither metric rose');
  return { passed: failures.length === 0, failures, notes, ...main, accepted: apart };
}
