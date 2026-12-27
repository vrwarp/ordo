import { api } from '@ordo/client';
import {
  arrangedSections,
  firstText,
  type Playlist,
  type PlaylistItem,
  type PlaylistOp,
  type Presentation,
  type DeckUse,
  entriesOf,
  findDeck,
} from '@ordo/domain';
import { useMemo, useState } from 'react';
import { ArrangementEditor } from '../../components/ArrangementEditor.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
import { entryItem } from '../../lib/loops.ts';
import { itemNumbers } from '../../lib/playlistItems.ts';
import { usePresentationLookup } from '../../hooks.ts';
import { arrangementLabel } from '../../lib/arrangement.ts';
import { duplicateName, nextSundayIso } from '../../lib/playlists.ts';
import { useSearch } from '../../services/search.ts';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { updatePlaylistDraft } from '../../state/playlistOutbox.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';
import { BackgroundPicker } from '../editor/BackgroundPicker.tsx';
import type { PlanSheet } from './PlanPage.tsx';

/** A deck of the plan, or one in a loop of it: the changes name it by its id either way. */
type DeckItem = DeckUse;
type Props = {
  sheet: PlanSheet;
  plan: Playlist;
  title: (it: PlaylistItem) => string;
  /** `text`: what the line with Undo says; without it the sheet shows the change itself. */
  make: (op: PlaylistOp, text?: string) => void;
  onAdd: (p: Presentation) => void;
  /** `itemId`: the item's, or in a loop the entry's. */
  onBackground: (itemId: string, mediaId: string | undefined) => void;
  onSheet: (s: PlanSheet | undefined) => void;
};

/** The sheets of the plan's page, loaded with the first one. */
export default function PlanSheets(props: Props) {
  const { sheet, plan, onSheet } = props;
  const presentation = usePresentationLookup();
  const close = () => onSheet(undefined);
  if (sheet.k === 'plan') return <PlanSheetView {...props} />;
  if (sheet.k === 'copy') return <CopySheet plan={plan} onClose={close} />;
  if (sheet.k === 'add') return <AddSheet onAdd={props.onAdd} onClose={close} />;
  if (!('itemId' in sheet)) return null;
  const found = plan.items.find(
    (x) => x.id === sheet.itemId || entriesOf(x).some((e) => e.id === sheet.itemId),
  );
  // Taken out meanwhile, by somebody else.
  if (!found) return null;
  if (sheet.k === 'item') return <ItemSheet {...props} it={found} entryId={sheet.itemId} />;
  const it = findDeck(plan.items, sheet.itemId)?.deck;
  const p = it && presentation(it.presentationId);
  if (!it || !p) return null;
  if (sheet.k === 'order') return <OrderSheet it={it} p={p} make={props.make} onClose={close} />;
  if (sheet.k === 'hide') return <HideSheet it={it} p={p} make={props.make} onClose={close} />;
  return (
    <Dialog title="Background for this service" onClose={close}>
      <div className="plan-sheet">
        <BackgroundPicker
          value={it.backgroundMediaId}
          disabled={false}
          onChange={(m) => props.onBackground(it.id, m)}
        />
        <p className="muted small">
          It lies behind every slide of “{p.title}” in this service only. Without one, the slides have their
          own.
        </p>
      </div>
    </Dialog>
  );
}

/** The plan itself: its name, when it is, its history and a copy. */
function PlanSheetView({ plan, onSheet }: Props) {
  const set = (more: Partial<Playlist>) => updatePlaylistDraft(plan, (p) => ({ ...p, ...more }));
  return (
    <Dialog title="Plan" onClose={() => onSheet(undefined)}>
      <div className="plan-sheet" data-plan-sheet>
        <label className="field">
          <span>Name</span>
          <input value={plan.name} maxLength={200} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <WhenFields value={plan} onChange={set} />
        <button type="button" onClick={() => onSheet({ k: 'history' })}>
          <Icon name="history" size={18} /> Version history…
        </button>
        <button type="button" onClick={() => onSheet({ k: 'copy' })}>
          <Icon name="copy" size={18} /> Copy for a new date…
        </button>
      </div>
    </Dialog>
  );
}

function WhenFields(props: {
  value: Pick<Playlist, 'serviceDate' | 'serviceTime'>;
  onChange: (v: Pick<Playlist, 'serviceDate' | 'serviceTime'>) => void;
}) {
  return (
    <div className="plan-when">
      <label className="field">
        <span>Date</span>
        <input
          type="date"
          value={props.value.serviceDate ?? ''}
          onChange={(e) => props.onChange({ serviceDate: e.target.value || undefined })}
        />
      </label>
      <label className="field">
        <span>Starts at</span>
        <input
          type="time"
          value={props.value.serviceTime ?? ''}
          onChange={(e) => props.onChange({ serviceTime: e.target.value.slice(0, 5) || undefined })}
        />
      </label>
    </div>
  );
}

/** The hub makes the copy, so its timers and actions come along, which a phone may not add itself. */
function CopySheet({ plan, onClose }: { plan: Playlist; onClose: () => void }) {
  const [at, setAt] = useState({ serviceDate: nextSundayIso(), serviceTime: plan.serviceTime });
  const [name, setName] = useState<string>();
  const [busy, setBusy] = useState(false);
  const called = name ?? duplicateName(plan.name, plan.serviceDate, at.serviceDate);
  const make = async () => {
    setBusy(true);
    try {
      const p = await api<Playlist>(`/playlists/${encodeURIComponent(plan.id)}/copy`, {
        method: 'POST',
        json: {
          name: called.trim() || plan.name,
          ...(at.serviceDate ? { serviceDate: at.serviceDate } : {}),
          ...(at.serviceTime ? { serviceTime: at.serviceTime } : {}),
        },
      });
      upsertLocal('playlists', p);
      onClose();
      navigate({ name: 'playlists', id: p.id }, { replace: true });
      toast(`“${p.name}” is a plan of its own now.`, 'ok');
    } catch (e) {
      toast(`Could not copy the plan: ${errorText(e)}`, 'error');
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Copy for a new date"
      onClose={onClose}
      footer={
        <button type="button" className="primary compact-wide" disabled={busy} onClick={() => void make()}>
          {busy ? 'Copying…' : 'Make the copy'}
        </button>
      }
    >
      <div className="plan-sheet" data-plan-copy>
        <WhenFields value={at} onChange={(v) => setAt((was) => ({ ...was, ...v }) as typeof at)} />
        <label className="field">
          <span>Name</span>
          <input value={called} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </label>
        <p className="muted small">
          The same items in the same order. Slides that were hidden for “{plan.name}” are shown again.
        </p>
      </div>
    </Dialog>
  );
}

const FOUND = 60;

/** The library, songs first, without what is archived. */
function AddSheet({ onAdd, onClose }: { onAdd: (p: Presentation) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const presentations = useLibrary((s) => s.data.presentations);
  const hits = useSearch(q, { kind: 'presentation' });
  const list = useMemo(() => {
    const byId = new Map(presentations.map((p) => [p.id, p]));
    const all = hits.flatMap((h) => byId.get(h.id) ?? []).filter((p) => !p.archived);
    return [...all.filter((p) => p.kind === 'song'), ...all.filter((p) => p.kind !== 'song')];
  }, [hits, presentations]);
  return (
    <Dialog title="Add to the plan" onClose={onClose}>
      <div className="plan-sheet" data-plan-add>
        <input
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder="Search songs and decks"
          aria-label="Search songs and decks"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <ul className="plan-found">
          {list.slice(0, FOUND).map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onAdd(p)}>
                <b dir="auto">{p.title}</b>
                <span className="muted" dir="auto">
                  {[p.kind === 'song' ? 'Song' : 'Slides', p.meta.author].filter(Boolean).join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!list.length && <p className="muted">Nothing found.</p>}
        {list.length > FOUND && (
          <p className="muted small">{list.length - FOUND} more: search to find them.</p>
        )}
      </div>
    </Dialog>
  );
}

function ItemSheet({
  it: item,
  entryId,
  plan,
  title,
  make,
  onSheet,
}: Props & { it: PlaylistItem; entryId: string }) {
  const entry = entriesOf(item).find((e) => e.id === entryId);
  // Of a deck in a loop: the same, but it stays where it is.
  const it = entry ? entryItem(entry) : item;

  const presentation = usePresentationLookup();
  const p = it.kind === 'presentation' ? presentation(it.presentationId) : undefined;
  const n = itemNumbers(plan.items)[plan.items.indexOf(item)];
  const music = it.kind === 'presentation' && (it.audioMediaId || it.countdownTimer || it.keepBackground);
  return (
    <Dialog title={title(it)} onClose={() => onSheet(undefined)}>
      <div className="plan-sheet" data-plan-item-sheet>
        {p?.kind === 'song' && (
          <button type="button" onClick={() => onSheet({ k: 'order', itemId: it.id })}>
            <Icon name="arrange" size={18} /> Order for this service…
          </button>
        )}
        {p && (
          <>
            <button type="button" onClick={() => onSheet({ k: 'hide', itemId: it.id })}>
              <Icon name="eyeOff" size={18} /> Hide slides in this service…
            </button>
            <button type="button" onClick={() => onSheet({ k: 'background', itemId: it.id })}>
              <Icon name="image" size={18} /> Background for this service…
            </button>
          </>
        )}
        {it.kind === 'loop' && (
          <p className="muted small">
            Its decks can be put in another order here, and their slides hidden. What is in it, its times, its
            music and its countdown are changed on a computer.
          </p>
        )}
        {!entry && it.kind !== 'loop' && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              make({ k: 'remove', itemId: it.id }, `Removed “${title(it)}”.`);
              onSheet(undefined);
            }}
          >
            <Icon name="trash" size={18} /> Remove from the plan
          </button>
        )}
        {music && (
          <p className="muted small">
            Item {n} also has music, a countdown or a background that goes on. Those are changed on a
            computer.
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** One of the song's orders, or one made for this service alone. */
function OrderSheet(props: { it: DeckItem; p: Presentation; make: Props['make']; onClose: () => void }) {
  const { it, p, make } = props;
  const set = (more: { arrangementId?: string; sections?: string[] }) =>
    make({ k: 'arrangement', itemId: it.id, ...more });
  const first = p.arrangements[0];
  const now = it.sections ? undefined : (it.arrangementId ?? first?.id);
  const sung = arrangedSections(p, it.arrangementId, it.sections).map((s) => s.id);
  const pick = (key: string, on: boolean, name: string, order: string, run: () => void) => (
    <label key={key} className="plan-pick">
      <input type="radio" name="order" checked={on} onChange={run} />
      <span>
        <b dir="auto">{name}</b>
        <span className="muted">{order}</span>
      </span>
    </label>
  );
  return (
    <Dialog title="Order for this service" onClose={props.onClose}>
      <div className="plan-sheet ph-order" data-plan-order>
        <p dir="auto">
          <b>{p.title}</b>
        </p>
        {p.arrangements.length
          ? p.arrangements.map((a, i) =>
              pick(a.id, now === a.id, a.name, arrangementLabel(a, p), () =>
                // The song's first one is what an item without a choice gets.
                set(i ? { arrangementId: a.id } : {}),
              ),
            )
          : pick('plain', !it.sections, 'As it is written', '', () => set({}))}
        {pick('own', !!it.sections, 'An order for this service only', '', () => set({ sections: sung }))}
        {it.sections && (
          <ArrangementEditor
            presentation={p}
            value={{ id: it.id, name: 'This service', sectionIds: it.sections }}
            onChange={(a) => set({ sections: a.sectionIds })}
          />
        )}
      </div>
    </Dialog>
  );
}

/** The slides in the order they are shown; hiding one changes this service and not the deck. */
function HideSheet(props: { it: DeckItem; p: Presentation; make: Props['make']; onClose: () => void }) {
  const { it, p } = props;
  const hidden = new Set(it.hiddenSlides);
  const seen = new Set<string>();
  const slides = arrangedSections(p, it.arrangementId, it.sections).flatMap((s) =>
    seen.has(s.id) ? [] : (seen.add(s.id), s.slides.map((slide) => ({ slide, section: s }))),
  );
  const toggle = (id: string) => {
    const next = hidden.has(id) ? [...hidden].filter((x) => x !== id) : [...hidden, id];
    props.make({ k: 'hide', itemId: it.id, hiddenSlides: next });
  };
  return (
    <Dialog title="Slides in this service" onClose={props.onClose}>
      <div className="plan-sheet" data-plan-hide>
        <p className="muted small">
          What is not ticked is left out this time. The {p.kind === 'song' ? 'song' : 'deck'} stays as it is.
        </p>
        {slides.map(({ slide, section }, i) => (
          <label key={slide.id} className="plan-pick">
            <input
              type="checkbox"
              checked={!slide.hidden && !hidden.has(slide.id)}
              disabled={slide.hidden}
              onChange={() => toggle(slide.id)}
            />
            <span>
              <b dir="auto">
                {firstText(slide).trim().split('\n').slice(0, 2).join(' / ') || `Slide ${i + 1}`}
              </b>
              <span className="muted" dir="auto">
                {[section.short || section.label, slide.hidden && 'Hidden in every service']
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
          </label>
        ))}
      </div>
    </Dialog>
  );
}
