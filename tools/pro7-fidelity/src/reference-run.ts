/** `--reference`: score the reference corpus in parallel, report, and compare with the baseline. */
import { type ChildProcess, fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pro7FidelityArgs, ReferenceArgs } from './args.ts';
import { slideFacts } from './classify.ts';
import { type DiagnosticSlidePacketInput, writeDiagnosticArtifacts } from './diagnostics.ts';
import { readExtraFaces } from './extra-faces.ts';
import { extractDeckSlideSources } from './features.ts';
import { missingEssentials } from './fonts.ts';
import { readPng } from './png.ts';
import {
  deckMatches,
  loadReferenceCorpus,
  type ReferenceDeck,
  readReferencePro,
  SUBSET,
} from './reference.ts';
import {
  baselineOf,
  compareReference,
  decodeBaseline,
  DEFAULT_LIMITS,
  encodeBaseline,
  mergeBaseline,
} from './reference-baseline.ts';
import { loadDeck, type ReferenceDeckOptions, type ReferenceDeckResult } from './reference-deck.ts';
import { referenceReport, scoredOf, summarize } from './reference-report.ts';
import type { WorkerJob, WorkerReply } from './reference-worker.ts';

/** One deck may take this long: the largest (101 slides) takes about one minute on a slow core. */
const DECK_TIMEOUT_MS = 10 * 60_000;

/**
 * ProPresenter's picture for media it cannot find: what it exported for cues that have only a background picture. Two such
 * exports must be the same bytes, or one could be some other picture.
 */
export async function findPlaceholder(decks: readonly ReferenceDeck[]): Promise<string | undefined> {
  const seen = new Map<string, string>();
  for (const deck of decks) {
    const sources = extractDeckSlideSources(await readReferencePro(deck), { exportCompat: true });
    for (const [i, s] of sources.entries()) {
      const base = s.baseSlide as { elements?: unknown[] } | undefined;
      const path = deck.pngPaths[i];
      if (!path || !slideFacts(s).backgroundMedia || base?.elements?.length) continue;
      const hash = createHash('sha256')
        .update(await readFile(path))
        .digest('hex');
      const other = seen.get(hash);
      if (other) return other;
      seen.set(hash, path);
    }
  }
  return undefined;
}

export type DeckFailure = { deck: string; slideCount: number; error: string };

/** Score decks in `jobs` child processes, the longest first. A deck that throws, or takes its process down, is a failure. */
export async function runDecks(
  jobs: readonly WorkerJob[],
  workers: number,
  onDone: (done: number, deck: string, ms: number, error?: string) => void,
): Promise<{ results: ReferenceDeckResult[]; failures: DeckFailure[] }> {
  const queue = [...jobs].sort((a, b) => b.deck.slideCount - a.deck.slideCount);
  const results: ReferenceDeckResult[] = [];
  const failures: DeckFailure[] = [];
  let done = 0;
  const script = fileURLToPath(new URL('./reference-worker.ts', import.meta.url));

  const ask = (child: ChildProcess, job: WorkerJob) =>
    new Promise<WorkerReply & { dead?: boolean }>((res) => {
      const finish = (r: WorkerReply & { dead?: boolean }) => {
        clearTimeout(timer);
        child.off('message', onMessage);
        child.off('exit', onExit);
        res(r);
      };
      const onMessage = (m: unknown) => finish(m as WorkerReply);
      const onExit = (code: number | null, signal: string | null) =>
        finish({ error: `the worker ended (${signal ?? `code ${code}`})`, dead: true });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        finish({ error: `no result after ${DECK_TIMEOUT_MS / 60_000} minutes`, dead: true });
      }, DECK_TIMEOUT_MS);
      child.on('message', onMessage);
      child.on('exit', onExit);
      child.send(job);
    });

  const lane = async () => {
    let child: ChildProcess | undefined;
    for (let job = queue.shift(); job; job = queue.shift()) {
      child ??= fork(script, [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      const t0 = Date.now();
      const reply = await ask(child, job);
      if (reply.dead) child = undefined;
      if ('result' in reply) results.push(reply.result);
      else failures.push({ deck: job.deck.name, slideCount: job.deck.slideCount, error: reply.error });
      onDone(++done, job.deck.name, Date.now() - t0, 'error' in reply ? reply.error : undefined);
    }
    if (child?.connected) {
      const gone = new Promise((r) => child!.once('exit', r));
      child.disconnect();
      await gone;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, queue.length)) }, lane));
  const order = new Map(jobs.map((j, i) => [j.deck.name, i]));
  const byOrder = (a: string, b: string) => order.get(a)! - order.get(b)!;
  results.sort((a, b) => byOrder(a.name, b.name));
  failures.sort((a, b) => byOrder(a.deck, b.deck));
  return { results, failures };
}

/** The decks and slides the arguments ask for; a filter that names nothing throws. */
export function selectDecks(
  corpus: readonly ReferenceDeck[],
  args: Pick<Pro7FidelityArgs, 'decks' | 'slides'> & { subset?: boolean },
): { deck: ReferenceDeck; only?: number[] }[] {
  let decks = [...corpus];
  const subset = new Map(args.subset ? SUBSET.map((s) => [s.deck, [...s.slides]]) : []);
  if (args.subset) {
    const missing = SUBSET.map((s) => s.deck).filter((n) => !corpus.some((d) => d.name === n));
    if (missing.length)
      throw new Error(`the subset names decks the corpus does not have: ${missing.join(', ')}`);
    decks = decks.filter((d) => subset.has(d.name));
  }
  for (const t of [...(args.decks ?? []), ...(args.slides?.keys() ?? [])])
    if (!decks.some((d) => deckMatches(d.name, t))) throw new Error(`no deck's name contains "${t}"`);
  if (args.decks?.size) decks = decks.filter((d) => [...args.decks!].some((t) => deckMatches(d.name, t)));
  if (!args.slides?.size)
    return decks.map((deck) => {
      const only = subset.get(deck.name);
      return only ? { deck, only } : { deck };
    });
  return decks.flatMap((deck) => {
    const only = new Set<number>();
    for (const [t, ns] of args.slides!) if (deckMatches(deck.name, t)) for (const n of ns) only.add(n);
    const kept = [...only].filter((n) => n >= 1 && n <= deck.slideCount).sort((a, b) => a - b);
    return kept.length ? [{ deck, only: kept }] : [];
  });
}

export async function runReference(
  args: Pro7FidelityArgs & { reference: ReferenceArgs },
  resolvePath: (p: string, mustExist?: boolean) => string,
): Promise<number> {
  const t0 = Date.now();
  const ref = args.reference;
  const here = fileURLToPath(new URL('.', import.meta.url));
  const dir = ref.dir ? resolvePath(ref.dir, true) : resolve(here, '../../../reference/propresenter');
  const outDir = resolvePath(args.outDir);
  await mkdir(outDir, { recursive: true });

  // Read the baseline first: a wrong path should not cost a whole run.
  const readBaseline = async (p: string) => {
    const file = resolvePath(p, true);
    if (!existsSync(file))
      throw new Error(`no baseline ${p}; write it with: --reference --out <dir> --write-baseline ${p}`);
    return decodeBaseline(await readFile(file, 'utf8'));
  };
  const baseline = args.baselinePath ? await readBaseline(args.baselinePath) : undefined;
  if (args.ratchet && !baseline) throw new Error('--ratchet needs --baseline <file>');

  const extraFaces = ref.extraFaces ? readExtraFaces(resolvePath(ref.extraFaces, true)) : undefined;

  const missing = missingEssentials();
  if (missing.length)
    throw new Error(
      `fontconfig has no ${missing.join(', ')}: install the fonts of CI's fidelity job (.github/workflows/ci.yml)`,
    );

  const corpus = await loadReferenceCorpus(dir);
  const selected = selectDecks(corpus, { ...args, subset: ref.subset });
  const { maxSlides } = ref;
  const placeholderPath = await findPlaceholder(corpus);
  if (!placeholderPath)
    console.warn('[pro7-fidelity] no placeholder picture found: slides with missing media are excluded');

  const jobs: WorkerJob[] = selected.map(({ deck, only }) => ({
    deck,
    opts: {
      outDir,
      exportCompat: args.exportCompat,
      placeholderPath,
      maxSlides,
      only,
      extraFaces,
    } satisfies ReferenceDeckOptions,
  }));
  const workers = ref.jobs ?? Math.max(1, Math.min(8, availableParallelism() - 1));
  console.log(
    `[pro7-fidelity] ${jobs.length} of ${corpus.length} decks, ${jobs.reduce((a, j) => a + (j.opts.only?.length ?? j.deck.slideCount), 0)} slides${maxSlides ? `, at most ${maxSlides} a deck` : ''}, ${workers} worker(s)`,
  );
  if (extraFaces)
    console.log(
      `[pro7-fidelity] ${extraFaces.length} extra face(s) for ${[...new Set(extraFaces.map((f) => f.family))].join(', ')}: a trial, not what the import draws`,
    );
  const { results, failures } = await runDecks(jobs, workers, (done, deck, ms, error) =>
    console.log(
      `  [${done}/${jobs.length}] ${deck} ${(ms / 1000).toFixed(1)} s${error ? ` FAILED: ${error}` : ''}`,
    ),
  );

  const summary = summarize(results, failures, { exportCompat: args.exportCompat });
  const packets: DiagnosticSlidePacketInput[] = [];
  const worst = results
    .flatMap((r) => scoredOf(r).map((s) => ({ r, score: s.score })))
    .sort((a, b) => a.score.ink!.score - b.score.ink!.score)
    .slice(0, Math.max(0, args.worstCount));
  for (const { r, score } of worst) {
    const deck = selected.find((s) => s.deck.name === r.name)!.deck;
    const loaded = await loadDeck(deck, { exportCompat: args.exportCompat, placeholderPath });
    packets.push({
      deckName: r.name,
      score,
      ref: await readPng(score.refPngPath),
      cand: await readPng(score.ordoPngPath),
      slide: loaded.slides[score.n - 1]!,
      source: loaded.sources[score.n - 1],
    });
  }
  const written = await writeDiagnosticArtifacts({
    outDir,
    summary,
    packets,
    worstCount: args.worstCount,
    report: referenceReport(summary, results, Math.max(args.worstCount, 20)),
  });

  const c = summary.counts;
  const list = (o: Record<string, number>) =>
    Object.entries(o)
      .filter(([, n]) => n)
      .map(([k, n]) => `${k} ${n}`)
      .join(', ') || 'none';
  const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
  console.log(`[pro7-fidelity] Reference corpus, ${((Date.now() - t0) / 1000).toFixed(0)} s:`);
  console.log(
    `  Ink score:         ${pct(summary.meanInk)} over slides, ${pct(summary.deckMeanInk)} over decks`,
  );
  console.log(
    `  Whole-slide SSIM:  ${pct(summary.meanSsim)} over slides, ${pct(summary.deckMeanSsim)} over decks`,
  );
  console.log(
    `  Slides:            ${summary.corpusSlides}: ${c.scored} scored, ${summary.accepted.slides} with an accepted difference, ${c.unsampled} not sampled, ${c.notAsked} not asked for, ${c.failedDeckSlides} in failed decks`,
  );
  const apart = summary.accepted;
  if (apart.slides)
    console.log(
      `  Accepted:          ${list(Object.fromEntries(Object.entries(apart.reasons).map(([k, r]) => [k, r.slides])))}; ink ${pct(apart.meanInk)}, SSIM ${pct(apart.meanSsim)}`,
    );
  console.log(`  Excluded:          ${list(c.excluded)}`);
  console.log(`  Masked in part:    ${list(c.masked)}`);
  console.log(`  Backdrop vs JPEG:  ${list(c.backdrop)}`);
  console.log(`  Report:  ${written.reportPath}`);
  console.log(`  Summary: ${written.summaryPath}`);
  for (const p of summary.fontProblems)
    console.warn(`[pro7-fidelity] font ${p.problem} (${p.decks} deck(s))`);
  for (const f of failures) console.error(`[pro7-fidelity] FAILED "${f.deck}": ${f.error}`);

  const run = baselineOf(results);
  // The run's own scores as a baseline, beside the report: CI uploads it, so a baseline can be adopted from there.
  await writeFile(join(outDir, 'baseline.json'), encodeBaseline(run), 'utf8');
  if (args.writeBaselinePath) {
    if (failures.length) throw new Error('not writing a baseline: decks failed');
    const file = resolvePath(args.writeBaselinePath);
    const partial = selected.length < corpus.length || maxSlides !== undefined || !!args.slides?.size;
    const merged =
      partial && existsSync(file) ? mergeBaseline(decodeBaseline(await readFile(file, 'utf8')), run) : run;
    await writeFile(file, encodeBaseline(merged), 'utf8');
    console.log(`  Wrote baseline: ${file}${partial ? ' (only what this run scored; the rest kept)' : ''}`);
  }

  let code = failures.length ? 1 : 0;
  if (baseline) {
    const expected = new Set(selected.map((s) => s.deck.name));
    const everything = !ref.subset && !args.decks?.size && !args.slides?.size;
    if (everything) for (const name of baseline.keys()) expected.add(name);
    const cmp = compareReference(results, baseline, [...expected], {
      ...DEFAULT_LIMITS,
      ...(ref.maxSlideDrop !== undefined ? { maxSlideDrop: ref.maxSlideDrop } : {}),
      ...(ref.maxDeckDrop !== undefined ? { maxDeckDrop: ref.maxDeckDrop } : {}),
      ...(ref.maxSlideInkDrop !== undefined ? { maxSlideInkDrop: ref.maxSlideInkDrop } : {}),
      ...(ref.maxDeckInkDrop !== undefined ? { maxDeckInkDrop: ref.maxDeckInkDrop } : {}),
      requireGain: args.requireGain,
    });
    const lines = [
      `Compared ${cmp.compared} slides: ink ${pct(cmp.ink.before)} -> ${pct(cmp.ink.after)}, SSIM ${pct(cmp.ssim.before)} -> ${pct(cmp.ssim.after)}`,
      ...(cmp.accepted.compared
        ? [
            `Accepted differences, ${cmp.accepted.compared} slides: ink ${pct(cmp.accepted.ink.before)} -> ${pct(cmp.accepted.ink.after)}, SSIM ${pct(cmp.accepted.ssim.before)} -> ${pct(cmp.accepted.ssim.after)}`,
          ]
        : []),
      ...cmp.notes.map((n) => `note: ${n}`),
      ...cmp.failures.map((f) => `FAIL: ${f}`),
      `Ratchet status: ${cmp.passed ? 'PASSED' : 'FAILED'}`,
    ];
    console.log('\n[pro7-fidelity] Baseline comparison:');
    for (const l of lines) console.log(`  ${l}`);
    await writeFile(join(outDir, 'ratchet.txt'), `${lines.join('\n')}\n`, 'utf8');
    if (args.ratchet && !cmp.passed) {
      console.error('[pro7-fidelity] RATCHET FAILED');
      code = 1;
    }
  }
  return code;
}
