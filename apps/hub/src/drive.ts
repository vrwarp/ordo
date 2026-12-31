/**
 * A large Google Slides deck as PowerPoint, for the page that has Google's picker (design/48 §4).
 *
 * The page fetches what was chosen itself. Google's own conversion stops there at 10 MB (`exportSizeLimitExceeded`), and
 * the address without that limit, a file's `exportLinks`, is one a page may not read. So the hub fetches it, with the
 * token the person gave their page for this file, and passes it on. The hub keeps neither, and no log has the token.
 *
 * It asks Google for the address by the file's ID and takes none from the page, and it follows it only to Google's own
 * hosts: this is no way to make the hub fetch something else.
 */
import { Readable, Transform } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import type { DriveSlidesReq } from '@ordo/protocol';
import type { FetchLike } from './config.ts';
import { HttpError } from './errors.ts';

const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
/** What an import takes (`POST /import/document`). */
export const SLIDES_MAX_BYTES = 1024 ** 3;
/** How long Google may take to make the file and send all of it. */
export const SLIDES_MS = 10 * 60_000;
/** Decks fetched at once: each may take most of the church's connection. */
const AT_ONCE = 2;
const HOPS = 5;

const refused = (message: string, code = 'drive_refused') => new HttpError(502, code, message);
const NO_FILE = 'Google did not hand over the file.';

/** Where an export's address may lead: Google Docs, and the hosts it keeps finished files on. */
function hostOf(address: string): 'docs' | 'files' | undefined {
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return undefined;
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return undefined;
  if (u.hostname === 'docs.google.com') return 'docs';
  return u.hostname.endsWith('.googleusercontent.com') ? 'files' : undefined;
}

export class DriveSlides {
  private fetch: FetchLike;
  private running = 0;
  constructor(fetch: FetchLike) {
    this.fetch = fetch;
  }

  /** The deck's PowerPoint file. Its place is free again once the stream has ended, however it ends. */
  async open(q: DriveSlidesReq): Promise<Readable> {
    if (this.running >= AT_ONCE)
      throw new HttpError(
        503,
        'busy',
        'Other large decks are on their way from Google. Try again in a minute.',
      );
    this.running++;
    let left = false;
    const leave = () => {
      if (!left) this.running--;
      left = true;
    };
    const stop = new AbortController();
    const late = setTimeout(() => stop.abort(), SLIDES_MS);
    try {
      const file = await this.follow(await this.address(q, stop.signal), q.token, stop.signal);
      let bytes = 0;
      const out = new Transform({
        transform(chunk: Buffer, _enc, done) {
          bytes += chunk.length;
          if (bytes > SLIDES_MAX_BYTES) done(new Error('the file is larger than an import takes'));
          else done(null, chunk);
        },
      });
      out.once('close', () => {
        clearTimeout(late);
        stop.abort();
        leave();
      });
      file.once('error', (e) => out.destroy(e));
      return file.pipe(out);
    } catch (e) {
      clearTimeout(late);
      leave();
      // What `fetch` throws names an address of Google's at most; the page is told what it can do about it.
      throw e instanceof HttpError ? e : refused('Google does not answer.', 'drive_away');
    }
  }

  /** The address of the PowerPoint file, from Drive. */
  private async address(q: DriveSlidesReq, signal: AbortSignal): Promise<string> {
    const res = await this.fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(q.id)}?fields=exportLinks&supportsAllDrives=true`,
      {
        headers: {
          authorization: `Bearer ${q.token}`,
          ...(q.resourceKey ? { 'x-goog-drive-resource-keys': `${q.id}/${q.resourceKey}` } : {}),
        },
        signal,
      },
    );
    const said: unknown = res.ok ? JSON.parse(await res.text()) : undefined;
    const link = (said as { exportLinks?: Record<string, unknown> } | undefined)?.exportLinks?.[PPTX];
    if (typeof link !== 'string' || hostOf(link) !== 'docs') throw refused(NO_FILE);
    return link;
  }

  private async follow(address: string, token: string, signal: AbortSignal): Promise<Readable> {
    let at = address;
    for (let hop = 0; hop < HOPS; hop++) {
      const host = hostOf(at);
      if (!host) throw refused(NO_FILE);
      const res = await this.fetch(at, {
        // A finished file's address is good by itself: the token goes to Google Docs alone.
        headers: host === 'docs' ? { authorization: `Bearer ${token}` } : {},
        redirect: 'manual',
        signal,
      });
      const to = res.status >= 300 && res.status < 400 ? res.headers?.get('location') : undefined;
      if (to) {
        at = new URL(to, at).href;
        continue;
      }
      // A page to sign in on is a 200 too.
      if (!res.ok || !res.body || /^text\//i.test(res.headers?.get('content-type') ?? ''))
        throw refused(NO_FILE);
      return Readable.fromWeb(res.body as ReadableStream);
    }
    throw refused(NO_FILE);
  }
}
