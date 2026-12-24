import { useSyncExternalStore } from 'react';

/**
 * Decks' routes (design/31 W1). `#/edit/<id>` and `#/library` are Booth's own hashes: the shared editor links to
 * them, and in Decks the library is the home screen.
 */
export type DecksRoute =
  | { name: 'home' }
  | { name: 'edit'; id: string }
  | { name: 'import' }
  | { name: 'present'; id: string }
  | { name: 'print'; id: string };

export function parseDecksRoute(hash: string): DecksRoute {
  const [head, a] = hash
    .replace(/^#\/?/, '')
    .split('?')[0]!
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  if (head === 'edit' && a) return { name: 'edit', id: a };
  if (head === 'present' && a) return { name: 'present', id: a };
  if (head === 'print' && a) return { name: 'print', id: a };
  if (head === 'import' || (head === 'library' && a === 'import')) return { name: 'import' };
  return { name: 'home' };
}

export const editHash = (id: string) => `#/edit/${encodeURIComponent(id)}`;
export const printHash = (id: string) => `#/print/${encodeURIComponent(id)}`;
export const presentHash = (id: string) => `#/present/${encodeURIComponent(id)}`;

function subscribe(fn: () => void): () => void {
  window.addEventListener('hashchange', fn);
  return () => window.removeEventListener('hashchange', fn);
}

export function useDecksRoute(): DecksRoute {
  return parseDecksRoute(useSyncExternalStore(subscribe, () => location.hash));
}
