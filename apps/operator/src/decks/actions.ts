import { api } from '@ordo/client';
import { DEFAULT_THEME, newId, type Presentation } from '@ordo/domain';
import { upsertLocal } from '../state/library.ts';
import { errorText, toast } from '../state/toasts.ts';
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

/** Copy a deck under `title`. Second versions a lost slide lock left hidden (design/31 W4) stay behind. */
export async function copyDeck(p: Presentation, title: string): Promise<Presentation | undefined> {
  const { createdAt: _c, updatedAt: _u, ...rest } = structuredClone(p);
  const copy: Presentation = {
    ...rest,
    id: newId(),
    rev: 1,
    title,
    sections: rest.sections.map((s) => ({ ...s, slides: s.slides.filter((sl) => !sl.secondOf) })),
  };
  try {
    const saved = await api<Presentation>(`/presentations?copyOf=${encodeURIComponent(p.id)}`, {
      method: 'POST',
      json: copy,
    });
    upsertLocal('presentations', saved);
    return saved;
  } catch (e) {
    toast(`Could not copy “${p.title}”: ${errorText(e)}`, 'error');
    return undefined;
  }
}

/** "Use again": a copy named for the next time, opened (J14). */
export async function copyForNextUse(p: Presentation): Promise<void> {
  const saved = await copyDeck(p, nameForNextUse(p.title));
  if (saved) location.hash = editHash(saved.id);
}

export async function patchDeck(p: Presentation, patch: Partial<Presentation>): Promise<void> {
  await savePresentation({ ...p, ...patch });
}
