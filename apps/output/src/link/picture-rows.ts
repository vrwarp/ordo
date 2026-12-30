import { type LiveState, type Slide, canonicalJson, sha256Text } from '@ordo/domain';

/** What `pictureFor` (link-core.ts) works out about a service's picture rows, each once: files several slides name, and digests. */

export class SharedPictures {
  /** The rows' files named by more than one slide (`pictureFileShared`), for the row lists last read. */
  private sharedFiles: { a?: readonly unknown[]; b?: readonly unknown[]; files: Map<string, string | null> } =
    {
      files: new Map(),
    };

  /**
   * Whether a picture row of another slide than (`presentationId`, `slideId`) names `file` (perf-2: a split reveal's
   * steps, a song's slides over one still part): its composites then keep the file decoded for one another. Read
   * from `state.prerendered` and `resolved.prerenders`, indexed once per pair of lists (each file to the one slide
   * naming it, or null when several do).
   */
  pictureFileShared(state: LiveState, file: string, presentationId: string, slideId: string): boolean {
    const a = state.prerendered;
    const b = state.resolved?.prerenders;
    const memo = this.sharedFiles;
    if (memo.a !== a || memo.b !== b) {
      const files = new Map<string, string | null>();
      for (const r of [...(a ?? []), ...(b ?? [])]) {
        const who = `${r.presentationId}\u0000${r.slideId}`;
        const had = files.get(r.file);
        if (had === undefined) files.set(r.file, who);
        else if (had !== null && had !== who) files.set(r.file, null);
      }
      this.sharedFiles = { a, b, files };
    }
    const who = this.sharedFiles.files.get(file);
    return who === null || (who !== undefined && who !== `${presentationId}\u0000${slideId}`);
  }
}

/** B2: a digest of a stored slide's live objects, once per stored slide object and live set (live-state replaces a changed slide). */
const liveDigests = new WeakMap<Slide, { live: string; digest: string }>();
export function liveDigest(stored: Slide, live: readonly string[]): string {
  const ids = live.join('\u0000');
  const hit = liveDigests.get(stored);
  if (hit && hit.live === ids) return hit.digest;
  const set = new Set(live);
  const objects = (Array.isArray(stored?.objects) ? stored.objects : []).filter((o) => set.has(o?.id));
  const digest = sha256Text(canonicalJson({ live, objects })).slice(0, 32);
  liveDigests.set(stored, { live: ids, digest });
  return digest;
}
