/**
 * A deck's embedded faces load when something draws in that deck, not at sign-in (B3 embedded fonts, deepen round 2).
 * The library lists every deck's faces (`Font.scope`), and a drawer that registered the whole list read every face
 * file of every imported deck before its first draw: the page (editor canvas), the thumbnail worker and the bake
 * worker. Each drawer now registers the library's faces from the start and a deck's faces only once it draws in
 * that deck's scope (the editor opening the deck, a thumbnail or a picture of one of its slides). A face that is no
 * longer listed keeps drawing (the resolver keeps what it loaded); it is only not read again.
 */

/** The faces of `list` a drawer registers: the library's, and those of the decks in `scopes`. */
export function facesIn<F extends { scope?: string | undefined }>(
  list: readonly F[],
  scopes: ReadonlySet<string> | string | undefined,
): F[] {
  const has =
    typeof scopes === 'string'
      ? (s: string) => s === scopes
      : scopes
        ? (s: string) => scopes.has(s)
        : () => false;
  return list.filter((f) => !f.scope || has(f.scope));
}

/**
 * The faces one drawer registers, growing with the decks it has drawn in (`want`): `sync` is called with the
 * library's faces and those of every deck wanted so far, on each new list and on each newly wanted deck that has
 * faces in it (never for a deck already wanted, or one with no face listed).
 */
export function createScopedFaces<F extends { scope?: string | undefined }>(
  sync: (list: F[]) => void,
): { list(all: readonly F[]): void; want(scope: string | undefined): boolean } {
  let all: readonly F[] = [];
  const wanted = new Set<string>();
  return {
    list(next) {
      all = next;
      sync(facesIn(all, wanted));
    },
    want(scope) {
      if (!scope || wanted.has(scope)) return false;
      wanted.add(scope);
      if (!all.some((f) => f.scope === scope)) return false;
      sync(facesIn(all, wanted));
      return true;
    },
  };
}
