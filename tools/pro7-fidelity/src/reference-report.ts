/** The reference mode's report: every slide of the corpus is in one of its counts. */
import { ACCEPTED, type AcceptedReason } from './accepted.ts';
import type { BackdropCheck } from './backdrop.ts';
import { EXCLUSION_REASONS, MASK_REASONS } from './classify.ts';
import { buildFeatureClusters } from './diagnostics.ts';
import type { ReferenceDeckResult, SlideOutcome } from './reference-deck.ts';
import type { DeckScore, FeatureCluster, SummaryReport } from './types.ts';

type Scored = Extract<SlideOutcome, { status: 'scored' }>;
const drawnOf = (r: ReferenceDeckResult): Scored[] =>
  r.slides.filter((s): s is Scored => s.status === 'scored');
/** The slides whose score judges the import: without those with an accepted difference. */
export const scoredOf = (r: ReferenceDeckResult): Scored[] => drawnOf(r).filter((s) => !s.accepted?.length);
export const acceptedOf = (r: ReferenceDeckResult): Scored[] => drawnOf(r).filter((s) => s.accepted?.length);

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const round4 = (x: number) => Math.round(x * 10_000) / 10_000;
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
/** A deck name inside a Markdown table cell. */
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ');

export type ReferenceSummary = SummaryReport & {
  meanInk: number;
  /** Mean over decks of each deck's mean: a deck of 101 slides counts as one of three. */
  deckMeanSsim: number;
  deckMeanInk: number;
  corpusSlides: number;
  /** Slides with a difference ordo keeps on purpose, in none of the means above. */
  accepted: {
    slides: number;
    meanInk: number;
    meanSsim: number;
    /** A slide may have several reasons. */
    reasons: Record<AcceptedReason, { slides: number; meanInk: number; meanSsim: number }>;
    perSlide: { deck: string; n: number; reasons: AcceptedReason[]; ink: number; ssim: number }[];
  };
  counts: {
    scored: number;
    unsampled: number;
    /** Slides of selected decks not asked for (`--slides`). */
    notAsked: number;
    failedDecks: number;
    failedDeckSlides: number;
    excluded: Record<string, number>;
    /** Scored slides with something masked, by reason. */
    masked: Record<string, number>;
    backdrop: Record<BackdropCheck['verdict'], number>;
  };
  /** What the import should have said about fonts, and in how many decks it did not. */
  fontProblems: { problem: string; decks: number }[];
  errors: { deck: string; error: string }[];
};

export function summarize(
  results: readonly ReferenceDeckResult[],
  errors: readonly { deck: string; slideCount: number; error: string }[],
  opts: { exportCompat: boolean },
): ReferenceSummary {
  const decks: DeckScore[] = [];
  const excluded = Object.fromEntries(EXCLUSION_REASONS.map((r) => [r, 0]));
  const masked = Object.fromEntries(MASK_REASONS.map((r) => [r, 0]));
  const backdrop = { match: 0, mismatch: 0, covered: 0, seeThrough: 0 };
  let unsampled = 0;
  let notAsked = 0;
  for (const r of results) {
    notAsked += r.slideCount - r.slides.length;
    for (const s of r.slides) {
      if (s.status === 'unsampled') unsampled++;
      else if (s.status === 'excluded') excluded[s.reason]!++;
      else if (!s.accepted?.length) for (const k of Object.keys(s.masked)) masked[k]!++;
      if (s.status !== 'unsampled' && s.backdrop) backdrop[s.backdrop.verdict]++;
    }
    const scored = scoredOf(r);
    if (!scored.length) continue;
    const ssim = scored.map((s) => s.score.ssim);
    decks.push({
      name: r.name,
      kind: 'reference',
      title: r.title,
      slideCount: scored.length,
      ssim: round4(mean(ssim)),
      minSlideSsim: Math.min(...ssim),
      perSlide: scored.map((s) => s.score),
      importNotes: r.importNotes,
    });
  }
  const slides = decks.flatMap((d) => d.perSlide);
  const kept = results.flatMap((r) =>
    acceptedOf(r).map((s) => ({
      deck: r.name,
      n: s.n,
      reasons: s.accepted!,
      ink: s.score.ink!.score,
      ssim: s.score.ssim,
    })),
  );
  const means = (list: typeof kept) => ({
    slides: list.length,
    meanInk: round4(mean(list.map((s) => s.ink))),
    meanSsim: round4(mean(list.map((s) => s.ssim))),
  });
  const problems = new Map<string, number>();
  for (const r of results) for (const p of r.fontProblems) problems.set(p, (problems.get(p) ?? 0) + 1);
  return {
    createdAt: new Date().toISOString(),
    exportCompat: opts.exportCompat,
    meanSsim: round4(mean(slides.map((s) => s.ssim))),
    meanInk: round4(mean(slides.map((s) => s.ink!.score))),
    deckMeanSsim: round4(mean(decks.map((d) => d.ssim))),
    deckMeanInk: round4(mean(decks.map((d) => mean(d.perSlide.map((s) => s.ink!.score))))),
    totalSlides: slides.length,
    corpusSlides:
      results.reduce((a, r) => a + r.slideCount, 0) + errors.reduce((a, e) => a + e.slideCount, 0),
    accepted: {
      ...means(kept),
      reasons: Object.fromEntries(
        ACCEPTED.map(({ reason }) => [reason, means(kept.filter((s) => s.reasons.includes(reason)))]),
      ) as ReferenceSummary['accepted']['reasons'],
      perSlide: kept,
    },
    fontProblems: [...problems].map(([problem, n]) => ({ problem, decks: n })),
    decks,
    clusters: buildFeatureClusters(decks).sort((a, b) => inkLoss(b) - inkLoss(a)),
    counts: {
      scored: slides.length,
      unsampled,
      notAsked,
      failedDecks: errors.length,
      failedDeckSlides: errors.reduce((a, e) => a + e.slideCount, 0),
      excluded,
      masked,
      backdrop,
    },
    errors: errors.map(({ deck, error }) => ({ deck, error })),
  };
}

const inkLoss = (c: FeatureCluster) => c.slideCount * (1 - (c.meanInk ?? 1));

export function referenceReport(
  s: ReferenceSummary,
  results: readonly ReferenceDeckResult[],
  worstCount: number,
): string {
  const out: string[] = [];
  const table = (head: string[], rows: (string | number)[][]) => {
    out.push(`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`);
    for (const r of rows) out.push(`| ${r.join(' | ')} |`);
    out.push('');
  };
  const all = results.flatMap((r) => scoredOf(r).map((o) => ({ deck: r.name, folder: r.folder, ...o })));

  out.push(
    '# ProPresenter 7 reference corpus',
    '',
    `${s.createdAt}, export compatibility ${s.exportCompat ? 'on' : 'off'}`,
    '',
  );
  table(
    ['', 'Mean over slides', 'Mean over decks'],
    [
      ['**Ink score**', pct(s.meanInk), pct(s.deckMeanInk)],
      ['Whole-slide SSIM', pct(s.meanSsim), pct(s.deckMeanSsim)],
      ...(['ssim', 'iou', 'tone', 'box'] as const).map((k) => [
        `Ink: ${k}`,
        pct(mean(all.map((o) => o.score.ink![k]))),
        '',
      ]),
    ],
  );

  const c = s.counts;
  out.push('## Every slide accounted for', '');
  table(
    ['Slides', 'Count', 'Why'],
    [
      ['Scored', c.scored, ''],
      ['Accepted difference', s.accepted.slides, 'scored apart, below'],
      [
        'Excluded: missing-media',
        c.excluded['missing-media']!,
        'missing pictures cover most of the slide in crops and shapes, or name no file',
      ],
      ['Excluded: live-input', c.excluded['live-input']!, 'a camera or another live input fills it'],
      [
        'Excluded: live-text-only',
        c.excluded['live-text-only']!,
        'only a timer or clock, whose value is arbitrary',
      ],
      [
        'Excluded: placeholder-only',
        c.excluded['placeholder-only']!,
        'only the placeholder of a missing picture, on both sides',
      ],
      ['Excluded: blank', c.excluded.blank!, 'reference and candidate are both empty'],
      ['Not sampled', c.unsampled, '`--max-slides`'],
      ['Not asked for', c.notAsked, '`--slides`'],
      ['In decks that failed', c.failedDeckSlides, `${c.failedDecks} deck(s), below`],
      ['**In the selected decks**', s.corpusSlides, ''],
    ],
  );
  out.push('Scored slides with part of them masked in both pictures (a slide may have several reasons):', '');
  table(
    ['Mask', 'Slides', 'What'],
    [
      [
        'missing-media',
        c.masked['missing-media']!,
        'the box of a cropped, turned or small missing picture; the 3 px rim of one that fills the slide',
      ],
      ['live-text', c.masked['live-text']!, 'the box of a timer or clock'],
      ['link-frame', c.masked['link-frame']!, "the export's olive outline of elements with a data link"],
      [
        'effect-hatch',
        c.masked['effect-hatch']!,
        'an element with a background blur, which the export hatches in olive',
      ],
    ],
  );

  const kept = s.accepted;
  out.push(
    '## Accepted differences',
    '',
    `Ordo differs from ProPresenter here on purpose. These ${kept.slides} slides are in none of the other means and lists; the ratchet holds each to its own score.`,
    '',
  );
  table(
    ['Difference', 'Slides', 'Mean ink', 'Mean SSIM', 'What', 'Why'],
    ACCEPTED.map(({ reason, what, why }) => {
      const r = kept.reasons[reason];
      return [
        `\`${reason}\``,
        r.slides,
        ...(r.slides ? [pct(r.meanInk), pct(r.meanSsim)] : ['-', '-']),
        what,
        why,
      ];
    }),
  );
  const byDeck = new Map<string, string[]>();
  for (const o of [...kept.perSlide].sort((a, b) => a.ink - b.ink)) {
    const k = `${cell(o.deck)} | ${o.reasons.join(', ')}`;
    byDeck.set(k, [...(byDeck.get(k) ?? []), `${o.n} (${pct(o.ink)})`]);
  }
  if (byDeck.size)
    table(
      ['Deck', 'Difference', 'Slides, lowest ink first'],
      [...byDeck].map(([k, slides]) => [k, slides.join(', ')]),
    );

  if (s.fontProblems.length) {
    out.push('## Fonts the import got wrong', '');
    for (const p of s.fontProblems) out.push(`- ${p.problem} (${p.decks} deck(s))`);
    out.push('');
  }

  if (s.errors.length) {
    out.push('## Failed decks', '');
    for (const e of s.errors) out.push(`- **${e.deck}**: ${e.error.split('\n')[0]}`);
    out.push('');
  }

  out.push(
    '## Backdrop colour against the JPEG',
    '',
    `${c.backdrop.match} match, ${c.backdrop.mismatch} do not, ${c.backdrop.covered} cannot be checked (nothing of the backdrop shows), ${c.backdrop.seeThrough} see-through on purpose.`,
    '',
  );
  const bad = results.flatMap((r) =>
    r.slides.flatMap((o) =>
      o.status !== 'unsampled' && o.backdrop?.verdict === 'mismatch'
        ? [{ deck: r.name, n: o.n, b: o.backdrop }]
        : [],
    ),
  );
  if (bad.length)
    table(
      ['Deck', 'Slide', 'JPEG', 'ordo', 'Δ'],
      bad.map(({ deck, n, b }) => [cell(deck), n, `${b.ref}`, `${b.cand}`, b.delta]),
    );
  const stray = all.filter((o) => o.strayLink > 0);
  if (stray.length)
    out.push(
      `Olive outline left unmasked (no data link explains it): ${stray.map((o) => `${o.deck} s${o.n} (${o.strayLink} px)`).join(', ')}`,
      '',
    );

  const families = new Map<string, { by: string; decks: number }>();
  for (const r of results)
    for (const [family, by] of r.substituted) {
      const f = families.get(family) ?? { by, decks: 0 };
      f.decks++;
      families.set(family, f);
    }
  if (families.size) {
    out.push('## Fonts drawn with other widths than the reference', '');
    table(
      ['Family', 'Drawn with', 'Decks'],
      [...families].sort((a, b) => b[1].decks - a[1].decks).map(([f, v]) => [cell(f), v.by, v.decks]),
    );
  }

  out.push('## Features by ink lost', '');
  table(
    ['Feature', 'Slides', 'Mean ink', 'Mean SSIM', 'Ink lost (slides)', 'Lowest SSIM'],
    s.clusters.map((k) => [
      `\`${k.feature}\``,
      k.slideCount,
      pct(k.meanInk ?? 0),
      pct(k.meanSsim),
      inkLoss(k).toFixed(1),
      `${cell(k.worstSlide.deck)} s${k.worstSlide.n}`,
    ]),
  );

  const line = (o: (typeof all)[number]) => {
    const i = o.score.ink!;
    return [
      cell(o.deck),
      o.n,
      pct(i.score),
      `${i.ssim.toFixed(2)} / ${i.iou.toFixed(2)} / ${i.tone.toFixed(2)} / ${i.box.toFixed(2)}`,
      i.offset ? i.offset.join(', ') : 'no ink on one side',
      pct(o.score.ssim),
    ];
  };
  out.push(`## Lowest ${worstCount} slides by ink`, '');
  table(
    ['Deck', 'Slide', 'Ink', 'ssim / iou / tone / box', 'Ink box off by (l, t, r, b px)', 'SSIM'],
    [...all]
      .sort((a, b) => a.score.ink!.score - b.score.ink!.score)
      .slice(0, worstCount)
      .map(line),
  );

  out.push('## Decks, lowest ink first', '');
  table(
    ['Deck', 'Scored', 'Accepted', 'Of', 'Ink', 'Lowest ink', 'SSIM', 'Lowest SSIM', 'Folder'],
    results
      .map((r) => ({ r, k: scoredOf(r).map((o) => o.score) }))
      .map(({ r, k }) => ({ r, k, ink: mean(k.map((x) => x.ink!.score)) }))
      .sort((a, b) => Number(!a.k.length) - Number(!b.k.length) || a.ink - b.ink)
      .map(({ r, k, ink }) =>
        k.length
          ? [
              cell(r.name),
              k.length,
              acceptedOf(r).length,
              r.slideCount,
              pct(ink),
              pct(Math.min(...k.map((x) => x.ink!.score))),
              pct(mean(k.map((x) => x.ssim))),
              pct(Math.min(...k.map((x) => x.ssim))),
              cell(r.folder),
            ]
          : [cell(r.name), 0, acceptedOf(r).length, r.slideCount, '-', '-', '-', '-', cell(r.folder)],
      ),
  );
  return out.join('\n');
}
