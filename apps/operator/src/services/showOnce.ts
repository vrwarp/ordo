import { api } from '@ordo/client';
import { DEFAULT_THEME, newId, type PlaylistItem, type Presentation, translationLabel } from '@ordo/domain';
import { measureFor } from '../views/editor/ops/measure.ts';
import { passageSlides, plainPattern, type Verses } from '../views/editor/ops/verses.ts';
import { settings, upsertLocal, useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { controller } from './controller.ts';

/*
 * "Can we sing that other one?", and the verse the speaker did not send (design/42 step 8): found, on the screens at once,
 * and then the service goes on from the slide it was at. It is not in the playlist afterwards.
 */

/** The deck of these verses as slides, not stored yet. Long ones take several. */
export function verseDeck(v: Verses): Presentation {
  const deck: Presentation = {
    id: newId(),
    rev: 1,
    title: '',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: newId(), label: 'Slides', short: 'S', slides: [] }],
    arrangements: [],
    themeId: settings().general.defaultThemeId ?? DEFAULT_THEME.id,
    // Kept for the service it was shown in, and out of the way of the library's own.
    archived: true,
    source: { kind: 'manual' },
  };
  const made = passageSlides(v, plainPattern(deck), measureFor, {
    numbers: v.verses.length > 1,
    now: new Date().toISOString(),
  });
  deck.sections[0]!.slides = made?.slides ?? [];
  return deck;
}

/** "John 3:16 (WEB-P)" */
export const verseTitle = (reference: string, translation: string): string =>
  `${reference} (${translationLabel(translation)})`;

/** Stores `deck`, or answers the one of an earlier time with the same verses. */
export async function storedVerse(deck: Presentation): Promise<string> {
  const words = (p: Presentation) =>
    p.sections
      .flatMap((s) => s.slides)
      .map((s) => s.scripture?.text)
      .join('\n');
  const had = useLibrary
    .getState()
    .data.presentations.find((p) => p.archived && p.title === deck.title && words(p) === words(deck));
  if (had) return had.id;
  const saved = await api<Presentation>('/presentations', { method: 'POST', json: deck });
  upsertLocal('presentations', saved);
  return saved.id;
}

/** On the screens now, over what is there. */
export function showOnce(presentationId: string): void {
  const { state } = useLive.getState();
  if (state.mode !== 'live') return;
  const item: PlaylistItem = { id: newId(), kind: 'presentation', presentationId };
  const after = state.live === undefined ? undefined : state.cues[state.live]?.itemId;
  controller()?.take({ items: [{ item, ...(after ? { after } : {}) }], aside: item.id });
}
