/** The hub as a TV sees it: one pass, and what it opens (design/46 §9). In the page's shell, so for old browsers too. */

export class NotThere extends Error {
  /** `gone`: the hub is there and has no such thing. */
  why: 'pass' | 'file' | 'gone';
  constructor(why: 'pass' | 'file' | 'gone') {
    super(why);
    this.why = why;
  }
}

export type Pass = { id: string; secret: string };
/** A hub that says nothing for this long is not there. */
const WAIT_MS = 15_000;

export class Hub {
  private pass?: Pass;
  private opening?: Promise<void>;

  /** Hands the pass over once; the hub answers with a cookie, which the player's requests carry too. */
  open(pass: Pass): Promise<void> {
    if (this.pass?.id === pass.id && this.opening) return this.opening;
    this.pass = pass;
    const opening = this.ask('open', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ordo': '1' },
      body: JSON.stringify({ secret: pass.secret }),
    }).then(
      () => undefined,
      (e) => {
        if (this.opening === opening) this.opening = undefined;
        throw e;
      },
    );
    this.opening = opening;
    return opening;
  }

  url(path: string): string {
    return `/api/v1/cast/${encodeURIComponent(this.pass?.id ?? '')}/${path}`;
  }

  /** Read whole within the time: a body that stalls is no better than no answer. */
  private async ask(path: string, init?: RequestInit): Promise<Blob> {
    const stop = new AbortController();
    const late = setTimeout(() => stop.abort(), WAIT_MS);
    try {
      const r = await fetch(this.url(path), { credentials: 'same-origin', signal: stop.signal, ...init });
      if (r.ok) return await r.blob();
      if (r.status !== 404) throw new NotThere('file');
      const said = (await r.json().catch(() => undefined)) as { error?: { code?: string } } | undefined;
      throw new NotThere(said?.error?.code === 'cast_ended' ? 'pass' : 'gone');
    } catch (e) {
      throw e instanceof NotThere ? e : new NotThere('file');
    } finally {
      clearTimeout(late);
    }
  }

  picture(name: string): Promise<Blob> {
    return this.ask(`pictures/${encodeURIComponent(name)}`);
  }
  file(hash: string): Promise<Blob> {
    return this.ask(`files/${encodeURIComponent(hash)}`);
  }
  emoji(chars: string): Promise<Blob> {
    return this.ask(`emoji?of=${encodeURIComponent(chars)}`);
  }
  async text(path: string): Promise<string> {
    // Not `Blob.text`, which came with Chrome 76.
    return new Response(await this.ask(path)).text();
  }
}
