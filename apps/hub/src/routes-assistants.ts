/**
 * Assistants such as Claude (design/52): their sign-in (OAuth 2.1 with PKCE, as MCP asks for), the tools, and what people and admins
 * see of them. Library process. Off until an admin turns it on, and only on a hub with accounts.
 *
 * An assistant's key is looked at here and nowhere else: it is no `Principal`, so every other route sees nobody.
 */
import {
  API_PREFIX,
  AssistantAnswer,
  type AssistantAnswerRes,
  type AssistantAsk,
  type AssistantError,
  type AssistantPictureRes,
  ASSISTANT_ROUTES as R,
  type AssistantRow,
  AssistantSettings,
  type AssistantSettingsRes,
} from '@ordo/protocol';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { logAccess } from './accesslog.ts';
import { Makers, mayReturnTo } from './assistants/makers.ts';
import { SongBooks } from './assistants/source.ts';
import { PICTURE_MAX } from './assistants/decks/pictures.ts';
import { Workshop } from './assistants/decks/workshop.ts';
import { Assistants, type Grant } from './assistants/store.ts';
import { assistantServer } from './assistants/tools.ts';
import { badRequest, forbidden, gone, HttpError, notFound } from './errors.ts';
import { appOrigin, appPage, atAppHost } from './google.ts';
import { venueTimeZone } from './hub.ts';
import { type LibraryApiCtx, params, routeFn } from './routeKit.ts';
import { isSecret, newSecret, sha256 } from './secrets.ts';
import { validate } from './validate.ts';

/** What an assistant may do, by the one word OAuth has for it. */
const SCOPE = 'read';
/** How long somebody may look at the question, and the assistant may take to fetch its keys after the yes. */
const ASK_MS = 10 * 60_000;
const CODE_MS = 60_000;
const ASKS_MAX = 200;
/** What one assistant may ask of the tools in a minute. */
const CALLS = 90;
const BODY_LIMIT = 32 * 1024;
/** What the front door reads of a call of a tool (proxy.ts): a few drawn slides. */
const TOOL_BODY_LIMIT = 512 * 1024;

const Plain = z.string().max(2000);
const AuthorizeQuery = z.object({
  client_id: Plain,
  redirect_uri: Plain,
  response_type: Plain.optional(),
  code_challenge: z.string().max(200).optional(),
  code_challenge_method: Plain.optional(),
  state: Plain.optional(),
  resource: Plain.optional(),
});
const TokenBody = z.object({
  grant_type: Plain,
  client_id: Plain,
  code: Plain.optional(),
  code_verifier: z.string().max(200).optional(),
  redirect_uri: Plain.optional(),
  refresh_token: Plain.optional(),
  resource: Plain.optional(),
});
const RevokeBody = z.object({ token: Plain, client_id: Plain });

type Asked = {
  client: string;
  name: string;
  maker: string;
  returnsTo: string;
  challenge: string;
  audience: string;
  /** The hub's own address as it was asked at: the answer names it again. */
  issuer: string;
  state?: string;
  until: number;
};
type Code = Omit<Asked, 'state'> & { person: string };

/** An error as OAuth words it. */
class OAuthError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function registerAssistantRoutes(app: FastifyInstance, ctx: LibraryApiCtx): void {
  const { lib, cfg, log } = ctx;
  const store = new Assistants(lib.db, Date.now, !!cfg.assistantDecks);
  const makers = new Makers(cfg.fetch);
  const books = new SongBooks(lib, () => venueTimeZone(lib.getSetting('general').timeZone, cfg.timeZone));
  const route = routeFn(app, { paced: true });
  /** Work on decks is on trial: only where whoever runs the hub turned it on. */
  const shop = cfg.assistantDecks ? new Workshop(ctx, (id) => on() && store.onDecks(id)) : undefined;
  if (shop) app.addHook('onClose', () => shop.painter.close());
  const asks = new Map<string, Asked>();
  const codes = new Map<string, Code>();
  const calls = new Map<string, number[]>();

  const on = () => cfg.accounts.on && store.settings().enabled;
  const mustBeOn = () => {
    if (!on()) throw notFound('Assistants');
  };
  const origin = (req: FastifyRequest) => appOrigin(cfg, 'booth', req.host);
  const address = (req: FastifyRequest) => `${origin(req)}${API_PREFIX}${R.mcp}`;
  const fresh = <T extends { until: number }>(m: Map<string, T>) => {
    const now = Date.now();
    for (const [k, v] of m) if (v.until < now) m.delete(k);
    return m;
  };
  const person = (req: FastifyRequest): string => {
    const p = req.principal;
    if (p?.kind !== 'session' || !p.person) throw forbidden('Sign in with your own account for this.');
    return p.person.id;
  };

  // ---------------- what an assistant reads first ----------------
  const plain = (url: string, answer: (req: FastifyRequest) => object) =>
    app.route({
      method: 'GET',
      url,
      config: { access: 'public', cap: 'view', guard: 'none' },
      handler: async (req, reply) => {
        mustBeOn();
        return reply.header('cache-control', 'no-store').send(answer(req));
      },
    });
  const resource = (req: FastifyRequest) => ({
    resource: address(req),
    authorization_servers: [origin(req)],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'ordo',
  });
  plain(`/.well-known/oauth-protected-resource${API_PREFIX}${R.mcp}`, resource);
  plain('/.well-known/oauth-protected-resource', resource);
  plain('/.well-known/oauth-authorization-server', (req) => ({
    issuer: origin(req),
    authorization_endpoint: `${origin(req)}${API_PREFIX}${R.authorize}`,
    token_endpoint: `${origin(req)}${API_PREFIX}${R.token}`,
    revocation_endpoint: `${origin(req)}${API_PREFIX}${R.revoke}`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: [SCOPE],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  }));

  // ---------------- the sign-in ----------------
  const back = (a: Pick<Asked, 'returnsTo' | 'state' | 'issuer'>, say: Record<string, string>) => {
    const u = new URL(a.returnsTo);
    for (const [k, v] of Object.entries({ ...say, iss: a.issuer })) u.searchParams.set(k, v);
    if (a.state !== undefined) u.searchParams.set('state', a.state);
    return u.href;
  };
  route('GET', R.authorize, 'public', 'view', 'none', async (req, reply) => {
    if (req.method === 'HEAD') return reply.code(204).send();
    reply.header('cache-control', 'no-store');
    const page = (what: string) =>
      reply.redirect(`${appPage(cfg, 'booth', req.host)}#/assistant/${what}`, 302);
    const no = (e: AssistantError) => page(e);
    if (!on() || !atAppHost(cfg, 'booth', req.host)) return no('off');
    const q = AuthorizeQuery.safeParse(req.query).data;
    if (!q) return no('bad-request');
    // Until the assistant and the way back to it are known, nobody is sent anywhere but to ordo's own page.
    const a = await makers.read(q.client_id);
    if (a === 'busy') return no('busy');
    if (!a || !mayReturnTo(a, q.redirect_uri)) {
      log.warn(
        { client: q.client_id.slice(0, 200), ip: req.ip },
        'an assistant that ordo does not know was refused',
      );
      return no('unknown-assistant');
    }
    const to = {
      returnsTo: q.redirect_uri,
      issuer: origin(req),
      ...(q.state === undefined ? {} : { state: q.state }),
    };
    const refuse = (error: string) => reply.redirect(back(to, { error }), 302);
    if (q.response_type !== 'code') return refuse('unsupported_response_type');
    if (q.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(q.code_challenge ?? ''))
      return refuse('invalid_request');
    if (q.resource !== undefined && q.resource !== address(req)) return refuse('invalid_target');
    if (fresh(asks).size >= ASKS_MAX) return no('busy');
    const id = newSecret(18);
    asks.set(id, {
      ...to,
      client: a.id,
      name: a.name,
      maker: a.maker,
      challenge: q.code_challenge!,
      audience: address(req),
      until: Date.now() + ASK_MS,
    });
    return page(id);
  });

  const asked = (req: FastifyRequest): Asked => {
    mustBeOn();
    const a = fresh(asks).get(params(req).id!);
    if (!a) throw gone('question');
    return a;
  };
  route('GET', `${R.asks}/:id`, 'person', 'view', 'none', async (req): Promise<AssistantAsk> => {
    const a = asked(req);
    const o = store.offers(person(req));
    return {
      name: a.name,
      maker: a.maker,
      returnsTo: new URL(a.returnsTo).hostname,
      lyrics: store.settings().lyrics,
      ...(o?.songs ? { songs: true as const } : {}),
      ...(o?.decks ? { decks: true as const } : {}),
    };
  });
  route('POST', `${R.asks}/:id`, 'person', 'view', 'none', async (req): Promise<AssistantAnswerRes> => {
    const who = person(req);
    const { allow } = validate(AssistantAnswer, req.body);
    const a = asked(req);
    if (allow && !store.mayLetIn(who))
      throw forbidden(
        shop
          ? 'There is nothing an assistant could do for you: your account opens neither Booth nor Decks. Ask an admin.'
          : 'What assistants read is in Booth, and your account does not open Booth. Ask an admin.',
      );
    asks.delete(params(req).id!);
    if (!allow) return { to: back(a, { error: 'access_denied' }) };
    const code = newSecret();
    const { state: _s, ...kept } = a;
    fresh(codes).set(sha256(code), { ...kept, person: who, until: Date.now() + CODE_MS });
    return { to: back(a, { code }) };
  });

  // OAuth sends forms. Only these two routes read them, so that a form on somebody's page can reach no other.
  app.register(async (forms) => {
    forms.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: BODY_LIMIT },
      (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body)))),
    );
    const form = (url: string, answer: (req: FastifyRequest, reply: FastifyReply) => object) =>
      routeFn(forms, { paced: true })(
        'POST',
        url,
        'public',
        'view',
        'link',
        async (req, reply) => {
          reply.header('cache-control', 'no-store');
          try {
            if (!on()) throw new OAuthError('invalid_client', 'Assistants are turned off', 401);
            return answer(req, reply);
          } catch (e) {
            if (!(e instanceof OAuthError)) throw e;
            return reply.code(e.status).send({ error: e.code, error_description: e.message });
          }
        },
        { bodyLimit: BODY_LIMIT },
      );
    const read = <T>(schema: z.ZodType<T>, body: unknown): T => {
      const r = schema.safeParse(body);
      if (!r.success) throw new OAuthError('invalid_request', 'Something is missing or too long');
      return r.data;
    };
    form(R.token, (req) => {
      const b = read(TokenBody, req.body);
      const answer = (k: { access: string; renew: string; seconds: number }) => ({
        access_token: k.access,
        token_type: 'Bearer',
        expires_in: k.seconds,
        refresh_token: k.renew,
        scope: SCOPE,
      });
      if (b.grant_type === 'refresh_token') {
        const k = b.refresh_token && store.renew(b.refresh_token, b.client_id, b.resource);
        if (!k) throw new OAuthError('invalid_grant', 'Sign in to ordo again');
        return answer(k);
      }
      if (b.grant_type !== 'authorization_code')
        throw new OAuthError('unsupported_grant_type', 'Only a code or a renewal');
      // Once, whatever comes of it.
      const hash = sha256(b.code ?? '');
      const c = fresh(codes).get(hash);
      codes.delete(hash);
      const proof = createHash('sha256')
        .update(b.code_verifier ?? '')
        .digest('base64url');
      if (
        !c ||
        c.client !== b.client_id ||
        c.returnsTo !== b.redirect_uri ||
        (b.resource !== undefined && b.resource !== c.audience) ||
        !isSecret(proof, createHash('sha256').update(c.challenge).digest()) ||
        !store.mayLetIn(c.person)
      )
        throw new OAuthError('invalid_grant', 'This code is not valid. Sign in to ordo again');
      const keys = store.letIn({
        person: c.person,
        client: c.client,
        name: c.name,
        audience: c.audience,
        decks: !!store.offers(c.person)?.decks,
      });
      const name = (lib.db.prepare(`SELECT name FROM users WHERE id = ?`).get(c.person) as { name: string })
        .name;
      logAccess(lib.db, { who: { id: c.person, name }, what: 'assistant_in', about: c.name, ip: req.ip });
      return answer(keys);
    });
    form(R.revoke, (req) => {
      const b = read(RevokeBody, req.body);
      store.revoke(b.token, b.client_id);
      return {};
    });
  });

  // ---------------- the tools ----------------
  const handler = (grant: Grant, host: string) =>
    createMcpHandler(
      () =>
        assistantServer({
          lyrics: store.settings().lyrics,
          songs: grant.songs,
          book: () => books.read(),
          ...(shop && grant.decks ? { decks: { shop, grant, host } } : {}),
          used: (tool, chars, ms) => log.info({ tool, chars, ms }, 'an assistant read'),
        }),
      {
        responseMode: 'json',
        maxSubscriptions: 0,
        logger: {},
        onerror: (e) => log.warn({ err: e.message }, 'an assistant’s request failed'),
      },
    );
  // GET and DELETE are of the older protocol's sessions, which ordo has none of: said so, as the protocol asks.
  for (const method of ['GET', 'POST', 'DELETE'] as const)
    route(
      method,
      R.mcp,
      'public',
      'view',
      'link',
      async (req, reply) => {
        mustBeOn();
        reply.header('cache-control', 'no-store');
        const key = /^Bearer ([\w-]{20,200})$/i.exec(req.headers.authorization ?? '')?.[1];
        const grant = key && atAppHost(cfg, 'booth', req.host) ? store.use(key, address(req)) : undefined;
        if (!grant) {
          const where = `${origin(req)}/.well-known/oauth-protected-resource${API_PREFIX}${R.mcp}`;
          reply.header(
            'www-authenticate',
            `Bearer ${key ? 'error="invalid_token", ' : ''}resource_metadata="${where}", scope="${SCOPE}"`,
          );
          throw new HttpError(401, 'unauthorized', 'Sign in to ordo for this.');
        }
        if (req.method !== 'POST') return reply.header('allow', 'POST').code(405).send();
        const now = Date.now();
        const recent = (calls.get(grant.id) ?? []).filter((t) => now - t < 60_000);
        if (recent.length >= CALLS)
          throw new HttpError(429, 'too_many_requests', 'Too many requests. Try again in a minute.', {
            retryAfterS: 60,
          });
        if (calls.size > 500) calls.clear();
        calls.set(grant.id, [...recent, now]);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers))
          if (k === 'accept' || k === 'content-type' || k.startsWith('mcp-')) headers.set(k, String(v));
        const res = await handler(grant, req.host).fetch(
          new Request(address(req), { method: 'POST', headers, body: '{}' }),
          {
            parsedBody: req.body,
          },
        );
        for (const name of ['content-type', 'mcp-protocol-version']) {
          const v = res.headers.get(name);
          if (v) reply.header(name, v);
        }
        const text = await res.text();
        return reply.code(res.status).send(text || undefined);
      },
      { bodyLimit: TOOL_BODY_LIMIT },
    );

  // ---------------- pictures for slides ----------------
  // Whoever has the link sends them, with no sign-in. Any type of body, as the file says itself what it is; only here.
  if (shop)
    app.register(async (files) => {
      files.addContentTypeParser('*', (_req, body, done) => done(null, body));
      routeFn(files, { paced: true })(
        'PUT',
        `${R.pictures}/:key`,
        'public',
        'view',
        'link',
        async (req, reply): Promise<AssistantPictureRes> => {
          mustBeOn();
          reply.header('cache-control', 'no-store');
          const { name } = req.query as { name?: unknown };
          const body = req.body as Readable | undefined;
          if (typeof body?.pipe !== 'function') throw badRequest('There is no picture in this request.');
          const m = await shop.pictures.add(
            params(req).key!,
            typeof name === 'string' ? name.slice(0, 300) : '',
            Number(req.headers['content-length']) || 0,
            body,
          );
          return {
            id: m.id,
            name: m.name,
            ...(m.width && m.height ? { width: m.width, height: m.height } : {}),
          };
        },
        { bodyLimit: PICTURE_MAX },
      );
    });

  // ---------------- for people and admins ----------------
  const settings = (req: FastifyRequest): AssistantSettingsRes => ({
    ...store.settings(),
    address: address(req),
  });
  const mustHaveAccounts = () => {
    if (!cfg.accounts.on) throw new HttpError(404, 'accounts_off', 'This hub has no accounts, only PINs.');
  };
  route('GET', R.settings, 'admin', 'full', 'none', async (req) => {
    mustHaveAccounts();
    return settings(req);
  });
  route('PUT', R.settings, 'admin', 'full', 'none', async (req) => {
    mustHaveAccounts();
    const s = validate(AssistantSettings, req.body);
    store.save(s);
    logAccess(lib.db, {
      by: req.principal,
      ip: req.ip,
      what: 'assistants',
      about: s.enabled ? `on, ${s.lyrics ? 'with' : 'without'} the words of songs` : 'off',
    });
    return settings(req);
  });
  const isAdmin = (req: FastifyRequest) =>
    req.principal?.kind === 'session' && req.principal.person?.admin === true;
  route('GET', R.list, 'person', 'view', 'none', async (req): Promise<AssistantRow[]> => {
    const all = (req.query as { all?: string }).all === '1';
    if (all && !isAdmin(req)) throw forbidden();
    return store.list(all ? undefined : person(req));
  });
  route('DELETE', `${R.list}/:id`, 'person', 'view', 'none', async (req, reply) => {
    const ended = store.endOne(params(req).id!, isAdmin(req) ? undefined : person(req));
    if (!ended) throw notFound('This assistant');
    logAccess(lib.db, {
      by: req.principal,
      ip: req.ip,
      what: 'assistant_out',
      about: `${ended.name}, for ${ended.who}`,
    });
    return reply.code(204).send();
  });
}
