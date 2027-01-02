/** Plans. */
import { newId, type Plan, Plan as PlanSchema } from '@ordo/domain';
import { fail, json, noContent, nowIso, save, type LibraryAsk, type Res, upsert } from './env.ts';

/** Plans. */
export async function answerPlans({ m, seg, req, l }: LibraryAsk): Promise<Res | undefined> {
  if (seg[0] === 'plans') {
    if (m === 'GET' && !seg[1]) return json(l.plans);
    if (m === 'GET') {
      const p = l.plans.find((x) => x.id === seg[1]);
      return p ? json(p) : fail(404, 'not_found', 'No such plan');
    }
    if (m === 'POST' || m === 'PUT') {
      const body = (await req.json()) as Plan;
      const id = seg[1] ?? body.id ?? newId();
      const prev = l.plans.find((x) => x.id === id);
      if (seg[2] === 'folder') {
        const { folderId } = body as { folderId?: string | null };
        if (!prev) return fail(404, 'not_found', 'No such plan');
        if (folderId && !l.planFolders?.some((f) => f.id === folderId))
          return fail(404, 'not_found', 'No such folder');
        const filed = { ...prev, folderId: folderId ?? undefined };
        await save({ ...l, plans: upsert(l.plans, filed) });
        return json(filed);
      }
      // Where it is filed is not a part of what is saved, as on the hub.
      const p = PlanSchema.parse({
        ...body,
        folderId: prev?.folderId,
        id,
        rev: (prev?.rev ?? 0) + 1,
        updatedAt: nowIso(),
      });
      await save({ ...l, plans: upsert(l.plans, p) });
      return json(p, m === 'POST' ? 201 : 200);
    }
    if (m === 'DELETE' && seg[1]) {
      if (!l.plans.some((x) => x.id === seg[1])) return fail(404, 'not_found', 'No such plan');
      await save({ ...l, plans: l.plans.filter((x) => x.id !== seg[1]) });
      return noContent();
    }
  }
  return undefined;
}
