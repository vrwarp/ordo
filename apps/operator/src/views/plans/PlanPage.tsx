import {
  actionsOf,
  applyPlanOp,
  servicePartsOf,
  newId,
  type Plan,
  type PlanItem,
  type PlanOp,
  type Presentation,
  undoPlanOp,
  entriesOf,
  type LoopItem,
  withoutBackdrops,
} from '@ordo/domain';
import { entryItem } from '../../lib/loops.ts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { DialogHost } from '../../components/DialogHost.tsx';
import { Icon } from '../../components/Icons.tsx';
import { DragHandle, useSortable } from '../../components/Sortable.tsx';
import { useLivePlanId, useMediaLookup, usePresentationLookup } from '../../hooks.ts';
import { formatDate } from '../../i18n/index.ts';
import { planFindings } from '../../lib/planFindings.ts';
import { beginsWithin, findingWords, LATE_MS, NEAR_MS, toCheck } from '../../lib/planWords.ts';
import { useTriggerNames } from '../../components/PartFields.tsx';
import { actionWords, partOf, partWords } from '../../lib/triggers.ts';
import { itemNumbers, itemSubtitle, itemTitle, serviceItemCount } from '../../lib/planItems.ts';
import { itemCountLabel } from '../../lib/plans.ts';
import { routeHash } from '../../lib/route.ts';
import { lateLines, waitingLines } from '../../lib/waitingDrafts.ts';
import { chunk } from '../../pages.ts';
import { stillHash, tileHash, useThumb } from '../../services/thumbs.ts';
import { fileUrl } from '@ordo/client';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { useLateChanges, useMissingDecks, useWaitingDrafts } from '../../state/planCheck.ts';
import { discardPlanDraft, flushPlan, updatePlanDraft, usePlanOutbox } from '../../state/planOutbox.ts';
import { looksOnly, useSession } from '../../state/session.ts';
import { takeUpPlan } from '../../state/draftsHere.ts';
import { toast } from '../../state/toasts.ts';
import { KeepOffline } from './KeepOffline.tsx';
import './plans.css';

// Not React.lazy: one that cannot be loaded, as the hub is away, would take the page with it (design/28 §17).
const SHEETS = chunk('./PlanSheets.tsx', () => import('./PlanSheets.tsx').then((m) => m.default));
const HISTORY = chunk('../../components/PlanHistory.tsx', () =>
  import('../../components/PlanHistory.tsx').then((m) => m.default),
);
const LOOP = chunk('./MobileCreateSheets.tsx', () =>
  import('./MobileCreateSheets.tsx').then((m) => m.LoopManagerSheet),
);

/** What is open over the plan; an item's sheets carry its id. */
export type PlanSheet =
  | { k: 'plan' | 'add' | 'history' | 'copy' }
  | { k: 'item' | 'order' | 'hide' | 'background' | 'loop'; itemId: string };

/** How long the line with Undo stays; every change is in the version history after that. */
const UNDO_MS = 10_000;

/**
 * A plan on a phone (design/28 §2.3, §2.8): its items with what is not ready, and Edit, which shows what moves, changes and
 * removes them. Each change is one step (`PlanOp`), saved at once as on a computer: state/planOutbox.ts puts it
 * together with what somebody else changed meanwhile.
 */
export default function PlanPage({ plan: saved }: { plan: Plan }) {
  const { id } = saved;
  const entry = usePlanOutbox((s) => s.entries[id]);
  const plan = entry?.draft ?? saved;
  const presentation = usePresentationLookup();
  const media = useMediaLookup();
  const missing = useMissingDecks(id);
  const presentations = useLibrary((s) => s.data.presentations);
  const fonts = useLibrary((s) => s.data.fonts);
  const music = useLibrary((s) => s.data.settings.music);
  const parts = useLibrary((s) => s.data.settings.serviceParts);
  const { presets, looks } = useTriggerNames();
  const zone = useLibrary((s) => s.data.settings.general.timeZone);
  const live = useLivePlanId() === id;
  const connected = useLive((s) => s.hubConnected);
  const reads = useSession(looksOnly);
  const waiting = waitingLines(plan, presentations, useWaitingDrafts(saved));
  const late = lateLines(plan, presentations, useLateChanges(id));
  const [wants, setWants] = useState(false);
  const [sheet, setSheet] = useState<PlanSheet>();
  const closeSheet = () => setSheet(undefined);
  const [undo, setUndo] = useState<{ text: string; op: PlanOp }>();
  const editing = wants && connected && !reads;
  const op = useMemo(() => ({ presentation, media, missing }), [presentation, media, missing]);
  const numbers = useMemo(() => itemNumbers(plan.items), [plan.items]);
  const found = useMemo(
    () =>
      planFindings(plan, {
        presentation,
        media,
        fonts,
        music,
        parts: servicePartsOf(parts),
        presets,
        looks,
      }),
    [plan, presentation, media, fonts, music, parts, presets, looks],
  );
  const person = useSession((s) => (s.me?.person ?? s.offlinePerson)?.id);
  useEffect(() => {
    if (!reads) void takeUpPlan(id, person);
  }, [id, person, reads]);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(undefined), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  const make = useCallback(
    (o: PlanOp, text?: string) => {
      const cur = usePlanOutbox.getState().entries[id]?.draft ?? saved;
      const back = undoPlanOp(cur, o);
      if (!back) return;
      updatePlanDraft(saved, (p) => applyPlanOp(p, o));
      setUndo(text ? { text, op: back } : undefined);
    },
    [id, saved],
  );
  const title = (it: PlanItem) => itemTitle(it, op);
  const move = (from: number, to: number) => {
    const it = plan.items[from];
    if (!it || to < 0 || to >= plan.items.length || to === from) return;
    const others = plan.items.filter((x) => x !== it);
    make({ k: 'move', itemId: it.id, after: others[to - 1]?.id ?? null }, `Moved “${title(it)}”.`);
  };
  const moveEntry = (loop: LoopItem, from: number, to: number) => {
    const order = loop.entries.map((e) => e.id);
    const [id] = order.splice(from, 1);
    if (!id || to < 0 || to > order.length || to === from) return;
    order.splice(to, 0, id);
    make({ k: 'entries', itemId: loop.id, order }, `Moved “${title(entryItem(loop.entries[from]!))}”.`);
  };
  const sort = useSortable({ group: 'plan', axis: 'y', disabled: !editing, onMove: move });

  const edit = async () => {
    const soon = beginsWithin(plan, zone, LATE_MS);
    if (
      soon &&
      !(await confirmDialog(
        'Change this plan?',
        `This service starts at ${plan.serviceTime}. The volunteer may already have checked these slides.`,
        'Change it anyway',
      ))
    )
      return;
    setWants(true);
  };
  const add = (p: Presentation) => {
    const item: PlanItem = { id: newId(), kind: 'presentation', presentationId: p.id };
    make({ k: 'add', item, after: plan.items.at(-1)?.id ?? null }, `Added “${p.title}” at the end.`);
    // Which of its orders is sung is asked where there is a choice.
    setSheet(p.kind === 'song' && p.arrangements.length > 1 ? { k: 'order', itemId: item.id } : undefined);
  };
  const background = (itemId: string, mediaId: string | undefined) => {
    const m = mediaId ? media(mediaId) : undefined;
    if (m && m.state !== 'ready' && beginsWithin(plan, zone, NEAR_MS)) {
      toast(
        `“${m.name}” is not ready yet, and the service starts soon. Choose one that is ready.`,
        'warn',
        8000,
      );
      return;
    }
    make({ k: 'background', itemId, mediaId });
  };

  const checks = toCheck(found) + waiting.length;
  const date = plan.serviceDate ? formatDate(plan.serviceDate) : 'No date';
  return (
    <div className="compact-body plan-page" data-compact-plan data-editing={editing || undefined}>
      <div className="plan-top">
        <p className="compact-note">
          {[date, plan.serviceTime, itemCountLabel(serviceItemCount(plan.items))].filter(Boolean).join(' · ')}
        </p>
        {!reads && connected && (
          <>
            <button
              type="button"
              className={editing ? 'primary' : ''}
              onClick={() => (editing ? setWants(false) : void edit())}
            >
              {editing ? 'Done' : 'Edit'}
            </button>
            <button
              type="button"
              aria-label="Plan settings"
              aria-haspopup="dialog"
              onClick={() => setSheet({ k: 'plan' })}
            >
              <Icon name="moreHorizontal" size={20} />
            </button>
          </>
        )}
      </div>
      {live && (
        <p className="plan-line" role="status" data-plan-live>
          This plan is on now. The service keeps the version it began with; what you change is for next time.
        </p>
      )}
      {!connected && !reads && (
        <p className="plan-line" role="status">
          A plan can be changed when ordo can be reached.
        </p>
      )}
      {entry?.status === 'error' && (
        <div className="plan-line bad" role="alert" data-plan-unsaved>
          <span>Not saved: {entry.error}</span>
          <button type="button" onClick={() => void flushPlan(id)}>
            Try again
          </button>
          <button type="button" onClick={() => discardPlanDraft(id)}>
            Discard
          </button>
        </div>
      )}
      {plan.items.length > 0 && (
        <section
          className={`plan-ready ${checks ? 'check' : 'ok'}`}
          data-plan-ready={checks}
          aria-label="Readiness"
        >
          <p>
            <span className={`dot sm ${checks ? 'amber' : 'green'}`} aria-hidden="true" />{' '}
            <b>{checks ? `${checks} to check` : 'Ready'}</b>
          </p>
          {(found.length > 0 || waiting.length > 0 || late.length > 0) && (
            <ul>
              {found.map((f, i) => {
                const at = plan.items.findIndex(
                  (it) => it.id === f.itemId || entriesOf(it).some((e) => e.id === f.itemId),
                );
                const it = plan.items[at]!;
                const words = findingWords(f, { media, missing });
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: an item may have several
                  <li key={i} data-finding={f.what} className={f.level === 'note' ? 'muted' : ''}>
                    {numbers[at]}. {f.what === 'deck_missing' ? words : `${title(it)}: ${words}`}
                  </li>
                );
              })}
              {waiting.map((w) => (
                <li key={w}>{w}</li>
              ))}
              {late.map((l) => (
                <li key={l} className="muted" data-late-change>
                  {l}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {!plan.items.length ? (
        <p className="compact-empty">No items yet.</p>
      ) : (
        <ol className="compact-list compact-items" ref={sort.ref}>
          {plan.items.map((it, i) => (
            <li
              key={it.id}
              {...sort.item(i)}
              className={`${it.kind === 'header' ? 'compact-divider' : ''} ${sort.cls(i)}`}
              data-plan-item={it.id}
              data-plan-header={it.kind === 'header' || undefined}
            >
              {editing ? (
                <div className="plan-edit-row">
                  <DragHandle label="Drag to reorder" {...sort.handle(i)} />
                  <Row it={it} n={numbers[i]} plan={plan} planId={id} op={op} link={false} />
                  <span className="plan-tools">
                    <button
                      type="button"
                      className="ghost"
                      aria-label={`Move ${title(it)} up`}
                      disabled={i === 0}
                      onClick={() => move(i, i - 1)}
                    >
                      <Icon name="arrowUp" size={18} />
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      aria-label={`Move ${title(it)} down`}
                      disabled={i === plan.items.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <Icon name="arrowDown" size={18} />
                    </button>
                    {(it.kind === 'presentation' || it.kind === 'media') && (
                      <button
                        type="button"
                        className="ghost"
                        aria-label={`Change ${title(it)}`}
                        aria-haspopup="dialog"
                        onClick={() => setSheet({ k: 'item', itemId: it.id })}
                      >
                        <Icon name="moreHorizontal" size={18} />
                      </button>
                    )}
                  </span>
                </div>
              ) : (
                <Row
                  it={it}
                  n={numbers[i]}
                  plan={plan}
                  planId={id}
                  op={op}
                  link={true}
                  onOpenLoop={
                    !reads && connected && it.kind === 'loop'
                      ? () => setSheet({ k: 'loop', itemId: it.id })
                      : undefined
                  }
                />
              )}
              {it.kind === 'loop' && it.entries.length > 0 && (
                <ol className="compact-loop" aria-label={`In “${title(it)}”`}>
                  {it.entries.map((e, n) => {
                    const x = entryItem(e);
                    return (
                      <li key={e.id} data-plan-entry={e.id}>
                        {editing ? (
                          <div className="plan-edit-row">
                            <Row it={x} n={undefined} plan={plan} planId={id} op={op} link={false} />
                            <span className="plan-tools">
                              <button
                                type="button"
                                className="ghost"
                                aria-label={`Move ${title(x)} up in the loop`}
                                disabled={n === 0}
                                onClick={() => moveEntry(it, n, n - 1)}
                              >
                                <Icon name="arrowUp" size={18} />
                              </button>
                              <button
                                type="button"
                                className="ghost"
                                aria-label={`Move ${title(x)} down in the loop`}
                                disabled={n === it.entries.length - 1}
                                onClick={() => moveEntry(it, n, n + 1)}
                              >
                                <Icon name="arrowDown" size={18} />
                              </button>
                              {e.kind === 'presentation' && (
                                <button
                                  type="button"
                                  className="ghost"
                                  aria-label={`Change ${title(x)}`}
                                  aria-haspopup="dialog"
                                  onClick={() => setSheet({ k: 'item', itemId: e.id })}
                                >
                                  <Icon name="moreHorizontal" size={18} />
                                </button>
                              )}
                            </span>
                          </div>
                        ) : (
                          <Row it={x} n={undefined} plan={plan} planId={id} op={op} link={true} />
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </li>
          ))}
        </ol>
      )}
      {editing && (
        <div className="plan-add-bar">
          <button type="button" className="primary plan-add" onClick={() => setSheet({ k: 'add' })}>
            <Icon name="plus" size={18} /> Add a song or deck
          </button>
        </div>
      )}
      {!editing && <KeepOffline plan={saved} />}
      {undo && !sheet && (
        <div className="plan-undo" role="status" data-plan-undo>
          <span dir="auto">{undo.text}</span>
          <button type="button" onClick={() => make(undo.op)}>
            Undo
          </button>
        </div>
      )}
      {sheet?.k === 'history' ? (
        <DialogHost
          chunk={HISTORY}
          props={{
            plan: saved,
            blocked: entry ? 'Your last change is not saved yet.' : undefined,
            onClose: closeSheet,
          }}
          name="plan-history"
          title="Version history"
          loading={null}
        />
      ) : sheet?.k === 'loop' ? (
        (() => {
          const lp = plan.items.find((x): x is LoopItem => x.id === sheet.itemId && x.kind === 'loop');
          return lp ? (
            <DialogHost
              chunk={LOOP}
              props={{ loop: lp, make, onClose: closeSheet }}
              name="plan-loop"
              title="Loop"
              loading={null}
            />
          ) : null;
        })()
      ) : (
        sheet && (
          <DialogHost
            chunk={SHEETS}
            props={{
              sheet,
              plan,
              title,
              make,
              onAdd: add,
              onBackground: background,
              onSheet: setSheet,
              onClose: closeSheet,
            }}
            name="plan-sheet"
            title="Plan"
            loading={null}
          />
        )
      )}
    </div>
  );
}

function Row({
  it,
  n,
  plan,
  planId,
  op,
  link,
  onOpenLoop,
}: {
  it: PlanItem;
  n: number | undefined;
  plan: Plan;
  planId: string;
  op: Parameters<typeof itemTitle>[1];
  link: boolean;
  onOpenLoop?: () => void;
}) {
  const names = useTriggerNames();
  const parts = useLibrary((s) => s.data.settings.serviceParts);
  if (it.kind === 'header') {
    const does = partOf(plan, plan.items.indexOf(it), parts)?.actions ?? [];
    const words = partWords(does, names).map((w) => w.text);
    return (
      <span className="compact-row-text">
        <span className="compact-row-title" dir="auto" style={{ fontWeight: 600 }}>
          {itemTitle(it, op)}
        </span>
        {words.length > 0 && (
          <span className="compact-row-meta" data-section-does>
            {words.join(' · ')}
          </span>
        )}
      </span>
    );
  }
  const p = it.kind === 'presentation' ? op.presentation(it.presentationId) : undefined;
  const sub = [
    p?.kind === 'song' && p.meta.key && `Key ${p.meta.key}`,
    itemSubtitle(it, op),
    p && p.kind !== 'song' && `${p.sections.reduce((sum, s) => sum + s.slides.length, 0)} slides`,
    ...actionsOf(it).map((a) => actionWords(a, names).text),
    it.skipped && 'Skipped in this service',
  ]
    .filter(Boolean)
    .join(' · ');
  const text = (
    <>
      <span className="compact-num" aria-hidden="true">
        {n}
      </span>
      <Pic it={it} p={p} op={op} />
      <span className="compact-row-text">
        <span className="compact-row-title" dir="auto">
          {itemTitle(it, op)}
        </span>
        {sub && (
          <span className="compact-row-meta" dir="auto">
            {sub}
          </span>
        )}
      </span>
    </>
  );
  if (p && link) {
    return (
      <a className="compact-row" href={routeHash({ name: 'view', id: p.id, planId, itemId: it.id })}>
        {text}
      </a>
    );
  }
  if (onOpenLoop && link) {
    return (
      <button type="button" className="compact-row" data-open-loop={it.id} onClick={onOpenLoop}>
        {text}
      </button>
    );
  }
  return <div className="compact-row static">{text}</div>;
}

/** The first slide of a deck or song as this service draws it, or a file's still. */
function Pic({
  it,
  p,
  op,
}: {
  it: PlanItem;
  p: Presentation | undefined;
  op: Parameters<typeof itemTitle>[1];
}) {
  const rawSlide = p?.sections.flatMap((s) => s.slides)[0];
  const slideBgId = rawSlide?.backgroundMediaId;
  const slideOwnBg = slideBgId && rawSlide.pptx && !op.media(slideBgId) ? undefined : slideBgId;
  const itemBg = it.kind === 'presentation' ? it.backgroundMediaId : undefined;
  const bg = slideOwnBg ?? itemBg ?? p?.backgroundMediaId;
  const slide = rawSlide && !slideOwnBg && itemBg ? withoutBackdrops(rawSlide) : rawSlide;
  const url = useThumb(
    slide,
    {
      isSong: p?.kind === 'song',
      presentationId: p?.id,
      media: op.media,
      bg: bg ? stillHash(op.media(bg)) : undefined,
      width: 160,
    },
    true,
  );
  const still = it.kind === 'media' ? tileHash(op.media(it.mediaId)) : undefined;
  const src = url ?? (still && fileUrl(still));
  return (
    <span
      className="compact-tile"
      aria-hidden="true"
      style={
        src
          ? { backgroundImage: `url("${src}")` }
          : it.kind === 'loop'
            ? { display: 'grid', placeItems: 'center' }
            : undefined
      }
    >
      {it.kind === 'loop' && <Icon name="loop" size={18} />}
    </span>
  );
}
