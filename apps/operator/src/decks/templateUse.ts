import type { Presentation } from '@ordo/domain';
import { accessTo } from '../lib/access.ts';
import type { LibraryData } from '../lib/libraryData.ts';
import { useSession } from '../state/session.ts';

/**
 * When each template was last used by whoever is signed in, for the order they are shown in. Of the church's templates the
 * decks made from them tell, on every device; a deck from one of ordo's own records no origin, so this browser keeps those.
 */
const MOST = 60;
const key = () => `ordo.templates.used.${useSession.getState().me?.person?.id ?? ''}`;

function kept(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key()) ?? '{}');
    if (typeof v !== 'object' || !v) return {};
    return Object.fromEntries(Object.entries(v).filter(([, at]) => typeof at === 'string'));
  } catch {
    return {};
  }
}

/** `id`: as `templateToSee` (TemplatesPage.tsx) knows it. */
export function noteUsed(id: string): void {
  const all = Object.entries({ ...kept(), [id]: new Date().toISOString() })
    .sort(([, a], [, b]) => b.localeCompare(a))
    .slice(0, MOST);
  try {
    localStorage.setItem(key(), JSON.stringify(Object.fromEntries(all)));
  } catch {
    /* no storage: the order stays as it was */
  }
}

export function lastUsed(
  lib: Pick<LibraryData, 'presentations' | 'access'>,
  here: Record<string, string> = kept(),
): ReadonlyMap<string, string> {
  const used = new Map(Object.entries(here));
  for (const p of lib.presentations) {
    const from = p.meta.fromTemplate?.id;
    if (!from || !p.createdAt || p.createdAt <= (used.get(from) ?? '')) continue;
    // Without accounts everybody's decks are everybody's.
    if (!lib.access || accessTo(lib, 'presentations', p.id).mine) used.set(from, p.createdAt);
  }
  return used;
}

/** The last used first; what was never used keeps its order after them. */
export const byLastUsed = <T>(
  list: readonly T[],
  used: ReadonlyMap<string, string>,
  idOf: (t: T) => string,
): T[] => [...list].sort((a, b) => (used.get(idOf(b)) ?? '').localeCompare(used.get(idOf(a)) ?? ''));

export const templatesByUse = (list: readonly Presentation[], used: ReadonlyMap<string, string>) =>
  byLastUsed(list, used, (p) => p.id);
