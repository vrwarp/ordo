import { api } from '@ordo/client';
import {
  type Arrangement,
  firstText,
  newId,
  type PlaylistItem,
  type Presentation,
  type Slide,
} from '@ordo/domain';
import { promptDialog } from '../../components/Confirm.tsx';
import type { ContextMenuEntry } from '../../components/ContextMenu.tsx';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import type { Route } from '../../lib/route.ts';
import { navigate } from '../../useRoute.ts';

/*
 * What a playlist item and its slides can do, the same on Live and on Playlists (views/live/SlideGrid.tsx,
 * views/live/PlaylistPane.tsx, PlaylistEditor.tsx). Skipping is for one service: it is kept on the playlist item.
 */

export function withSkipped(it: PlaylistItem, skipped: boolean): PlaylistItem {
  // A heading in the plan is never played, so there is nothing to skip.
  if (it.kind === 'header') return it;
  const { skipped: _s, ...rest } = it;
  return skipped ? { ...rest, skipped: true } : rest;
}

/** The item with its own order of sections; null goes back to the song's arrangement. */
export function withSections(it: PlaylistItem, sections: string[] | null): PlaylistItem {
  if (it.kind !== 'presentation') return it;
  const { sections: _s, ...rest } = it;
  return sections ? { ...rest, sections } : rest;
}

/** The item with one of the song's arrangements, in place of any order of its own. */
export function withArrangement(it: PlaylistItem, arrangementId: string | undefined): PlaylistItem {
  if (it.kind !== 'presentation') return it;
  const { sections: _s, arrangementId: _a, ...rest } = it;
  return arrangementId ? { ...rest, arrangementId } : rest;
}

/** The slides skipped once `slideId` is skipped, or no longer. */
export function toggledSlide(it: PlaylistItem, slideId: string): string[] {
  const cur = (it.kind === 'presentation' && it.hiddenSlides) || [];
  return cur.includes(slideId) ? cur.filter((id) => id !== slideId) : [...cur, slideId];
}

export function withSkippedSlides(it: PlaylistItem, slideIds: string[]): PlaylistItem {
  if (it.kind !== 'presentation') return it;
  const { hiddenSlides: _h, ...rest } = it;
  return slideIds.length ? { ...rest, hiddenSlides: slideIds } : rest;
}

/** Save an arrangement, new or changed, on its song. */
export async function saveArrangement(presentationId: string, a: Arrangement): Promise<boolean> {
  const p = useLibrary.getState().data.presentations.find((x) => x.id === presentationId);
  if (!p) return false;
  const known = p.arrangements.some((x) => x.id === a.id);
  const arrangements = known ? p.arrangements.map((x) => (x.id === a.id ? a : x)) : [...p.arrangements, a];
  try {
    const saved = await api<Presentation>(`/presentations/${p.id}`, {
      method: 'PUT',
      json: { ...p, arrangements },
    });
    upsertLocal('presentations', saved);
    return true;
  } catch (e) {
    toast(`Could not save the arrangement: ${errorText(e)}`, 'error');
    return false;
  }
}

/**
 * Save an item's own order on the song as an arrangement every playlist can use, under a name asked for; `saved`
 * gets the item's change (it uses the new arrangement).
 */
export async function saveOrderToSong(
  p: Presentation,
  sectionIds: string[],
  saved: (fn: (it: PlaylistItem) => PlaylistItem) => void,
): Promise<void> {
  const name = await promptDialog({
    title: `Save this order to “${p.title}”`,
    label: 'Name of the arrangement',
    initial: 'New arrangement',
    ok: 'Save',
  });
  if (!name) return;
  const a: Arrangement = { id: newId(), name, sectionIds };
  if (!(await saveArrangement(p.id, a))) return;
  saved((it) => withArrangement(it, a.id));
  toast(`Saved “${name}” to “${p.title}”.`);
}

/** Whether this service skips the slide; one the presentation itself hides is not skipped but hidden. */
export function skippedHere(it: PlaylistItem, slide: Slide | undefined): boolean {
  return it.kind === 'presentation' && !!slide && !slide.hidden && !!it.hiddenSlides?.includes(slide.id);
}

/**
 * A slide's menu. `now` holds what can be done with it in the service that is live, before the lines both pages
 * have. A slide the presentation itself hides has no Skip: it is skipped anyway, and "Don't skip" would not show it.
 */
export function slideMenu(o: {
  item: PlaylistItem;
  slide: Slide | undefined;
  presentation: Presentation | undefined;
  now?: ContextMenuEntry[];
  /** The service that is live uses it: the editor only shows it. */
  locked: boolean;
  /** The page the editor's Back returns to. */
  from: Route;
  /** Absent where the playlist cannot be changed. */
  onSkipSlides?: (slideIds: string[]) => void;
  /** Why skipping has to wait. */
  skipWaits?: string;
}): ContextMenuEntry[] {
  const { item, slide, presentation, onSkipSlides, skipWaits } = o;
  const skipped = skippedHere(item, slide);
  const text = slide ? firstText(slide).trim() : '';
  const groups: ContextMenuEntry[][] = [
    o.now ?? [],
    slide && !slide.hidden && item.kind === 'presentation' && onSkipSlides
      ? [
          {
            label: `${skipped ? 'Don’t skip slide' : 'Skip slide'}${skipWaits ? ` (${skipWaits})` : ''}`,
            disabled: !!skipWaits,
            onSelect: () => onSkipSlides(toggledSlide(item, slide.id)),
          },
        ]
      : [],
    text ? [{ label: 'Copy slide text', onSelect: () => void navigator.clipboard?.writeText?.(text) }] : [],
    presentation
      ? [
          {
            label: o.locked ? 'View presentation…' : 'Edit presentation…',
            onSelect: () => navigate({ name: 'edit', id: presentation.id, from: o.from }),
          },
        ]
      : [],
  ];
  return groups
    .filter((g) => g.length > 0)
    .flatMap((g, i) => (i > 0 ? [{ kind: 'separator' as const }, ...g] : g));
}
