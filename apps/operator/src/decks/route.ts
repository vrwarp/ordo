import { useSyncExternalStore } from 'react';
import { decodePart } from '../lib/route.ts';

/**
 * Decks' routes (design/31 W1). `#/edit/<id>` and `#/library` are Booth's own hashes: the shared editor links to
 * them, and in Decks the library is the home screen.
 */
export type DecksRoute =
  | { name: 'home' }
  | { name: 'edit'; id: string }
  | { name: 'import' }
  | { name: 'templates' }
  | { name: 'copyright' }
  | { name: 'present'; id: string }
  | { name: 'practice'; id: string }
  | { name: 'print'; id: string }
  /** People, teams and the history of access, for admins (design/34 §4.1). */
  | { name: 'people'; tab: 'people' | 'teams' | 'history' | 'sharing' };

export function parseDecksRoute(hash: string): DecksRoute {
  const [head, a] = hash.replace(/^#\/?/, '').split('?')[0]!.split('/').filter(Boolean).map(decodePart);
  if (head === 'edit' && a) return { name: 'edit', id: a };
  if (head === 'present' && a) return { name: 'present', id: a };
  if (head === 'practice' && a) return { name: 'practice', id: a };
  if (head === 'print' && a) return { name: 'print', id: a };
  if (head === 'import' || (head === 'library' && a === 'import')) return { name: 'import' };
  if (head === 'people')
    return {
      name: 'people',
      tab: a === 'teams' || a === 'history' || a === 'sharing' ? a : 'people',
    };
  if (head === 'templates') return { name: 'templates' };
  if (head === 'copyright') return { name: 'copyright' };
  return { name: 'home' };
}

/** A link to one deck (ADR 0022): `#/shared/<id>.<secret>`. A fragment, so no browser sends it to a server. */
export function sharedLink(hash: string): { id: string; secret: string } | undefined {
  const m = /^#\/shared\/([\w-]{1,100})\.([\w-]{1,100})$/.exec(hash);
  return m ? { id: m[1]!, secret: m[2]! } : undefined;
}
export const sharedUrl = (id: string, secret: string) =>
  `${location.origin}${location.pathname}#/shared/${id}.${secret}`;

/** A sponsored drop-off link (Bridges B1 & B3): `#/dropoff/<id>.<secret>`. */
export function dropoffLink(hash: string): { id: string; secret: string } | undefined {
  const m = /^#\/dropoff\/([\w-]{1,100})\.([\w-]{1,100})$/.exec(hash);
  return m ? { id: m[1]!, secret: m[2]! } : undefined;
}
export const dropoffUrl = (id: string, secret: string) =>
  `${location.origin}${location.pathname}#/dropoff/${id}.${secret}`;

/** Ephemeral room pairing receiver (`#/pair`, Bridge B5). */
export const isPairHash = (hash: string): boolean => /^#\/pair(?:$|[/?])/.test(hash);

export const editHash = (id: string) => `#/edit/${encodeURIComponent(id)}`;
export const printHash = (id: string) => `#/print/${encodeURIComponent(id)}`;
export const practiceHash = (id: string) => `#/practice/${encodeURIComponent(id)}`;
export const presentHash = (id: string) => `#/present/${encodeURIComponent(id)}`;

function subscribe(fn: () => void): () => void {
  window.addEventListener('hashchange', fn);
  return () => window.removeEventListener('hashchange', fn);
}

export function useDecksRoute(): DecksRoute {
  return parseDecksRoute(useSyncExternalStore(subscribe, () => location.hash));
}
