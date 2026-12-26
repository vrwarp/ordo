import type { Font, Playlist, Presentation, Slide } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { useFontGeneration } from '../services/fonts.ts';
import { useLibrary } from '../state/library.ts';
import { currentLayout } from './layout.ts';

/*
 * The readiness strip's check for text that the slide's edge cuts (`textRunsOffSlide`, views/editor/textFit.ts). It
 * lays out every slide of the playlist, so it runs after the page is drawn, a few ms at a time, and loads the text
 * engine only then.
 */

/** A slide to look at: `number` counts through its deck, as the editor's list does. */
export type SlideAt = { deck: string; title: string; number: number; slide: Slide };

/** The slides `playlist` shows, each once. */
export function slidesToCheck(
  playlist: Playlist,
  presentations: readonly Presentation[],
  fonts: readonly Pick<Font, 'scope'>[],
): SlideAt[] {
  const decks = new Map(presentations.map((p) => [p.id, p]));
  // The fonts a deck brought along are on this page only while it is edited: without them its lines are not known.
  const ownFonts = new Set(fonts.map((f) => f.scope));
  const out = new Map<string, SlideAt>();
  for (const it of playlist.items) {
    if (it.kind !== 'presentation' || it.skipped) continue;
    const p = decks.get(it.presentationId);
    if (!p || ownFonts.has(p.id)) continue;
    const left = new Set(it.hiddenSlides);
    p.sections
      .flatMap((s) => s.slides)
      .forEach((slide, i) => {
        if (!slide.hidden && !left.has(slide.id))
          out.set(`${p.id} ${slide.id}`, { deck: p.id, title: p.title, number: i + 1, slide });
      });
  }
  return [...out.values()];
}

/** "Text runs off the slide: Splendor (slides 2, 3); Welcome (slide 1)", a few at most. */
export function cutOffNote(found: readonly SlideAt[]): string | undefined {
  if (!found.length) return undefined;
  const decks = new Map<string, { title: string; numbers: number[] }>();
  for (const f of found) {
    const d = decks.get(f.deck) ?? { title: f.title, numbers: [] };
    d.numbers.push(f.number);
    decks.set(f.deck, d);
  }
  const some = (all: readonly (string | number)[], sep: string) =>
    all.slice(0, 3).join(sep) + (all.length > 3 ? ` and ${all.length - 3} more` : '');
  const named = [...decks.values()].map(
    (d) => `${d.title} (slide${d.numbers.length === 1 ? '' : 's'} ${some(d.numbers, ', ')})`,
  );
  return `Text runs off the slide: ${some(named, '; ')}`;
}

/** Ms of layout before the page gets a turn. */
const SLICE_MS = 6;

/** The note for `playlist`, once its slides are laid out; none on a phone, whose page has no fonts to measure with. */
export function useCutOffNote(
  playlist: Playlist,
  presentations: readonly Presentation[],
): string | undefined {
  const fonts = useLibrary((s) => s.data.fonts);
  const generation = useFontGeneration();
  const [note, setNote] = useState<string>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: again when a font has loaded
  useEffect(() => {
    if (currentLayout() !== 'regular') {
      setNote(undefined);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const run = async () => {
      const { slideTextRunsOff } = await import('../views/editor/textFit.ts');
      if (stopped) return;
      const slides = slidesToCheck(playlist, presentations, fonts);
      const found: SlideAt[] = [];
      let i = 0;
      const step = () => {
        const until = performance.now() + SLICE_MS;
        while (i < slides.length && performance.now() < until) {
          const s = slides[i++]!;
          if (slideTextRunsOff(s.slide.objects)) found.push(s);
        }
        if (i < slides.length) timer = setTimeout(step, 0);
        else setNote(cutOffNote(found));
      };
      step();
    };
    // Not for each step of a drag or each font of many.
    timer = setTimeout(() => void run().catch(() => undefined), 300);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [playlist, presentations, fonts, generation]);
  return note;
}
