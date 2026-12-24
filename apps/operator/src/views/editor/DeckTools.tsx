import type { DeckLook, Presentation, Rgba, Slide } from '@ordo/domain';
import { useMemo, useRef, useState } from 'react';
import { ColorField } from '../../components/ColorField.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Icon } from '../../components/Icons.tsx';
import { FontPicker } from '../../components/FontPicker.tsx';
import { useMediaLookup, useVisible } from '../../hooks.ts';
import { normalize, searchSlides, type SlideHit } from '../../lib/deckSearch.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { askFor, decline, handOver, heldBy, setMyName, takeOver, useLocks } from '../../state/slideLocks.ts';
import { toast } from '../../state/toasts.ts';
import { InsertPopover } from './InsertPopover.tsx';
import { change, selectObject, selectSlide, useEditor } from './editorStore.ts';
import { updateSlide } from './ops.ts';
import { pasteSlides } from './ops/clipboard.ts';
import { applyDeckLook, withItsBackground, LOOK_PRESETS, lookOf } from './ops/deckLook.ts';
import { addLayoutSlide, type LayoutId, LAYOUTS, layoutSlide, relayoutSlide } from './ops/layouts.ts';

/** What each layout looks like, with words in it, for its tile. */
const SAMPLE = {
  title: 'Title',
  subtitle: 'Subtitle',
  body: 'First\nSecond\nThird',
  right: 'First\nSecond\nThird',
  caption: 'Caption',
};

export function SlidePic({
  slide,
  deck,
  width = 320,
}: {
  slide: Slide;
  deck?: Presentation;
  width?: number;
}) {
  const media = useMediaLookup();
  const [ref, visible] = useVisible<HTMLSpanElement>();
  const bg = slide.backgroundMediaId ?? deck?.backgroundMediaId;
  const url = useThumb(
    slide,
    {
      isSong: false,
      media,
      bg: bg ? stillHash(media(bg)) : undefined,
      width,
      ...(deck ? { presentationId: deck.id } : {}),
    },
    visible,
  );
  return (
    <span ref={ref} className="slide-pic">
      {url ? <img src={url} alt="" draggable={false} /> : null}
    </span>
  );
}

/** A new slide of layout `id` after the open one. */
export function newSlideOf(id: LayoutId): void {
  let made: string | undefined;
  change((q) => {
    const r = addLayoutSlide(q, id, useEditor.getState().slideId);
    made = r.id;
    return r.p;
  });
  if (made) selectSlide(made);
}

/** The open slide in layout `id`, its words kept. */
export function layOutSlide(id: LayoutId): void {
  const at = useEditor.getState().slideId;
  if (!at) return;
  selectObject(undefined);
  change((q) => updateSlide(q, at, (s) => relayoutSlide(s, id, lookOf(q))));
}

/** The layouts, drawn in the deck's look (design/31 W3): "New slide", or "Layout" for the open slide. */
export function LayoutMenu({
  p,
  disabled,
  apply,
  icon,
}: {
  p: Presentation;
  disabled: boolean;
  /** Lays out the open slide instead of adding one. */
  apply?: boolean;
  icon?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const tiles = useMemo(() => {
    if (!open) return [];
    const look = lookOf(p);
    return LAYOUTS.map((l) => ({
      ...l,
      slide: layoutSlide(
        l.id,
        look,
        l.id === 'quote' ? { body: 'The passage', caption: 'John 1:1' } : SAMPLE,
      ),
    }));
  }, [open, p]);
  const name = apply ? 'Layout' : 'New slide';
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`small ${apply || icon ? 'ghost' : 'primary'}`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={icon ? name : undefined}
        title={icon ? name : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {icon ? (
          <>
            <Icon name="plus" size={18} />
            <Icon name="chevronDown" size={12} />
          </>
        ) : apply ? (
          name
        ) : (
          `+ ${name}`
        )}
      </button>
      <InsertPopover anchor={btn} open={open} onClose={() => setOpen(false)} label={name} width={432}>
        <div className="layout-grid">
          {tiles.map((t) => (
            <button
              key={t.id}
              type="button"
              className="layout-tile"
              onClick={() => {
                setOpen(false);
                (apply ? layOutSlide : newSlideOf)(t.id);
              }}
            >
              <SlidePic slide={t.slide} />
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      </InsertPopover>
    </>
  );
}

/** Whether another person holds a slide: a change of the whole deck asks first (design/31 W4). */
async function wholeDeckOk(): Promise<boolean> {
  const o = useLocks.getState().others.find((x) => x.slideId);
  if (!o) return true;
  return confirmDialog(
    'Change the whole deck?',
    `${o.name || 'Someone else'} is editing a slide in this deck. The change applies to it too.`,
    'Change the whole deck',
  );
}

/** "Deck look…": fonts, colours and background in one place. */
export function DeckLookDialog({ p, onClose }: { p: Presentation; onClose: () => void }) {
  const [look, setLook] = useState<DeckLook>(() => lookOf(p));
  const set = (patch: Partial<DeckLook>) => setLook((l) => ({ ...l, ...patch }));
  const colour = (label: string, key: 'title' | 'body' | 'background') => (
    <ColorField label={label} value={look[key]} onChange={(c: Rgba) => set({ [key]: { ...c, a: 1 } })} />
  );
  return (
    <Dialog
      title="Theme"
      onClose={onClose}
      width={680}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            onClick={() =>
              void wholeDeckOk().then((ok) => {
                if (!ok) return;
                change((q) => applyDeckLook(q, look), undefined, true);
                onClose();
              })
            }
          >
            Use on every slide
          </button>
        </>
      }
    >
      <div className="look">
        <div className="look-presets">
          {LOOK_PRESETS.map((x) => (
            <button
              key={x.name}
              type="button"
              style={{
                background: `rgb(${x.look.background.r},${x.look.background.g},${x.look.background.b})`,
                color: `rgb(${x.look.title.r},${x.look.title.g},${x.look.title.b})`,
              }}
              onClick={() => set(x.look)}
            >
              {x.name}
            </button>
          ))}
        </div>
        <div className="look-fields">
          <label className="field">
            <span>Font of titles</span>
            <FontPicker
              label="Font of titles"
              value={look.titleFont}
              onChange={(f) => set({ titleFont: f })}
            />
          </label>
          <label className="field">
            <span>Font of everything else</span>
            <FontPicker
              label="Font of everything else"
              value={look.bodyFont}
              onChange={(f) => set({ bodyFont: f })}
            />
          </label>
          {colour('Titles', 'title')}
          {colour('Words', 'body')}
          {colour('Background', 'background')}
        </div>
        <div className="look-try">
          <SlidePic
            deck={p}
            slide={layoutSlide('points', look, {
              title: 'How it looks',
              body: 'A first point\nA second one',
            })}
            width={480}
          />
        </div>
        <span className="muted small">
          Boxes you styled by hand, and slides with a picture behind them, keep what they have.
        </span>
      </div>
    </Dialog>
  );
}

/** "Slide from another deck" (design/31 W12): find a slide by its words and add it after this one. */
export function SlideFinder({ p, onClose }: { p: Presentation; onClose: () => void }) {
  const all = useLibrary((s) => s.data.presentations);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<SlideHit[]>([]);
  const decks = useMemo(
    () =>
      all
        .filter((x) => x.kind !== 'song' && !x.archived && x.id !== p.id)
        .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
    [all, p.id],
  );
  const words = normalize(q);
  const hits = useMemo(() => searchSlides(decks, words), [decks, words]);
  const add = () => {
    let ids: string[] = [];
    let full = false;
    change((d) => {
      const slides = picked.map((h) => withItsBackground(h.slide, h.deck));
      const r = pasteSlides(d, useEditor.getState().slideId, slides);
      ids = r.ids;
      full = !!r.full;
      return r.p;
    });
    if (full) toast('This section is full. Add the slides to another one.', 'warn');
    if (ids[0]) selectSlide(ids[0]);
    onClose();
  };
  return (
    <Dialog
      title="Slide from another deck"
      onClose={onClose}
      width={860}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!picked.length} onClick={add}>
            {picked.length > 1 ? `Add ${picked.length} slides` : 'Add slide'}
          </button>
        </>
      }
    >
      <input
        type="search"
        autoFocus
        aria-label="Words on the slide"
        placeholder="Words on the slide, or the name of its deck"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        style={{ width: '100%', minHeight: 36 }}
      />
      <div className="finder">
        {hits.map((h) => {
          const at = picked.findIndex((x) => x.slide === h.slide);
          return (
            <button
              key={`${h.deck.id}:${h.slide.id}`}
              type="button"
              className={at >= 0 ? 'on' : ''}
              aria-pressed={at >= 0}
              onClick={() => setPicked((x) => (at >= 0 ? x.filter((y) => y.slide !== h.slide) : [...x, h]))}
            >
              <SlidePic slide={h.slide} deck={h.deck} />
              <span className="ellipsis">
                {h.deck.title} · {h.n}
              </span>
            </button>
          );
        })}
        {!hits.length && (
          <span className="muted">
            {words ? 'No slide has these words.' : 'Type a few words you remember from the slide.'}
          </span>
        )}
      </div>
    </Dialog>
  );
}

/** Who has the open slide, and what can be done about it; and who asks for the one this page holds. */
export function LockBar({ slideId, onTake }: { slideId: string | undefined; onTake?: () => void }) {
  const s = useLocks();
  const other = heldBy(slideId, s);
  if (s.asks.length && s.holds)
    return (
      <div className="lockbar" role="status" data-lock-asked>
        <span className="grow">{s.asks[0]!.name || 'Someone'} wants to edit this slide.</span>
        <button
          type="button"
          className="small primary"
          onClick={() => {
            handOver(s.asks[0]!.client);
          }}
        >
          Hand over
        </button>
        <button type="button" className="small" onClick={() => decline(s.asks[0]!.client)}>
          Keep
        </button>
      </div>
    );
  if (s.settling && s.holds === slideId)
    return (
      <div className="lockbar" role="status">
        Getting their latest changes…
      </div>
    );
  if (!other || !slideId) return null;
  const who = other.name || 'Someone else';
  return (
    <div className="lockbar" role="status" data-lock-held>
      <span className="grow">
        {other.offline
          ? `${who} is offline and was editing this slide. If they have unsaved changes, you’ll get both versions.`
          : s.asked === slideId
            ? `Asked ${who}. Waiting for an answer…`
            : s.declined
              ? `${who} is keeping this slide for now.`
              : `${who} is editing this slide.`}
      </span>
      {!other.offline && s.asked !== slideId && (
        <button type="button" className="small" onClick={() => askFor(slideId)}>
          Ask for it
        </button>
      )}
      <button
        type="button"
        className="small primary"
        onClick={() => {
          takeOver(slideId);
          onTake?.();
        }}
      >
        Take over
      </button>
    </div>
  );
}

/** The people in the deck, beside its name. */
export function PeopleHere() {
  const others = useLocks((s) => s.others);
  if (!others.length) return null;
  const names = others.map((o) => o.name || 'Someone');
  return (
    <span className="people" title={`Also here: ${names.join(', ')}`} data-people>
      {names.slice(0, 3).join(', ')}
      {names.length > 3 ? ` +${names.length - 3}` : ''}
    </span>
  );
}

/** Asked once per device, the first time a deck is opened. */
export function NameDialog() {
  const name = useLocks((s) => s.name);
  const [later, setLater] = useState(false);
  const [v, setV] = useState('');
  if (name || later) return null;
  const done = () => {
    if (v.trim()) setMyName(v);
    else setLater(true);
  };
  return (
    <Dialog
      title="What should others call you?"
      onClose={() => setLater(true)}
      width={400}
      footer={
        <button type="button" className="primary" onClick={done}>
          Done
        </button>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Others see this name when you are in the same deck. It is asked once on this device.
      </p>
      <input
        autoFocus
        aria-label="Your name"
        placeholder="Your name"
        maxLength={40}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && done()}
        style={{ width: '100%' }}
      />
    </Dialog>
  );
}
