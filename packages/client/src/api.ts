import { MAIN_ROOM } from '@ordo/domain';
import {
  API_PREFIX,
  type ApiError,
  COOKIE_ROOM,
  HEADER_APP,
  HEADER_CLIENT,
  HEADER_PERSON,
  HEADER_ROOM,
  type OrdoApp,
} from '@ordo/protocol';

/** A request that got no answer at all, in place of the browser's own words ("Failed to fetch", "Load failed"). */
export const NO_ANSWER = 'No connection. Check the network and try again.';

export class ApiFailure extends Error {
  public status: number;
  public code: string;
  /**
   * The other fields of the hub's error body (`{ error: { code, message, ...details } }`), when there are
   * any: a save refused with 409 carries the stored presentation's `rev` and `current` (the version that
   * won, design/27 §11 item 17); a 429 its `retryAfterS`. Hub data, read defensively.
   */
  public details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** The error body's fields other than `code` and `message`; undefined when there are none or no body. */
function detailsOf(err: ApiError | undefined): Record<string, unknown> | undefined {
  const e = err?.error as (Record<string, unknown> & ApiError['error']) | undefined;
  if (!e || typeof e !== 'object') return undefined;
  const { code: _code, message: _message, ...rest } = e;
  return Object.keys(rest).length ? rest : undefined;
}

let authToken: string | undefined;
/** Output and stage windows authenticate every request with their token. */
export function setApiToken(token: string | undefined): void {
  authToken = token;
}

let app: OrdoApp | undefined;
/** Which of the two apps this page or worker belongs to: what is made in Decks is its maker's own (design/34 §4.2). */
export function setApiApp(a: OrdoApp | undefined): void {
  app = a;
}
let person: string | undefined;
/** Whose page or worker this is (`HEADER_PERSON`); undefined: whoever is signed in. */
export function setApiPerson(id: string | undefined): void {
  person = id;
}
let room: string | undefined;
/**
 * The room this page or worker is in (design/39 §4). The first room is what a request without one is for, so it is not named.
 * A picture's address names none; a page sets a cookie for those.
 */
export function setApiRoom(id: string | undefined): void {
  const was = room;
  room = id === MAIN_ROOM ? undefined : id || undefined;
  if (typeof document === 'undefined' || (!room && !was)) return;
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not in every browser ordo runs in
  document.cookie = `${COOKIE_ROOM}=${room ?? ''}; path=/; SameSite=Lax${room ? '' : '; Max-Age=0'}`;
}
export const apiRoom = (): string | undefined => room;
/** The headers every request of an app carries, for the few that do not go through `api` (an upload's chunks). */
export function appHeaders(): Record<string, string> {
  return {
    [HEADER_CLIENT]: '1',
    ...(app ? { [HEADER_APP]: app } : {}),
    ...(person ? { [HEADER_PERSON]: person } : {}),
    ...(room ? { [HEADER_ROOM]: room } : {}),
  };
}

/**
 * Booth's own answers while its hub is away (design/42 step 5, `services/away.ts`): asked before each request, and again
 * when one gets no answer (`failed`). Undefined: the hub's to answer.
 */
export type AwayApi = (
  r: { method: string; path: string; body?: unknown; form?: FormData },
  failed?: unknown,
) => Promise<Response> | undefined;
let away: AwayApi | undefined;
export function setAwayApi(fn: AwayApi | undefined): void {
  away = fn;
}
type Asked = { method: string; path: string };
/** The requests under way that this computer could answer itself. */
const asked = new Map<(e: ApiFailure) => void, Asked>();
/** The hub has gone silent: what is under way gets no answer any more, though the browser would wait for one. */
export function hubGone(which: (r: Asked) => boolean): void {
  for (const [fail, r] of [...asked]) if (which(r)) fail(new ApiFailure(0, 'network', NO_ANSWER));
}
/** `ask`, given up when the hub is gone; `stop` ends it. */
async function unlessGone<T>(r: Asked, ask: () => Promise<T>, stop?: () => void): Promise<T> {
  if (!away) return ask();
  let fail: ((e: ApiFailure) => void) | undefined;
  try {
    return await Promise.race([
      ask(),
      new Promise<never>((_, reject) => {
        fail = (e) => {
          reject(e);
          stop?.();
        };
        asked.set(fail, r);
      }),
    ]);
  } finally {
    if (fail) asked.delete(fail);
  }
}
/** The hub's answer to a request, or this computer's own. */
async function answer(r: Parameters<AwayApi>[0], ask: () => Promise<Response>): Promise<Response> {
  const own = away?.(r);
  if (own) return own;
  try {
    return await unlessGone(r, ask);
  } catch (e) {
    const now = away?.(r, e);
    if (now) return now;
    throw e;
  }
}

/**
 * Optional browser-local transport used by Guest Decks so all Decks API/upload/file calls stay in the browser
 * without touching the hub (except `/auth/me`, which still checks session/admin gate status).
 */
export type LocalTransport = {
  api: <T>(path: string, init?: RequestInit & { json?: unknown }) => Promise<T>;
  upload: <T>(path: string, form: FormData, onProgress?: (frac: number) => void) => Promise<T>;
  fileUrl: (hash: string) => string;
};

let localTransport: LocalTransport | undefined;
export function setLocalTransport(t: LocalTransport | undefined): void {
  localTransport = t;
}
export function isLocalTransport(): boolean {
  return localTransport !== undefined;
}

/**
 * A hub request. Every one carries `x-ordo: 1` (design/28 §4): the hub needs it on writes from capped sessions,
 * and from signed-in full sessions once Phones is on, so a page made elsewhere cannot write with the cookie.
 */
export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  if (localTransport && path !== '/auth/me' && !path.startsWith('/auth/')) {
    return localTransport.api<T>(path, init);
  }
  const headers = new Headers(init.headers);
  // A header the caller gives stands: a request may be for another room than the page's.
  for (const [k, v] of Object.entries(appHeaders())) if (!headers.has(k)) headers.set(k, v);
  if (authToken) headers.set('x-ordo-token', authToken);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(init.json);
  }
  const res = await answer(
    {
      method: init.method ?? 'GET',
      path,
      ...(init.json !== undefined ? { body: init.json } : {}),
      ...(body instanceof FormData ? { form: body } : {}),
    },
    () => fetch(API_PREFIX + path, { ...init, headers, body, credentials: 'same-origin' }),
  );
  if (!res.ok) {
    let err: ApiError | undefined;
    try {
      err = (await res.json()) as ApiError;
    } catch {
      /* not json */
    }
    throw new ApiFailure(
      res.status,
      err?.error?.code ?? 'http_' + res.status,
      err?.error?.message ?? res.statusText,
      detailsOf(err),
    );
  }
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get('content-type') ?? '';
  return (ct.includes('application/json') ? res.json() : res.blob()) as Promise<T>;
}

let files = `${API_PREFIX}/files/`;
/** Where files are read from: a page opened by a link to one deck reads them through the link (ADR 0022). */
export function setFilesBase(base: string): void {
  files = base;
}
export const filesBase = (): string => files;

export function fileUrl(hash: string): string {
  if (localTransport) return localTransport.fileUrl(hash);
  return `${files}${hash}${authToken ? `?token=${encodeURIComponent(authToken)}` : ''}`;
}

/** The uploads of this page that still run, each by when it began (ms). */
const uploads = new Set<{ at: number }>();
/** Counts work as an upload until it ends, for one that is more than a single `upload` (its parts, reading the file). */
export async function whileUploading<T>(work: () => Promise<T>): Promise<T> {
  const u = { at: Date.now() };
  uploads.add(u);
  try {
    return await work();
  } finally {
    uploads.delete(u);
  }
}
/** Since when files have been on their way to the hub from this page; undefined when none are. Signing out stops them. */
export function uploadingSince(): number | undefined {
  return uploads.size ? Math.min(...[...uploads].map((u) => u.at)) : undefined;
}

/** Upload with progress through XHR (fetch has no upload progress). */
export function upload<T>(path: string, form: FormData, onProgress?: (frac: number) => void): Promise<T> {
  if (localTransport) return whileUploading(() => localTransport!.upload<T>(path, form, onProgress));
  return whileUploading(async () => {
    const r = { ...sent(path), form };
    const own = away?.(r);
    if (own) return ownAnswer<T>(await own);
    try {
      return await send<T>(path, form, onProgress);
    } catch (e) {
      const now = away?.(r, e);
      if (now) return ownAnswer<T>(await now);
      throw e;
    }
  });
}
async function ownAnswer<T>(res: Response): Promise<T> {
  const body = (await res.json()) as T & ApiError;
  if (res.ok) return body;
  throw new ApiFailure(res.status, body.error.code, body.error.message);
}
const POST = 'POST';
const sent = (path: string): Asked => ({ method: POST, path });
function send<T>(path: string, form: FormData, onProgress?: (frac: number) => void): Promise<T> {
  const xhr = new XMLHttpRequest();
  const answered = () =>
    new Promise<T>((resolve, reject) => {
      xhr.open('POST', API_PREFIX + path);
      xhr.withCredentials = true;
      for (const [k, v] of Object.entries(appHeaders())) xhr.setRequestHeader(k, v);
      if (authToken) xhr.setRequestHeader('x-ordo-token', authToken);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        let json: unknown;
        try {
          json = JSON.parse(xhr.responseText);
        } catch {
          json = undefined;
        }
        if (xhr.status >= 200 && xhr.status < 300) resolve(json as T);
        else {
          const e = json as ApiError | undefined;
          reject(
            new ApiFailure(
              xhr.status,
              e?.error?.code ?? 'upload_failed',
              e?.error?.message ?? xhr.statusText,
              detailsOf(e),
            ),
          );
        }
      };
      xhr.onerror = () => reject(new ApiFailure(0, 'network', NO_ANSWER));
      xhr.send(form);
    });
  return unlessGone(sent(path), answered, () => xhr.abort());
}
