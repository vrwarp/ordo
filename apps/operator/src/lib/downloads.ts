/**
 * Downloads in flight, shared across cache fills (the rule the output got in review 2026-11-04 item 11):
 * a manifest change cancels only the downloads whose hash left the manifest; a file still wanted keeps
 * downloading and the next fill joins it instead of starting over. `user` names who wants it (the live service's own copy, a
 * playlist's offline download): one that gives a file up does not take it from another. Generic over the download's result.
 */
export class SharedDownloads<T> {
  private map = new Map<string, { ac: AbortController; p: Promise<T>; users: Set<string> }>();

  get size(): number {
    return this.map.size;
  }

  has(hash: string): boolean {
    return this.map.has(hash);
  }

  /** The download of `hash` in flight, else a new one running `fn` with its own abort signal. */
  run(hash: string, user: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const have = this.map.get(hash);
    if (have) {
      have.users.add(user);
      return have.p;
    }
    const ac = new AbortController();
    const p = fn(ac.signal).finally(() => {
      if (this.map.get(hash)?.p === p) this.map.delete(hash);
    });
    this.map.set(hash, { ac, p, users: new Set([user]) });
    return p;
  }

  /** `user` wants only `keep` from now on: what nobody wants any more is aborted; returns how many were. */
  retain(user: string, keep: ReadonlySet<string>): number {
    let n = 0;
    for (const [h, d] of this.map)
      if (!keep.has(h) && d.users.delete(user) && !d.users.size) {
        d.ac.abort();
        this.map.delete(h);
        n++;
      }
    return n;
  }

  /** Abort everything, whoever wants it. */
  abortAll(): void {
    for (const d of this.map.values()) d.ac.abort();
    this.map.clear();
  }
}
