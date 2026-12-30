/**
 * The pictures of one import (step 4, `pictures.ts`): every deck picture the kept slides and layouts use, prepared to
 * its display need and stored once, the baked ones among them (M6, `bakes.ts`: recoloured pictures and tiled fills), whose
 * keys in the drafts' part maps are kept here.
 */
import type { Slide } from '@ordo/domain';
import { type Draft, usedPlaceholders } from '@ordo/importers/pptx-core.ts';
import type { PictureHeader } from '@ordo/pptx-scene';
import type { PictureBake } from '@ordo/pptx-scene/bake.ts';
import { errorMessage } from '../errors.ts';
import { baseName } from '../media/service.ts';
import { type BakeItem, bakeMapKey, storeBakes } from './bakes.ts';
import type { ImportFiles } from './importFiles.ts';
import type { ImportRasters } from './importRasters.ts';
import { Cancelled, type ImportRun } from './importRun.ts';
import { displayNeeds, type PictureBudget, type PictureItem, storePictures } from './pictures.ts';
import { RASTER_KEY_PREFIX } from './rasterStore.ts';
import { logSafe } from './report.ts';

/** How often the picture resume pairs are written while pictures are stored. */
const SAVE_EVERY_MS = 1_000;
/** A picture's display need when it cannot be measured: the widest output (design/27 §4). */
const DEFAULT_NEED_PX = 3_840;
/** A part's own name, without its folders. */
const partName = (part: string) => part.slice(part.lastIndexOf('/') + 1);

export class ImportPictures {
  private readonly run: ImportRun;
  private readonly files: ImportFiles;
  private readonly rasters: ImportRasters;
  /** Baked pictures by their key in the drafts' part maps (M6, `bakes.ts`): source part and recipe. */
  private readonly bakes = new Map<string, { part: string; bake: PictureBake }>();

  constructor(run: ImportRun, files: ImportFiles, rasters: ImportRasters) {
    this.run = run;
    this.files = files;
    this.rasters = rasters;
  }

  /** The key a bake stands under in the part maps (`bakes.ts`), recorded with its part and recipe. */
  bakeKeyOf(part: string, bake: PictureBake): string {
    const key = bakeMapKey(part, bake);
    this.bakes.set(key, { part, bake });
    return key;
  }

  /**
   * Step 4: every picture the kept slides use, prepared to its display need and stored once (`storePictures`,
   * item C: deduplicated through the media hash index, one decode budget per import, resume pairs in
   * `done.media`); part → media id. Those only the layouts show come after them, from what is left of the budget.
   */
  async store(
    drafts: Draft[],
    spilled: Map<string, string>,
    sizes: Map<string, PictureHeader>,
  ): Promise<Map<string, string>> {
    const byBatch = new Map<Map<string, string>, Slide[]>();
    for (const d of drafts) {
      const list = byBatch.get(d.media) ?? [];
      list.push(d.slide);
      byBatch.set(d.media, list);
    }
    const stored = await this.picturesOf(byBatch, spilled, sizes);
    const laid = this.run.core.layouts;
    if (!laid?.layouts.length) return stored;
    // One that a slide shows too is used as it was prepared for the slide.
    const more = new Map(
      [...laid.media].filter(
        ([, part]) => !stored.has(part) && spilled.has(this.bakes.get(part)?.part ?? part),
      ),
    );
    if (!more.size) return stored;
    const extra = await this.picturesOf(
      new Map([[more, laid.layouts.map((l) => l.slide)]]),
      spilled,
      sizes,
      true,
    );
    return new Map([...extra, ...stored]);
  }

  /** `quiet`: a layout without one of its pictures is no news of the import. */
  private async picturesOf(
    byBatch: ReadonlyMap<Map<string, string>, Slide[]>,
    spilled: Map<string, string>,
    sizes: Map<string, PictureHeader>,
    quiet = false,
  ): Promise<Map<string, string>> {
    const say = (msg: string, warn: boolean) => {
      if (quiet) this.run.ctx.log(`a layout's image: ${logSafe(msg, 400)}`);
      else if (warn) this.run.warn('picture', msg);
      else this.run.log.add('info', msg);
    };
    // The display need of each part: its widest use, over every batch (placeholders are per batch).
    const needs = new Map<string, number>();
    // A recoloured picture's need is measured with its source's size; a tile fills its box.
    const sizeOf = (key: string) => {
      const b = this.bakes.get(key);
      return b ? (b.bake.tile ? undefined : sizes.get(b.part)) : sizes.get(key);
    };
    for (const [media, slides] of byBatch) {
      if (!media.size) continue;
      const used = usedPlaceholders(slides);
      // A picture of shapes is not a deck part (its key is a recipe's hash, `rasterStore.ts`): it has no source file to measure.
      const list = [...media]
        .filter(([id, part]) => used.has(id) && !part.startsWith(RASTER_KEY_PREFIX))
        .map(([id, part]) => ({ id, part }));
      if (!list.length) continue;
      let got: Map<string, number>;
      try {
        got = displayNeeds(slides, list, sizeOf);
      } catch (e) {
        // Without a measured need every picture is prepared for the widest output.
        say(`image sizes could not be measured (${logSafe(errorMessage(e))})`, true);
        got = new Map(list.map((m) => [m.part, DEFAULT_NEED_PX]));
      }
      for (const m of list) if (!got.has(m.part)) got.set(m.part, DEFAULT_NEED_PX);
      for (const [part, px] of got) needs.set(part, Math.max(px, needs.get(part) ?? 0));
    }
    const items: PictureItem[] = [];
    const bakeItems: BakeItem[] = [];
    for (const [part, need] of needs) {
      const b = this.bakes.get(part);
      const file = spilled.get(b ? b.part : part);
      const kind = this.files.drawnMetafiles.get(b ? b.part : part);
      if (file && kind && kind !== 'raster') {
        // A metafile's shapes take a blip's colours themselves: nothing is decoded.
        const size = sizes.get(b ? b.part : part);
        items.push({ part, file: await this.files.metafileFor(file, need, size, b?.bake.recolor), need });
      } else if (b && file) bakeItems.push({ key: part, part: b.part, file, bake: b.bake, need });
      else if (file) items.push({ part, file, need });
      else if (!this.run.done.media.some(([p]) => p === part))
        say(`an image is missing from the deck (${logSafe(b ? b.part : part)})`, true);
    }
    // M6: recoloured pictures and tiled fills, baked; one that cannot be shows its source picture as it is.
    const budget = this.run.pictureBudget;
    const baked = await this.storeBakes(bakeItems, budget, say);
    for (const [key] of baked.failed) {
      const b = bakeItems.find((i) => i.key === key)!;
      const plain = items.find((i) => i.part === b.part);
      if (plain) plain.need = Math.max(plain.need, b.need);
      else items.push({ part: b.part, file: b.file, need: b.need });
    }
    // Q53: the pictures of many-point shapes were drawn and stored before (`rasterStep`): their keys stand in the part maps.
    const withBakes = (m: Map<string, string>) => {
      for (const [key, id] of this.rasters.kept) m.set(key, id);
      for (const [key, id] of baked.media) m.set(key, id);
      for (const [key] of baked.failed) {
        const id = m.get(bakeItems.find((i) => i.key === key)!.part);
        if (id) m.set(key, id);
      }
      return m;
    };
    if (!items.length)
      return withBakes(new Map(this.run.done.media.filter(([, id]) => this.run.deps.lib.media.get(id))));
    const res = await storePictures(this.run.deps, items, {
      dir: this.run.scratch,
      timeoutMs: this.run.deps.cfg.timeouts.light,
      signal: this.run.ctx.signal,
      budget,
      done: this.run.done.media,
      save: this.run.save,
      saveEveryMs: SAVE_EVERY_MS,
      name: (part) =>
        `${this.run.title} – ${baseName(logSafe(partName(this.bakes.get(part)?.part ?? part), 100))}`.slice(
          0,
          200,
        ),
      tags: ['pptx'],
      log: (msg) => {
        if (msg.startsWith('[warn] ')) say(`an image could not be imported: ${msg.slice(7)}`, true);
        else say(msg, false);
      },
      progress: (n, of) => this.run.ctx.progress(0.6 + (0.35 * n) / Math.max(1, of)),
    });
    if (this.run.ctx.signal.aborted) throw new Cancelled();
    for (const part of res.metafiles)
      say(`${logSafe(part)} is a metafile under another name: not imported`, true);
    this.run.save();
    this.run.ctx.log(
      `${res.media.size} of ${items.length} image(s) stored (${res.prepared} prepared, ${res.reused} already found, ${res.resumed} resumed)`,
    );
    return withBakes(res.media);
  }

  /** Step 4, baked pictures (M6, `bakes.ts`): each stored once, with resume pairs in `done.media`. */
  private async storeBakes(
    items: BakeItem[],
    budget: PictureBudget,
    say: (msg: string, warn: boolean) => void,
  ) {
    if (!items.length) return { media: new Map<string, string>(), failed: [] as [string, string][] };
    const res = await storeBakes(this.run.deps, this.run.pool, items, {
      dir: this.run.scratch,
      timeoutMs: this.run.deps.cfg.timeouts.light,
      signal: this.run.ctx.signal,
      budget,
      done: this.run.done.media,
      save: this.run.save,
      name: (part) =>
        `${this.run.title} – ${baseName(logSafe(part.slice(part.lastIndexOf('/') + 1), 100))}`.slice(0, 200),
      tags: ['pptx'],
      log: (msg) => {
        if (msg.startsWith('[warn] ')) say(logSafe(msg.slice(7), 400), true);
        else say(msg, false);
      },
      // Bakes run on the pool too: their time counts against the import's (§12: 15 minutes).
      poolTime: {
        add: (ms) => {
          this.run.poolMs += ms;
        },
        spent: () => this.run.poolMs > this.run.limits.importPoolMs,
      },
    });
    if (this.run.ctx.signal.aborted) throw new Cancelled();
    this.run.ctx.log(
      `${res.media.size} of ${items.length} baked image(s) stored (${res.baked} baked, ${res.reused} already found)`,
    );
    return res;
  }
}
