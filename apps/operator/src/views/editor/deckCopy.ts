import { ApiFailure, api } from '@ordo/client';
import { newId, type Presentation, type Slide, type SlideObject } from '@ordo/domain';
import { accessTo, hasOwners, mayEdit } from '../../lib/access.ts';
import { freeName } from '../../lib/copyName.ts';
import type { LibraryData } from '../../lib/libraryData.ts';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { thisApp } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';
import { dropDraft } from './editorStore.ts';

/** What is made in Booth is Booth's, what is made in Decks is its maker's (design/34 §4.2): the words say which. */
const own = () => thisApp() === 'decks';
/** What a kept draft adds to the name, once: also when it is a second one, with its number. */
const suffix = () => (own() ? ' (my copy)' : ' (copy)');
const copyName = (title: string): string => {
  const plain = title.replace(/ \((my )?copy( \d+)?\)$/, (m, my) => (!!my === own() ? '' : m));
  return `${plain}${suffix()}`;
};

/** `p` as a new deck of whoever makes it (the hub decides whose): in the folder it was in only if they may add to that. */
export function asCopy(
  p: Presentation,
  lib: Pick<LibraryData, 'access' | 'folders'>,
  title = p.title,
): Presentation {
  const { createdAt: _c, updatedAt: _u, folderId, ...rest } = structuredClone(p);
  const stays =
    !hasOwners(lib) ||
    (!!folderId &&
      lib.folders.some((f) => f.id === folderId) &&
      mayEdit(accessTo(lib, 'folders', folderId)) &&
      // A folder in Decks shares what is in it, and a copy is private until its maker shares it.
      !own());
  return { ...rest, id: newId(), rev: 1, archived: false, title, ...(stays && folderId ? { folderId } : {}) };
}

const pagePicture = (mediaId: string): SlideObject => ({
  id: newId(),
  type: 'image',
  mediaId,
  box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
  fit: 'contain',
  opacity: 1,
  radius: 0,
});

/** A name of a file on the hub (a shape's drawing, a slide kept as a file), as decks store it. */
const FILE = /"[0-9a-f]{64}"/;

/**
 * The deck without what this person may not use: pictures, videos and sounds that are not in sight (`has`), and with
 * `files` also what the hub keeps in files of its own beside the deck, which go with it. `left`: how many were taken out.
 */
export function withoutOthers(
  p: Presentation,
  has: (mediaId: string) => boolean,
  files: boolean,
): { p: Presentation; left: number } {
  let left = 0;
  const lost = (id: string | undefined): boolean => {
    if (!id || has(id)) return false;
    left++;
    return true;
  };
  const object = (o: SlideObject): SlideObject[] => {
    if (o.type === 'image') {
      if (lost(o.mediaId)) return [];
      if (o.play && lost(o.play.mediaId)) {
        const { play: _p, ...still } = o;
        return [still];
      }
    }
    if (files && FILE.test(JSON.stringify(o))) {
      left++;
      return [];
    }
    return [o];
  };
  const slide = (s: Slide): Slide => {
    const { backgroundMediaId, audio, imported, pptx, prerender, ...rest } = s;
    const page = imported && lost(imported.imageMediaId);
    const picture = !files && !!pptx?.refMediaId && lost(pptx.refMediaId);
    // Drawn simply from here on: its detail was in a file.
    if (files && prerender?.file) left++;
    const { refMediaId: _r, show: _s, ...bare } = pptx ?? {};
    return {
      ...rest,
      objects: [
        // The picture of an imported page stays, without the file it was made from.
        ...(imported && files && !page ? [pagePicture(imported.imageMediaId)] : []),
        ...s.objects.flatMap(object),
      ],
      ...(backgroundMediaId && !lost(backgroundMediaId) ? { backgroundMediaId } : {}),
      ...(audio && !lost(audio.mediaId) ? { audio } : {}),
      ...(imported && !page && !files ? { imported } : {}),
      ...(pptx && !files ? { pptx: picture ? (bare as Slide['pptx']) : pptx } : {}),
      ...(prerender && !files ? { prerender } : {}),
    };
  };
  const { backgroundMediaId, source, ...rest } = p;
  const next: Presentation = {
    ...rest,
    ...(backgroundMediaId && !lost(backgroundMediaId) ? { backgroundMediaId } : {}),
    ...(source ? { source: files ? { kind: 'manual' } : source } : {}),
    sections: p.sections.map((s) => ({ ...s, slides: s.slides.map(slide) })),
    meta: p.meta.layouts
      ? { ...p.meta, layouts: p.meta.layouts.map((l) => ({ ...l, slide: slide(l.slide) })) }
      : p.meta,
  };
  return { p: left || files ? next : p, left };
}

const inSight = (id: string): boolean => useLibrary.getState().data.media.some((m) => m.id === id);
/** The open draft without what is not this person's to use, to save it where it is. */
export const onlyMine = (p: Presentation) => withoutOthers(p, inSight, false);

const post = (p: Presentation, copyOf?: string) =>
  api<Presentation>(`/presentations${copyOf ? `?copyOf=${encodeURIComponent(copyOf)}` : ''}`, {
    method: 'POST',
    json: p,
  });

/**
 * Save `draft`, a version of a deck this person may not change (any more), as a deck of their own. Its pictures come
 * along while they may be used; those of a deck that was taken away stay with it, and the copy says how many.
 */
export async function saveAsCopy(
  draft: Presentation,
  title = copyName(draft.title),
): Promise<{ saved: Presentation; left: number }> {
  const lib = useLibrary.getState().data;
  const copy = asCopy(draft, lib, freeName(title, lib.presentations));
  const there = lib.presentations.some((p) => p.id === draft.id);
  try {
    return { saved: made(await post(copy, there ? draft.id : undefined)), left: 0 };
  } catch (e) {
    if (!(e instanceof ApiFailure)) throw e;
    const gone = e.status === 404 && there;
    // Pictures, or the files of its heavy slides, that came with a deck this person cannot open now.
    const others = e.code === 'not_yours_to_use' || e.code === 'slide_files_missing';
    if (!gone && !others) throw e;
    const mine = withoutOthers(copy, inSight, true);
    return { saved: made(await post(mine.p)), left: mine.left };
  }
}

function made(saved: Presentation): Presentation {
  upsertLocal('presentations', saved);
  return saved;
}

/** What is told about a draft that was kept as a copy. */
export function keptWords(title: string, left: number): string {
  const head = `Saved as ${own() ? 'your own copy' : 'a copy'}: “${title}”.`;
  if (!left) return head;
  return `${head} ${left === 1 ? '1 image or shape' : `${left} images or shapes`} couldn’t be copied from the original deck.`;
}

/**
 * "Save as your own copy", and Booth's "Make a copy" of a deck that is only looked at: the copy opens. `draft`: it holds
 * changes the deck does not have.
 */
export async function copyAndOpen(p: Presentation, draft: boolean): Promise<boolean> {
  try {
    const { saved, left } = await saveAsCopy(p, draft ? undefined : `${p.title} (copy)`);
    if (draft) dropDraft(p.id);
    if (draft || left) toast(keptWords(saved.title, left), left ? 'warn' : 'ok', left ? 10_000 : 5000);
    navigate({ name: 'edit', id: saved.id });
    return true;
  } catch (e) {
    toast(`Could not make a copy: ${errorText(e)}`, 'error', 10_000);
    return false;
  }
}
