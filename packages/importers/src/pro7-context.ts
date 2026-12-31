import type { MidiCue, Slide } from '@ordo/domain';
import type { FontUsage } from './font-usage.ts';
import type { Pro7Timer } from './pro7-config.ts';
import type { Pro7MusicRef } from './pro7-music.ts';

export type ImportLogLevel = 'info' | 'warn' | 'error';
export type ImportLogEntry = { level: ImportLogLevel; item?: string; message: string };

/** What mapping one ProPresenter document carries along: its log, its media and what to report at the end. */
export interface Ctx {
  item: string;
  log: ImportLogEntry[];
  media: { resolve(paths: string[], log: (m: string) => void, near?: string): string | undefined };
  skipped: Map<string, number>;
  /** Things that were handled approximately (counted, logged once per document). */
  approximated: Map<string, number>;
  fonts: FontUsage;
  /** Ids of the text objects ProPresenter probably cuts at their box (`probablyCut`). */
  cut: Set<string>;
  /** The document says ProPresenter wrote it: a proto3 field left out is then its zero, not unknown. */
  byProPresenter: boolean;
  /**
   * Slides whose cue clears the background layer (a clear action on it or on every layer, or a clear group
   * named for it) without starting new background media: the running background stops there.
   */
  clearsBackground: WeakSet<Slide>;
  /** The macros this document's slides fire. */
  macros: { slideId: string; uuid: string; name: string }[];
  /** The slides of it that send MIDI without a macro. */
  midi: { slideId: string; cues: MidiCue[] }[];
  /** The slides of it that start a timer without a macro. */
  timers: { slideId: string; timer: Pro7Timer }[];
  /** The slides of it that start or stop music. */
  music: { slideId: string; plays?: Pro7MusicRef; clears?: true }[];
  /** 0.16.0 SO-3: keep labels, hot keys and group colours (`Pro7ImportOptions.keep`). */
  keep?: boolean;
}

export function note(ctx: Ctx, level: ImportLogLevel, message: string): void {
  ctx.log.push({ level, item: ctx.item, message });
}

export function skip(ctx: Ctx, what: string): void {
  ctx.skipped.set(what, (ctx.skipped.get(what) ?? 0) + 1);
}

export function approx(ctx: Ctx, what: string): void {
  ctx.approximated.set(what, (ctx.approximated.get(what) ?? 0) + 1);
}
