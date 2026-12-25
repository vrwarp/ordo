import { api } from '@ordo/client';
import { DEFAULT_THEME, newId, type Presentation } from '@ordo/domain';
import { removeLocal, upsertLocal, useLibrary } from '../state/library.ts';
import { errorText, toast } from '../state/toasts.ts';
import { choiceDialog } from '../components/Confirm.tsx';
import { useUnsaved } from '../state/unsaved.ts';
import { savedDeck } from './download.ts';
import { savePresentation } from '../views/library/PresentationsTab.tsx';
import { nameForNextUse } from './deckList.ts';
import { editHash } from './route.ts';
import { starterDeck, type StarterId } from './starters.ts';

export async function newDeck(starter: StarterId, folderId?: string): Promise<void> {
  const s = starterDeck(starter);
  const p: Presentation = {
    id: newId(),
    rev: 1,
    title: s.title,
    kind: 'slides',
    meta: { tags: [] },
    ...(folderId ? { folderId } : {}),
    sections: [{ id: newId(), label: 'Slides', short: 'S', slides: s.slides }],
    arrangements: [],
    themeId: DEFAULT_THEME.id,
    archived: false,
    source: { kind: 'manual' },
  };
  try {
    const saved = await api<Presentation>('/presentations', { method: 'POST', json: p });
    upsertLocal('presentations', saved);
    location.hash = editHash(saved.id);
  } catch (e) {
    toast(`Could not make a deck: ${errorText(e)}`, 'error');
  }
}

/**
 * "Make a copy": named for the coming Sunday (J14), and opened. Second versions a lost slide lock left hidden
 * (design/31 W4) stay behind.
 */
export async function copyDeck(p: Presentation): Promise<void> {
  const { createdAt: _c, updatedAt: _u, ...rest } = structuredClone(p);
  const copy: Presentation = {
    ...rest,
    id: newId(),
    rev: 1,
    title: nameForNextUse(p.title),
    sections: rest.sections.map((s) => ({ ...s, slides: s.slides.filter((sl) => !sl.secondOf) })),
  };
  try {
    const saved = await api<Presentation>(`/presentations?copyOf=${encodeURIComponent(p.id)}`, {
      method: 'POST',
      json: copy,
    });
    upsertLocal('presentations', saved);
    location.hash = editHash(saved.id);
  } catch (e) {
    toast(`Could not copy “${p.title}”: ${errorText(e)}`, 'error');
  }
}

export async function patchDeck(p: Presentation, patch: Partial<Presentation>): Promise<void> {
  await savePresentation({ ...p, ...patch });
}

/** "Remove…": asks whether a deck is put away (Archive) or deleted for good. An archived one can only be deleted. */
export async function removeDeck(id: string): Promise<void> {
  const { presentations, playlists } = useLibrary.getState().data;
  const deck = presentations.find((p) => p.id === id);
  if (!deck) return;
  const used = playlists.filter((l) => l.items.some((i) => 'presentationId' in i && i.presentationId === id));
  const what = await choiceDialog({
    title: `Remove “${deck.title}”?`,
    text: [
      ...(deck.archived
        ? []
        : ['Archive puts it away. You can restore it from “Archived” on the home page.']),
      'Delete removes it and its history for everyone, for good.',
      ...(used.length ? [`It is in ${used.map((l) => `“${l.name}”`).join(', ')}, for a service.`] : []),
    ].join('\n\n'),
    cancelValue: 'cancel',
    choices: [
      { value: 'cancel', label: 'Cancel' },
      { value: 'delete', label: 'Delete', tone: 'danger' },
      ...(deck.archived
        ? []
        : [{ value: 'archive' as const, label: 'Archive', tone: 'primary' as const, autoFocus: true }]),
    ],
  });
  if (what === 'archive') {
    // What its editor has not saved yet is saved first.
    const p = await savedDeck(id);
    if (!p || !(await savePresentation({ ...p, archived: true }))) return;
    toast(`“${p.title}” is archived.`, 'ok');
  } else if (what === 'delete') {
    try {
      await api(`/presentations/${id}`, { method: 'DELETE' });
    } catch (e) {
      toast(`Could not delete “${deck.title}”: ${errorText(e)}`, 'error');
      return;
    }
    await useUnsaved.getState().items[`pres:${id}`]?.discard();
    removeLocal('presentations', id);
    toast(`“${deck.title}” is deleted.`, 'ok');
  } else return;
  location.hash = '#/';
}

export async function restoreDeck(p: Presentation): Promise<void> {
  if (await savePresentation({ ...p, archived: false }))
    toast(`“${p.title}” is back with the other decks.`, 'ok');
}
