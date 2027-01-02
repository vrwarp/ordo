/** Plans, their folders and versions, and past services. Library process. */
import { LiveFixes, newId, Plan, copiedPlan } from '@ordo/domain';
import { HeldService, type LeftOutRes, type PlanRestoreRes, type ServiceFixesRes } from '@ordo/protocol';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { planRefusal } from './capfields.ts';
import { writeTx } from './db.ts';
import { badRequest, conflict, gone, notFound } from './errors.ts';
import { FolderSchema } from './library.ts';
import { checkPlan, planCheck, savedByName, itemStillThere } from './enforce.ts';
import { pastService, pastServices, planOfService } from './pastservices.ts';
import { nameOf as personOf, whoOf } from './liveaside.ts';
import { namedIn, writeServiceCopy } from './services.ts';
import { saveLiveFixes } from './livefixes.ts';
import { validate } from './validate.ts';
import type { LibraryKit } from './libraryKit.ts';
import { Meta, params, refuseFields, roomFor, routeFn, type LibraryApiCtx } from './routeKit.ts';

const PlanBody = Plan.strict();
const PlanCopyBody = Plan.pick({ name: true, serviceDate: true, serviceTime: true }).strict();
const PlanFolderBody = FolderSchema.extend(Meta)
  .extend({ name: z.string().trim().min(1).max(200) })
  .strict()
  .transform(({ createdAt: _c, updatedAt: _u, ...f }) => f);

export function registerPlanRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib, cfg } = hub;
  const route = routeFn(app, { paced: true });
  const { askedOf, by, taken, changeOf, takenBefore, atLeast, fromTrash, drafts, trash, room } = kit;

  // plans
  route('GET', '/services/:id/left-out', 'operate', 'full', 'booth', async (req): Promise<LeftOutRes> => {
    const r = await lib.services.ended(params(req).id!, 8000);
    if (!r) throw notFound('This service');
    return { done: r.endedAt !== undefined, leftOut: r.leftOut };
  });
  route('GET', '/plans', 'edit', 'view', 'booth', async () => lib.plans.list());
  route('GET', '/plans/:id', 'edit', 'view', 'booth', async (req) => lib.plans.must(params(req).id!));
  // The items Go live will leave out, and why: Booth is not told of a deck that is taken out of it (design/34 §4.4).
  route('GET', '/plans/:id/check', 'edit', 'view', 'booth', async (req) =>
    planCheck(lib, req.viewer, lib.plans.must(params(req).id!), drafts),
  );
  route('POST', '/plans', 'edit', 'light', 'filtered', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const p = validate(PlanBody, { ...body, id: body.id || newId(), rev: 1 });
    const again = takenBefore(req, 'plan');
    if (again) return lib.plans.must(again);
    const back = fromTrash(req, 'plan', p.id);
    if (!back && lib.plans.get(p.id)) throw conflict('This plan already exists');
    refuseFields(req, () => planRefusal(undefined, p));
    checkPlan(lib, req.viewer, p);
    const saved = writeTx(lib.db, () => {
      const made = back
        ? lib.plans.update(p.id, p, undefined, by(req), atLeast(req))
        : lib.plans.insert(p, by(req), atLeast(req));
      taken.add('plan', changeOf(req), made.id);
      return made;
    });
    lib.emit([{ kind: 'plan', id: saved.id, rev: saved.rev, entity: saved }]);
    return reply.code(201).send(saved);
  });
  route('PUT', '/plans/:id', 'edit', 'light', 'filtered', async (req) => {
    const id = params(req).id!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.rev !== 'number') throw badRequest('rev is required');
    const next = validate(PlanBody, { ...body, id });
    const { rev } = body;
    if (takenBefore(req, 'plan') === id) return lib.plans.must(id);
    askedOf(req, lib.plans.rev(id), 'This plan');
    refuseFields(req, () => {
      const stored = lib.plans.get(id);
      return stored && stored.rev === body.rev ? planRefusal(stored, next) : undefined;
    });
    checkPlan(lib, req.viewer, next);
    const saved = writeTx(lib.db, () => {
      const made = lib.plans.update(id, next, rev, by(req), atLeast(req));
      taken.add('plan', changeOf(req), id);
      return made;
    });
    lib.emit([{ kind: 'plan', id, rev: saved.rev, entity: saved }]);
    return saved;
  });
  route('GET', '/plans/:id/revisions', 'edit', 'light', 'booth', async (req) => {
    const id = params(req).id!;
    lib.plans.mustExist(id);
    return savedByName(req.viewer, lib.planHistory.list(id));
  });
  route('GET', '/plans/:id/revisions/:rev', 'edit', 'light', 'booth', async (req) => {
    const id = params(req).id!;
    lib.plans.mustExist(id);
    return lib.planHistory.revision(id, Number(params(req).rev));
  });
  // The version goes back without the items whose deck or file is not there any more: Go live would stop at them.
  route('POST', '/plans/:id/restore/:rev', 'edit', 'light', 'filtered', async (req) => {
    const id = params(req).id!;
    const { saved, leftOut } = writeTx(lib.db, () => {
      const cur = lib.plans.must(id);
      const old = lib.planHistory.revision(id, Number(params(req).rev));
      const back = old.items.map((it) => itemStillThere(lib, it, cur));
      const items = back.flatMap((x) => (x.item ? [x.item] : []));
      const next = { ...old, items };
      refuseFields(req, () => planRefusal(cur, next));
      checkPlan(lib, req.viewer, next);
      lib.planHistory.close(id);
      const saved = lib.plans.update(id, next, cur.rev, by(req));
      lib.planHistory.close(id);
      return { saved, leftOut: back.reduce((n, x) => n + x.gone, 0) };
    });
    lib.emit([{ kind: 'plan', id, rev: saved.rev, entity: saved }]);
    return { plan: saved, leftOut } satisfies PlanRestoreRes;
  });
  // A service that ended on the operator's PC while the hub was away: what was changed in it. The hub does this itself for
  // the services it runs (`LiveService.keepFixes`).
  route('POST', '/service-fixes', 'operate', 'full', 'booth', async (req) => {
    const fixes = validate(LiveFixes, req.body);
    const { left = [] } = await saveLiveFixes(hub, {
      fixes,
      viewer: req.viewer,
      savedBy: by(req),
      ...(fixes.service ? { service: fixes.service } : {}),
    });
    return { left } satisfies ServiceFixesRes;
  });
  /** How long the end of a service that this hub took part in may take to be told. */
  const HELD_END_MS = 5000;
  // The services this hub ran (design/39 step 3).
  route('GET', '/services', 'edit', 'full', 'booth', async () => pastServices(lib));
  // One that a computer ran by itself, once it is back: what the hub keeps of its own.
  route('POST', '/services', 'operate', 'full', 'booth', async (req, reply) => {
    await room(req);
    const { id, startedAt, endedAt, copy } = validate(HeldService, req.body);
    // Its end may still be on its way here from the screens' side.
    const now = await lib.services.ended(id, HELD_END_MS);
    if (now && now.endedAt === undefined) return reply.code(204).send();
    const json = JSON.stringify(copy);
    const { files, decks } = namedIn(copy, json);
    lib.services.held(
      {
        t: 'start',
        id,
        room: roomFor(lib, req.raw),
        at: startedAt,
        by: personOf(whoOf(req.principal, req.ip)),
        plan: { id: copy.plan.id, rev: copy.plan.rev, name: copy.plan.name.slice(0, 500) },
        decks,
        files: files.filter((h) => !!lib.files.getFile(h)),
      },
      Math.min(Math.max(startedAt, endedAt), Date.now()),
    );
    await writeServiceCopy(cfg.dataDir, id, Buffer.from(json));
    return reply.code(204).send();
  });
  route('GET', '/services/:id', 'edit', 'full', 'booth', async (req) =>
    pastService(lib, cfg.dataDir, params(req).id!),
  );
  route('POST', '/services/:id/plan', 'edit', 'full', 'booth', async (req, reply) => {
    const id = params(req).id!;
    const { asItWas } = validate(z.object({ asItWas: z.boolean() }).strict(), req.body);
    const copy = await pastService(lib, cfg.dataDir, id);
    const made = planOfService(lib, copy, {
      startedAt: lib.services.get(id)!.startedAt,
      asItWas,
      by: by(req),
      check: (p) => checkPlan(lib, req.viewer, p),
    });
    return reply.code(201).send(made);
  });
  // The same items for another day. The hub copies them, so a phone, which may not make a timer or an action, can too.
  route('POST', '/plans/:id/copy', 'edit', 'light', 'filtered', async (req, reply) => {
    const to = validate(PlanCopyBody, req.body ?? {});
    const p = copiedPlan(lib.plans.must(params(req).id!), to);
    checkPlan(lib, req.viewer, p);
    const saved = lib.plans.insert(p, by(req));
    lib.emit([{ kind: 'plan', id: saved.id, rev: saved.rev, entity: saved }]);
    return reply.code(201).send(saved);
  });
  route('DELETE', '/plans/:id', 'edit', 'full', 'booth', async (req, reply) => {
    const id = params(req).id!;
    if (!lib.plans.has(id)) throw gone('plan');
    trash.put(req, 'plan', id);
    return reply.code(204).send();
  });

  // The folders plans are in (design/40 §7). Not from a phone, which only looks.
  route('GET', '/plan-folders', 'edit', 'view', 'booth', async () => lib.planFolders.list());
  route('POST', '/plan-folders', 'edit', 'full', 'booth', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { rev: _r, ...f } = validate(PlanFolderBody, { ...body, id: body.id || newId() });
    return reply.code(201).send(lib.filing.create(f));
  });
  route('PUT', '/plan-folders/:id', 'edit', 'full', 'booth', async (req) => {
    const id = params(req).id!;
    const { rev, ...f } = validate(PlanFolderBody, { ...((req.body ?? {}) as object), id });
    return lib.filing.update(id, f, rev);
  });
  route('DELETE', '/plan-folders/:id', 'edit', 'full', 'booth', async (req, reply) => {
    lib.filing.remove(params(req).id!);
    return reply.code(204).send();
  });
  route('PUT', '/plans/:id/folder', 'edit', 'full', 'booth', async (req) => {
    const { folderId } = validate(
      z.object({ folderId: z.string().min(1).max(200).nullable() }).strict(),
      req.body,
    );
    return lib.filing.file(params(req).id!, folderId ?? undefined);
  });
}
