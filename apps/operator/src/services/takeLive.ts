import { decksOf, type Plan, type PlanItem } from '@ordo/domain';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { flushPlan, updatePlanDraft } from '../state/planOutbox.ts';
import { toast } from '../state/toasts.ts';
import { controller } from './controller.ts';

/*
 * Something new in the service that runs (design/42 step 7): it goes into the plan, as before a service, and into the
 * service. What is on the screens stays until the next GO.
 */

const running = (): Plan | undefined => {
  const { state } = useLive.getState();
  return state.mode === 'live' ? state.resolved?.plan : undefined;
};

/** The plan as it is stored takes the change too; the service gets it whether that worked or not. */
async function inPlan(id: string, change: (items: PlanItem[]) => PlanItem[]): Promise<void> {
  const stored = useLibrary.getState().data.plans.find((p) => p.id === id);
  if (!stored) return;
  updatePlanDraft(stored, (p) => ({ ...p, items: change(p.items) }));
  if (!(await flushPlan(id))) toast('It is in this service, but not in the saved plan.', 'warn', 8000);
}

function insertedAfter(items: PlanItem[], after: string | undefined, added: PlanItem[]) {
  const at = after === undefined ? -1 : items.findIndex((it) => it.id === after);
  const i = after !== undefined && at < 0 ? items.length : at + 1;
  return [...items.slice(0, i), ...added, ...items.slice(i)];
}

/** `added` after the item `after`, or first. */
export async function addToService(added: PlanItem[], after: string | undefined): Promise<void> {
  const plan = running();
  if (!plan || !added.length) return;
  await inPlan(plan.id, (items) => insertedAfter(items, after, added));
  controller()?.take({
    items: added.map((item, i) => {
      const before = i ? added[i - 1]!.id : after;
      return { item, ...(before === undefined ? {} : { after: before }) };
    }),
  });
}

/** Another deck in the place of `item`'s, from the next GO on. What was arranged and hidden was of the old one. */
export async function replaceInService(item: PlanItem, by: PlanItem): Promise<void> {
  const plan = running();
  if (!plan || item.kind !== 'presentation' || by.kind !== 'presentation') return;
  const { sections: _s, hiddenSlides: _h, arrangementId: _a, ...kept } = item;
  const next: PlanItem = {
    ...kept,
    presentationId: by.presentationId,
    ...(by.arrangementId ? { arrangementId: by.arrangementId } : {}),
  };
  await inPlan(plan.id, (items) => items.map((it) => (it.id === item.id ? next : it)));
  controller()?.take({ items: [{ item: next }] });
}

/** The decks of `item` that were saved again since the service has them. */
export function newerDecks(
  item: PlanItem,
  has: (id: string) => { rev: number } | undefined,
  library: ReadonlyMap<string, { rev: number }>,
): string[] {
  const ids = decksOf(item).map((d) => d.presentationId);
  return [...new Set(ids)].filter((id) => {
    const rev = library.get(id)?.rev;
    const now = has(id)?.rev;
    return rev !== undefined && now !== undefined && rev > now;
  });
}

/** The service shows these decks as the library has them now, from the next GO on. */
export const takeNewer = (decks: string[]): void => controller()?.take({ decks });
