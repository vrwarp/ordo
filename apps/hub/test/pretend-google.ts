/**
 * A pretend Google (design/33 §2): the two addresses the hub uses, with Google's own rules (one use of each code, PKCE, the
 * registered return addresses, the client's secret), and every way in which it can go wrong.
 *
 * - `startPretendGoogle()` is a small server on localhost. Its page asks nothing: it sends the browser straight back as
 *   `google.person`. For a hub in another process (e2e): `ORDO_GOOGLE_CLIENT_ID`, `_SECRET` and `ORDO_GOOGLE_TEST_URL`.
 * - `google.fetch` is the same without a network, for a hub's `cfg.fetch`; `google.accounts()` is that hub's configuration
 *   and `google.agree(url)` what the person does on Google's page.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AccountsConfig, FetchLike } from '../src/config.ts';

export type PretendPerson = { sub: string; email: string; name?: string; email_verified?: unknown };

type Code = { person: PretendPerson; nonce: string | null; challenge: string | null; returnTo: string };
type Answer = { status: number; body: string };

export class PretendGoogle {
  readonly clientId = 'pretend-client.apps.example.org';
  readonly clientSecret = 'pretend-secret';
  /** Who agrees next. */
  person: PretendPerson = { sub: 'sub-maria', email: 'maria@example.org', name: 'Maria' };
  /** The person presses Cancel. */
  denies = false;
  /** Return addresses Google knows; undefined: any. */
  returnAddresses?: string[];
  /** Changes the claims of the next tokens. */
  claims: Record<string, unknown> = {};
  /** `down`: nobody answers. `slow`: takes this many ms. `answer`: says this instead. */
  trouble: { down?: boolean; slowMs?: number; answer?: Answer } = {};
  /** The requests for a token, as they came. */
  readonly asked: URLSearchParams[] = [];
  base = 'http://google.example.org';
  private codes = new Map<string, Code>();

  accounts(adminEmails: string[] = []): AccountsConfig {
    return {
      on: true,
      google: {
        clientId: this.clientId,
        clientSecret: this.clientSecret,
        authorize: `${this.base}/auth`,
        token: `${this.base}/token`,
      },
      adminEmails,
    };
  }

  /** The person on Google's page: the address it sends them back to. Throws where Google shows an error page. */
  agree(url: string): string {
    const q = new URL(url).searchParams;
    const returnTo = q.get('redirect_uri') ?? '';
    if (q.get('client_id') !== this.clientId) throw new Error('invalid_client');
    if (this.returnAddresses && !this.returnAddresses.includes(returnTo))
      throw new Error('redirect_uri_mismatch');
    if (q.get('response_type') !== 'code') throw new Error('unsupported_response_type');
    const back = new URL(returnTo);
    back.searchParams.set('state', q.get('state') ?? '');
    if (this.denies) back.searchParams.set('error', 'access_denied');
    else {
      const code = randomBytes(16).toString('hex');
      this.codes.set(code, {
        person: { ...this.person },
        nonce: q.get('nonce'),
        challenge: q.get('code_challenge_method') === 'S256' ? q.get('code_challenge') : null,
        returnTo,
      });
      back.searchParams.set('code', code);
    }
    return back.href;
  }

  /** POST /token */
  token(form: URLSearchParams): Answer {
    this.asked.push(form);
    if (this.trouble.answer) return this.trouble.answer;
    const no = (error: string) => ({ status: 400, body: JSON.stringify({ error, error_description: 'no' }) });
    if (form.get('client_id') !== this.clientId || form.get('client_secret') !== this.clientSecret)
      return { ...no('invalid_client'), status: 401 };
    const code = form.get('code') ?? '';
    const c = this.codes.get(code);
    this.codes.delete(code);
    if (!c || form.get('grant_type') !== 'authorization_code') return no('invalid_grant');
    if (form.get('redirect_uri') !== c.returnTo) return no('redirect_uri_mismatch');
    const proof = createHash('sha256')
      .update(form.get('code_verifier') ?? '')
      .digest('base64url');
    if (c.challenge !== proof) return no('invalid_grant');
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: 'https://accounts.google.com',
      aud: this.clientId,
      azp: this.clientId,
      iat: now,
      exp: now + 3600,
      nonce: c.nonce,
      email_verified: true,
      ...c.person,
      ...this.claims,
    };
    const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    return {
      status: 200,
      body: JSON.stringify({
        access_token: 'pretend-access-token',
        token_type: 'Bearer',
        expires_in: 3599,
        id_token: `${part({ alg: 'RS256', typ: 'JWT' })}.${part(claims)}.${part('signature')}`,
      }),
    };
  }

  /** `cfg.fetch` for a hub in this process; other addresses are not there. */
  readonly fetch: FetchLike = async (url, init) => {
    if (this.trouble.down || url !== `${this.base}/token`) throw new TypeError('fetch failed');
    if (this.trouble.slowMs)
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, this.trouble.slowMs);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const a = this.token(new URLSearchParams(init?.body ?? ''));
    return {
      ok: a.status < 300,
      status: a.status,
      text: async () => a.body,
      arrayBuffer: async () => new TextEncoder().encode(a.body).buffer as ArrayBuffer,
    };
  };
}

/** The same as a server on localhost; its answers follow the fields above as they are at that moment. */
export async function startPretendGoogle(
  port = 0,
): Promise<PretendGoogle & { env: Record<string, string>; close(): Promise<void> }> {
  const google = new PretendGoogle();
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', google.base);
    const say = (status: number, body: string, headers: Record<string, string> = {}) =>
      res.writeHead(status, { 'cache-control': 'no-store', ...headers }).end(body);
    if (req.method === 'GET' && url.pathname === '/auth') {
      try {
        say(302, '', { location: google.agree(url.href) });
      } catch (e) {
        say(400, `Error 400: ${(e as Error).message}`, { 'content-type': 'text/plain' });
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/token') {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        if (google.trouble.down) return void res.destroy();
        const answer = () => {
          const a = google.token(new URLSearchParams(body));
          say(a.status, a.body, { 'content-type': 'application/json' });
        };
        if (google.trouble.slowMs) setTimeout(answer, google.trouble.slowMs).unref();
        else answer();
      });
      return;
    }
    say(404, 'not here');
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  google.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return Object.assign(google, {
    env: {
      ORDO_GOOGLE_CLIENT_ID: google.clientId,
      ORDO_GOOGLE_CLIENT_SECRET: google.clientSecret,
      ORDO_GOOGLE_TEST_URL: google.base,
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
}
