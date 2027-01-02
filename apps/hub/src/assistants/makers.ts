/**
 * Which assistants may ask to come in, and what their makers say of them (design/51 §6.2). An assistant names itself by the
 * address of a small document (OAuth "Client ID Metadata Document"). The hub reads it only from the makers below: so nobody can
 * send the hub to fetch an address of theirs, or show somebody a sign-in of "Claude" that gives the key to someone else.
 */
import { z } from 'zod';
import type { FetchLike } from '../config.ts';

export const MAKERS: readonly string[] = ['claude.ai', 'chatgpt.com'];

const FETCH_MS = 8000;
const BYTES_MAX = 64 * 1024;
const KEPT_MS = 60 * 60_000;
/** A document that could not be read is not asked for again at once. */
const FAILED_MS = 30_000;
/** Documents fetched in a quarter of an hour at most, whoever asks. */
const FETCHES = 30;
const WINDOW_MS = 15 * 60_000;

const Doc = z.object({
  client_id: z.string(),
  client_name: z.string().trim().min(1).max(60),
  redirect_uris: z.array(z.string().max(2000)).min(1).max(20),
  token_endpoint_auth_method: z.string().optional(),
});
export type Assistant = { id: string; name: string; maker: string; returns: readonly string[] };

export class Makers {
  private fetch: FetchLike;
  private now: () => number;
  private kept = new Map<string, { at: number; got?: Assistant }>();
  private fetched: number[] = [];
  constructor(fetch: FetchLike, now: () => number = Date.now) {
    this.fetch = fetch;
    this.now = now;
  }

  /** The assistant at this address; undefined: not one of the makers', or its document cannot be read. */
  async read(id: string): Promise<Assistant | 'busy' | undefined> {
    const url = id.length <= 300 && URL.canParse(id) ? new URL(id) : undefined;
    if (
      !url ||
      url.href !== id ||
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname === '/' ||
      !MAKERS.includes(url.hostname)
    )
      return undefined;
    const now = this.now();
    const had = this.kept.get(id);
    if (had && now - had.at < (had.got ? KEPT_MS : FAILED_MS)) return had.got;
    this.fetched = this.fetched.filter((t) => now - t < WINDOW_MS);
    if (this.fetched.length >= FETCHES) return had?.got ?? 'busy';
    this.fetched.push(now);
    const got = await this.load(id, url.hostname).catch(() => undefined);
    if (this.kept.size > 100) this.kept.clear();
    this.kept.set(id, { at: now, ...(got ? { got } : {}) });
    return got;
  }

  private async load(id: string, maker: string): Promise<Assistant | undefined> {
    const res = await this.fetch(id, {
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_MS),
    });
    if (!res.ok) return undefined;
    const text = await res.text();
    if (text.length > BYTES_MAX) return undefined;
    const d = Doc.parse(JSON.parse(text));
    if (d.client_id !== id) return undefined;
    return { id, name: d.client_name, maker, returns: d.redirect_uris };
  }
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
/**
 * Is this one of the addresses the assistant may be sent back to? Exactly as its document has it; a program on the person's own
 * computer listens on whatever port is free (RFC 8252 §7.3), so there the port does not count.
 */
export function mayReturnTo(a: Pick<Assistant, 'returns'>, to: string): boolean {
  if (!URL.canParse(to)) return false;
  const u = new URL(to);
  if (u.username || u.password || u.hash) return false;
  if (u.protocol === 'https:') return a.returns.includes(to);
  if (u.protocol !== 'http:' || !LOOPBACK.has(u.hostname)) return false;
  return a.returns.some((r) => {
    if (!URL.canParse(r)) return false;
    const x = new URL(r);
    return (
      x.protocol === 'http:' &&
      x.hostname === u.hostname &&
      x.pathname === u.pathname &&
      x.search === u.search
    );
  });
}
