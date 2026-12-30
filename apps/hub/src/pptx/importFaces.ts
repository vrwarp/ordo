/**
 * The deck's embedded faces in one import (B3, `embeddedFonts.ts`): decoded before the slides are parsed, so they are
 * measured with; written at once by a first import, or staged for the caller of a build that saves nothing.
 */
import type { Font } from '@ordo/domain';
import { embeddedFaceKey } from '@ordo/importers/fonts/keys.ts';
import { type StagedFaces, stageEmbeddedFonts } from './embeddedFonts.ts';
import type { ImportRun } from './importRun.ts';

export class ImportFaces {
  private readonly run: ImportRun;
  /** B3 embedded fonts: this deck's decoded faces (`Font.scope` = the presentation), measured with first. */
  scoped: Font[] = [];
  /**
   * B3 deepen: a build that saves nothing itself (`buildOnly`: a re-import, Reset slide, Make shapes editable) keeps
   * its decoded faces staged here; its caller commits them with its save or discards them. Undefined: written at once.
   */
  staged: StagedFaces | undefined;
  stageFaces = false;

  constructor(run: ImportRun) {
    this.run = run;
  }

  /** ORDO_EMBEDDED_FONTS (B3): this import decodes and uses the deck's embedded faces. */
  get on(): boolean {
    return this.run.deps.cfg.embeddedFonts?.on === true;
  }

  /** The deck's embedded faces for this presentation (`embeddedFonts.ts`); a failure never fails the import. */
  async read(deck: string, scratch: string): Promise<void> {
    const t0 = performance.now();
    const staged = await stageEmbeddedFonts({
      deck,
      scratch,
      presentationId: this.run.done.presentationId!,
      lib: this.run.deps.lib,
      store: this.run.deps.store,
      pool: this.run.pool,
      signal: this.run.ctx.signal,
      locked: (id) => this.run.deps.locked(id),
      log: (level, line) => {
        this.run.ctx.log(level === 'warn' ? `[warn] ${line}` : line);
        if (level === 'warn' || /face\(s\) used/.test(line)) this.run.log.add(level, line);
      },
    });
    // The first import writes its faces now (a failed run drops them with its presentation); a build that saves
    // nothing itself leaves them staged for its caller.
    let faces = staged.faces;
    if (this.stageFaces) this.staged = staged;
    else faces = await staged.commit();
    try {
      this.run.checkCancelled();
    } catch (e) {
      await staged.discard();
      throw e;
    }
    if (faces.length) this.run.ctx.log(`embedded fonts read in ${Math.round(performance.now() - t0)} ms`);
    this.scoped = faces;
  }

  /**
   * C4: the keys (`embeddedFaceKey`) of the embedded faces an import measures with, or undefined when one has no
   * `embed` (not written by the embedded-font import): the scene is then refused as before.
   */
  keys(): string[] | undefined {
    const out: string[] = [];
    for (const f of this.scoped) {
      if (!f.embed) return undefined;
      out.push(
        embeddedFaceKey({
          family: f.family,
          weight: f.weight,
          style: f.style,
          hash: f.file.hash,
          fsType: f.embed.fsType,
          subset: f.embed.subset,
        }),
      );
    }
    return out.sort();
  }
}
