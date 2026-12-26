/**
 * The faces of the stage page's `document.fonts` (design/25): added as the link worker sends them, each known by the
 * payload's `id` (its file and family). Only a font match is ever taken out again
 * (`dropFonts`): the document finds a face by its family's name, so a match left there would go on drawing.
 */
import { sizeAdjust } from '@ordo/renderer/text/metricFamilies.ts';
import type { FontPayload } from './protocol.ts';

export type HostFontDeps = {
  set: { add(f: FontFace): unknown; delete(f: FontFace): unknown };
  face(family: string, data: ArrayBuffer, descriptors: FontFaceDescriptors): FontFace;
  ack(id: string, ok: boolean, error?: string): void;
  /** The faces changed: what is fitted to its box is measured again. */
  changed(): void;
};

export class HostFonts {
  private readonly loaded = new Map<string, FontFace>();
  /** Faces sent and not dropped since: one dropped while it loads is never added. */
  private readonly wanted = new Set<string>();
  /** Fonts that failed since the last report. */
  private errors: string[] = [];
  private readonly deps: HostFontDeps;

  constructor(deps: HostFontDeps) {
    this.deps = deps;
  }

  ids(): string[] {
    return [...this.loaded.keys()];
  }

  takeErrors(): string[] {
    return this.errors.splice(0);
  }

  async add(f: FontPayload): Promise<void> {
    const id = f.id ?? f.hash;
    this.wanted.add(id);
    if (this.loaded.has(id)) {
      this.deps.ack(id, true);
      return;
    }
    try {
      const face = this.deps.face(f.family, f.data, {
        weight: String(f.weight),
        style: f.style,
        ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
        ...sizeAdjust(f.scale),
      });
      await face.load();
      if (!this.wanted.has(id)) return;
      if (!this.loaded.has(id)) {
        this.deps.set.add(face);
        this.loaded.set(id, face);
      }
      this.deps.ack(id, true);
      this.deps.changed();
    } catch (e) {
      const error = `font ${f.family}: ${(e as Error).message}`;
      this.errors.push(error);
      this.deps.ack(id, false, error);
    }
  }

  drop(ids: readonly string[]): void {
    let changed = false;
    for (const id of ids) {
      this.wanted.delete(id);
      const face = this.loaded.get(id);
      if (!face) continue;
      this.deps.set.delete(face);
      this.loaded.delete(id);
      changed = true;
    }
    if (changed) this.deps.changed();
  }
}
