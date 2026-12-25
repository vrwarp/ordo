/**
 * Signing in with Google (design/34 §3.1): the OAuth code flow with state, nonce and PKCE, done by the hub over HTTPS. No
 * script of Google's, no pop-up: the browser goes there and comes back, and the hub asks Google who it was.
 *
 * Nothing here knows people: `finish` ends with the Google account (`GoogleAccount`), and `People.enter` decides whether it
 * gets in.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { API_PREFIX, OrdoApp, SessionCap, type SigninError } from '@ordo/protocol';
import { z } from 'zod';
import type { FetchLike, GoogleConfig } from './config.ts';
import { googleReturnAddress, hostnameOf, networkOf, ROLE_HOST } from './net.ts';

/** How long a sign-in may take, from the button to coming back. */
export const FLOW_MS = 10 * 60_000;
/** How long Google may take to answer the hub. */
export const EXCHANGE_MS = 10_000;
/** The clock error of a NAS that is allowed, either way. */
export const CLOCK_MS = 5 * 60_000;
/**
 * Exchanges at once, in all and for one network. Whoever finds no place waits a little: after a meeting many people come
 * back at once, from one address, so one may take most of the places. And not too many wait, for each holds one of the
 * proxy's slots.
 */
const EXCHANGES = 8;
const EXCHANGES_EACH = 6;
export const PLACE_WAIT_MS = 3000;
const WAITING = 24;
const WAITING_EACH = 8;
/**
 * A flood of made-up codes: Google refuses each. A network with that many refused a short time ago gets two places, and all
 * such networks together half of the places and of the queue.
 */
const REFUSED = 3;
export const REFUSED_MS = 10 * 60_000;
const EXCHANGES_REFUSED = 2;
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

/** A sign-in on its way, kept only in the browser's own cookie (`COOKIE_GOOGLE`). */
const Flow = z
  .object({
    state: z.string().min(20).max(100),
    nonce: z.string().min(20).max(100),
    verifier: z.string().min(43).max(128),
    at: z.number(),
    app: OrdoApp,
    keep: z.boolean(),
    cap: SessionCap,
    /** An invitation link's secret: this browser has it already, and it is in no address. */
    secret: z.string().max(200).optional(),
  })
  .strict();
export type Flow = z.infer<typeof Flow>;

export type GoogleAccount = { sub: string; email: string; name: string };

/** A sign-in that ended without one: where the page is told why (`/#/signin-error/<code>/<address?>`). */
export class SigninFailure extends Error {
  readonly code: SigninError;
  readonly email?: string;
  /** Who it was, when it is someone known. */
  readonly person?: { id: string; name: string };
  /** For the log: what Google said, never a code or a token. */
  readonly detail?: string;
  constructor(
    code: SigninError,
    o: { email?: string; person?: { id: string; name: string }; detail?: string } = {},
  ) {
    super(code);
    this.code = code;
    this.email = o.email;
    this.person = o.person;
    this.detail = o.detail;
  }
}

/** Is this request at ORDO_DOMAIN itself? Both apps are there, by path: not every hub has the role hosts set up. */
const atBare = (cfg: { domain: string }, host: string): boolean => hostnameOf(host) === cfg.domain;
/**
 * The origin of an app for a request at `host`: built from the venue's domain, never from the request. The bare domain
 * when the request is there, else the app's role host. Only on localhost (a computer someone works on, the demo) the
 * port is the one the browser used.
 */
export function appOrigin(cfg: { domain: string; port: number }, app: OrdoApp, host = ''): string {
  const at = atBare(cfg, host) ? 'bare' : app;
  return new URL(googleReturnAddress({ domain: cfg.domain, port: portOf(host) ?? cfg.port }, at)).origin;
}
/** The app's page there, up to the `#`: on the bare domain Decks is a path. */
export const appPage = (cfg: { domain: string; port: number }, app: OrdoApp, host = ''): string =>
  `${appOrigin(cfg, app, host)}/${app === 'decks' && atBare(cfg, host) ? 'decks/' : ''}`;
/** The port in a Host header's value; 80 when it names none. */
function portOf(host: string): number | undefined {
  if (!host) return undefined;
  const m = /:(\d{1,5})$/.exec(host);
  return m ? Number(m[1]) : 80;
}
/** Can the app's sign-in start and end at this host name? The state cookie belongs to one host name only. */
export function atAppHost(cfg: { domain: string }, app: OrdoApp, host: string): boolean {
  return atBare(cfg, host) || hostnameOf(host) === `${ROLE_HOST[app]}.${cfg.domain}`;
}
/** Which app a host name is for: a page to send someone back to when nothing else says. */
export function appOfHost(host: string): OrdoApp {
  return hostnameOf(host).startsWith(`${ROLE_HOST.decks}.`) ? 'decks' : 'booth';
}

/**
 * The app a sign-in was for, from its `state`, when the cookie that says it is gone: the bare domain does not tell. Anyone
 * can write it, so it only chooses the page that says what went wrong.
 */
const DECKS_STATE = '.decks';
export const appOfState = (state: unknown): OrdoApp | undefined =>
  typeof state === 'string' && state.endsWith(DECKS_STATE) ? 'decks' : undefined;

/** What a flow's cookie holds. Read back with `readFlow`, which takes nothing it does not know. */
export function writeFlow(f: Flow): string {
  return Buffer.from(JSON.stringify(f)).toString('base64url');
}
export function readFlow(cookie: string | undefined, now = Date.now()): Flow | undefined {
  if (!cookie || cookie.length > 2000) return undefined;
  try {
    const f = Flow.parse(JSON.parse(Buffer.from(cookie, 'base64url').toString('utf8')));
    // The browser drops the cookie after ten minutes; a clock that was put back counts too.
    return Math.abs(now - f.at) <= FLOW_MS ? f : undefined;
  } catch {
    return undefined;
  }
}

const random = () => randomBytes(32).toString('base64url');
const sameText = (a: string, b: string) => {
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
};

/** Is an address Google sent the browser back to the end of this sign-in? */
export const fitsFlow = (f: Flow, state: unknown): boolean =>
  typeof state === 'string' && sameText(state, f.state);

/** Google's own error word, for the log: short and plain, or nothing. */
const word = (v: unknown) => (typeof v === 'string' && /^[a-z_]{1,60}$/.test(v) ? v : undefined);

/** What is read of an id token. Google's own names. */
const Claims = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  azp: z.string().optional(),
  exp: z.number(),
  iat: z.number().optional(),
  nonce: z.string().optional(),
  sub: z.string().min(1).max(255),
  email: z.string().min(3).max(254),
  email_verified: z.unknown(),
  name: z.string().optional(),
});

/**
 * Whose turn it is to ask Google: a place that comes free goes to the network that has the fewest, first come first
 * served among those.
 */
class Places {
  private running = new Map<string, number>();
  private waiting: { who: string; go: () => void }[] = [];
  /** When Google refused a code, by network. */
  private refused = new Map<string, number[]>();

  private lately(who: string, now = Date.now()): number[] {
    return (this.refused.get(who) ?? []).filter((t) => now - t < REFUSED_MS);
  }
  private floods = (who: string) => this.lately(who).length >= REFUSED;
  private count(of: (who: string) => boolean = () => true): number {
    return [...this.running].reduce((n, [who, k]) => n + (of(who) ? k : 0), 0);
  }
  private free(who: string): boolean {
    if (this.count() >= EXCHANGES) return false;
    const own = this.running.get(who) ?? 0;
    return this.floods(who)
      ? own < EXCHANGES_REFUSED && this.count(this.floods) < EXCHANGES / 2
      : own < EXCHANGES_EACH;
  }
  private mayWait(who: string): boolean {
    const { waiting } = this;
    if (waiting.length >= WAITING || waiting.filter((w) => w.who === who).length >= WAITING_EACH)
      return false;
    return !this.floods(who) || waiting.filter((w) => this.floods(w.who)).length < WAITING / 2;
  }
  private enter(who: string): void {
    this.running.set(who, (this.running.get(who) ?? 0) + 1);
  }
  private leave(who: string): void {
    const n = this.running.get(who)! - 1;
    if (n) this.running.set(who, n);
    else this.running.delete(who);
    const has = (w: { who: string }) => this.running.get(w.who) ?? 0;
    const next = this.waiting
      .filter((w) => this.free(w.who))
      .reduce<(typeof this.waiting)[number] | undefined>(
        (a, b) => (a && has(a) <= has(b) ? a : b),
        undefined,
      );
    if (next) {
      this.waiting.splice(this.waiting.indexOf(next), 1);
      next.go();
    }
  }
  /** Is there a place now, or soon? */
  private async place(who: string): Promise<boolean> {
    if (this.free(who)) {
      this.enter(who);
      return true;
    }
    if (!this.mayWait(who)) return false;
    return new Promise((resolve) => {
      const w = {
        who,
        go: () => {
          clearTimeout(late);
          this.enter(who);
          resolve(true);
        },
      };
      const late = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(w), 1);
        resolve(false);
      }, PLACE_WAIT_MS);
      this.waiting.push(w);
    });
  }
  async take<T>(who: string, fn: () => Promise<T>): Promise<T> {
    if (!(await this.place(who))) throw new SigninFailure('google_down', { detail: 'too_many_at_once' });
    try {
      return await fn();
    } catch (e) {
      // Google away, the hub's settings or its clock are no fault of theirs.
      if (e instanceof SigninFailure && (e.code === 'expired' || e.code === 'failed')) {
        if (this.refused.size > 5000) this.refused.clear();
        this.refused.set(who, [...this.lately(who), Date.now()].slice(-REFUSED));
      }
      throw e;
    } finally {
      this.leave(who);
    }
  }
}

export class GoogleSignin {
  private cfg: { domain: string; port: number };
  private google: GoogleConfig;
  private fetch: FetchLike;
  private timeoutMs: number;
  private places = new Places();
  constructor(
    cfg: { domain: string; port: number; fetch: FetchLike },
    google: GoogleConfig,
    timeoutMs = EXCHANGE_MS,
  ) {
    this.cfg = cfg;
    this.google = google;
    this.fetch = cfg.fetch;
    this.timeoutMs = timeoutMs;
  }

  private returnTo(app: OrdoApp, host: string): string {
    return `${appOrigin(this.cfg, app, host)}${API_PREFIX}/auth/google/callback`;
  }

  /** A new sign-in: the cookie's flow, and Google's page to open. `host`: the request's, for its port on localhost. */
  begin(
    o: { app: OrdoApp; keep: boolean; cap: SessionCap; secret?: string },
    host: string,
    now = Date.now(),
  ): { flow: Flow; url: string } {
    const state = `${random()}${o.app === 'decks' ? DECKS_STATE : ''}`;
    const flow: Flow = { state, nonce: random(), verifier: random(), at: now, ...o };
    const url = new URL(this.google.authorize);
    for (const [k, v] of Object.entries({
      client_id: this.google.clientId,
      redirect_uri: this.returnTo(o.app, host),
      response_type: 'code',
      scope: 'openid email profile',
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'),
      code_challenge_method: 'S256',
      // The wrong Google account is the commonest failure, so it always asks which one.
      prompt: 'select_account',
    }))
      url.searchParams.set(k, v);
    return { flow, url: url.href };
  }

  /** The browser is back: who it is, or why not (`SigninFailure`). `ip`: whose turn it is. */
  async finish(
    flow: Flow | undefined,
    q: { code?: unknown; state?: unknown; error?: unknown },
    host: string,
    ip = '',
  ): Promise<GoogleAccount> {
    if (!flow || !fitsFlow(flow, q.state)) throw new SigninFailure('expired');
    if (q.error !== undefined)
      throw q.error === 'access_denied'
        ? new SigninFailure('cancelled')
        : new SigninFailure('failed', { detail: word(q.error) });
    const { code } = q;
    if (typeof code !== 'string' || !code || code.length > 2000) throw new SigninFailure('failed');
    return this.places.take(networkOf(ip, 56), async () =>
      this.check(await this.exchange(code, flow, host), flow),
    );
  }

  /** The code for the id token, from Google itself. */
  private async exchange(code: string, flow: Flow, host: string): Promise<string> {
    const ctrl = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ctrl.abort();
        reject(new SigninFailure('google_down', { detail: 'timeout' }));
      }, this.timeoutMs);
    });
    const ask = async () => {
      const res = await this.fetch(this.google.token, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: this.google.clientId,
          client_secret: this.google.clientSecret,
          redirect_uri: this.returnTo(flow.app, host),
          code_verifier: flow.verifier,
        }).toString(),
        signal: ctrl.signal,
      });
      return { status: res.status, text: await res.text() };
    };
    let got: { status: number; text: string };
    const asked = ask();
    // Whatever it says after the time is up is nobody's.
    asked.catch(() => undefined);
    try {
      got = await Promise.race([asked, late]);
    } catch (e) {
      if (e instanceof SigninFailure) throw e;
      const cause = (e as { cause?: { code?: unknown } }).cause?.code;
      throw new SigninFailure('google_down', { detail: typeof cause === 'string' ? cause : 'unreachable' });
    } finally {
      clearTimeout(timer);
    }
    if (got.status >= 500 || got.status === 429)
      throw new SigninFailure('google_down', { detail: `status ${got.status}` });
    let body: Record<string, unknown>;
    try {
      const j: unknown = JSON.parse(got.text);
      body = j && typeof j === 'object' ? (j as Record<string, unknown>) : {};
    } catch {
      body = {};
    }
    if (got.status !== 200) {
      const said = word(body.error);
      // `invalid_grant`: the code was used, or ran out. Anything else it names is the setting up: the client, its secret
      // or the return address.
      if (said === 'invalid_grant') throw new SigninFailure('expired', { detail: said });
      throw new SigninFailure(said ? 'google_setup' : 'failed', { detail: said ?? `status ${got.status}` });
    }
    if (typeof body.id_token !== 'string') throw new SigninFailure('failed', { detail: 'no id token' });
    return body.id_token;
  }

  /**
   * The id token's claims. Its signature is not checked: it came from Google in the answer to the hub's own request over
   * HTTPS, which OpenID Connect accepts in its place (Core 1.0, 3.1.3.7, point 6). A token from a browser would need it.
   */
  private check(token: string, flow: Flow, now = Date.now()): GoogleAccount {
    let c: z.infer<typeof Claims>;
    try {
      c = Claims.parse(JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')));
    } catch {
      throw new SigninFailure('failed', { detail: 'unreadable id token' });
    }
    const bad = (detail: string) => new SigninFailure('failed', { detail });
    if (!ISSUERS.includes(c.iss)) throw bad('wrong issuer');
    const ours = this.google.clientId;
    if (Array.isArray(c.aud) ? !c.aud.includes(ours) || c.azp !== ours : c.aud !== ours)
      throw bad('wrong audience');
    if (c.nonce === undefined || !sameText(c.nonce, flow.nonce)) throw bad('wrong nonce');
    // Google made it a moment ago, so one that is over or not yet begun is the hub's clock.
    if (c.exp * 1000 < now - CLOCK_MS || (c.iat ?? 0) * 1000 > now + CLOCK_MS)
      throw new SigninFailure('clock');
    if (c.email_verified !== true) throw new SigninFailure('unverified', { email: c.email });
    return { sub: c.sub, email: c.email, name: plainName(c.name) || c.email.split('@')[0]! };
  }
}

/** A name as it may be shown beside others: one line, no control or invisible characters, not endless. */
export function plainName(s: string | undefined): string {
  return (s ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim();
}
