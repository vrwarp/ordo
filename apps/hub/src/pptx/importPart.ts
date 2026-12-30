/**
 * Which slides of the deck one run imports (0.16.0 HD-4, `splitPart.ts`): every slide, those a rebuild asks for, or one
 * part of a deck over 2,000 slides, whose other parts the first run queues.
 */
import type { SlideRef } from '@ordo/pptx-scene';
import { MAX_SLIDES, splitParts } from '@ordo/pptx-scene/deck.ts';
import { PPTX_SPLIT_ON } from '@ordo/pptx-scene/version.ts';
import type { ImportRun } from './importRun.ts';
import { planPart, scanWindow } from './splitPart.ts';

export class ImportPart {
  private readonly run: ImportRun;
  /** HD-4 (W7): the first import of a split deck: how many slides the deck lists and every part's title. */
  split: { listed: number; titles: string[] } | undefined;
  /** HD-4 (review live-2): a rebuild of a stored presentation (`buildOnly`), never a first import of a split deck. */
  rebuild = false;

  constructor(run: ImportRun) {
    this.run = run;
  }

  /**
   * 0.16.0 HD-4 (`PPTX_SPLIT_ON`): a deck listing more than 2,000 slides imports as parts of 2,000 (`splitParts`):
   * this job imports its part (the first when the payload names none, which then queues the others, once), titled
   * "Title (part k of n)". A rebuild of a stored part (`buildOnly`: Re-import, Reset slide, the HD-5 finish job)
   * takes the part its stored slides came from and queues and renames nothing (`planPart`, review live-2). The wanted
   * set is the part's window, within what `only` asked. Off, or a deck of 2,000 or fewer: `only`'s answer unchanged.
   */
  want(listed: readonly SlideRef[], want: ReadonlySet<number> | undefined): ReadonlySet<number> | undefined {
    if (!PPTX_SPLIT_ON || listed.length <= MAX_SLIDES) return want;
    const pl = this.run.ctx.payload;
    const given = pl.part ?? this.run.done.part;
    const plan = planPart(listed.length, this.run.title, given, this.storedIndexes());
    const part = plan.part;
    if (!given && !this.rebuild) {
      for (const p of plan.queue)
        this.run.deps.jobs.enqueue(
          'pptx-native',
          { hash: pl.hash, name: pl.name, ...(pl.options ? { options: pl.options } : {}), part: p },
          'light',
        );
      this.run.done.part = part;
      this.run.save();
      this.split = {
        listed: listed.length,
        titles: splitParts(listed.length, this.run.title).map((x) => x.title),
      };
      this.run.log.add('info', `${listed.length} slides: imported as ${plan.queue.length + 1} presentations`);
    }
    this.run.title = plan.title;
    const out = new Set<number>();
    for (const r of listed)
      if (r.index >= part.from && r.index < part.to && (!want || want.has(r.index))) out.add(r.index);
    return out;
  }

  /** HD-4: a rebuild's stored slides' deck indexes (`planPart`, `scanWindow`); undefined for a first import. */
  private storedIndexes(): { indexes: number[] } | undefined {
    if (!this.rebuild) return undefined;
    const stored = this.run.done.presentationId
      ? this.run.deps.lib.presentations.get(this.run.done.presentationId)
      : undefined;
    const indexes: number[] = [];
    if (stored)
      for (const sec of stored.sections)
        for (const sl of sec.slides) if (typeof sl.pptx?.index === 'number') indexes.push(sl.pptx.index);
    return { indexes };
  }

  /**
   * HD-4: the window the scan reads (`SceneTaskInput.scanWindow`), known before the deck is listed: the pool task uses it
   * only for a deck over 2,000 slides. Off: none (0.15.0's call).
   */
  window(): { from: number; to: number } | undefined {
    if (!PPTX_SPLIT_ON) return undefined;
    return scanWindow(this.run.ctx.payload.part ?? this.run.done.part, this.run.title, this.storedIndexes());
  }
}
