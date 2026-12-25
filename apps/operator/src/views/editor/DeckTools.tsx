import { type DeckLook, dressedSlide, type Presentation, type Rgba, type Slide } from '@ordo/domain';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FileSlides } from '../../components/appMode.ts';
import { ColorField } from '../../components/ColorField.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Icon } from '../../components/Icons.tsx';
import { FontPicker } from '../../components/FontPicker.tsx';
import { useMediaLookup, useVisible } from '../../hooks.ts';
import { DECK_FILES } from '../../lib/fileDrop.ts';
import { normalize, searchSlides, type SlideHit } from '../../lib/deckSearch.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { roleNow, useSession } from '../../state/session.ts';
import { askFor, decline, handOver, heldBy, setMyName, takeOver, useLocks } from '../../state/slideLocks.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { bringFonts, joinSlides, type ReadSlides } from './fileSlides.ts';
import { InsertPopover } from './InsertPopover.tsx';
import { change, selectObject, selectSlide, useEditor } from './editorStore.ts';
import { updateSlide } from './ops.ts';
import { applyDeckLook, LOOK_PRESETS, lookOf } from './ops/deckLook.ts';
import { addLayoutSlide, deckLayouts, layoutSlide, layoutTile, relayoutSlide } from './ops/layouts.ts';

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
export function newSlideOf(id: string): void {
  let made: string | undefined;
  change((q) => {
    const r = addLayoutSlide(q, id, useEditor.getState().slideId);
    made = r.id;
    return r.p;
  });
  if (made) selectSlide(made);
}

/** The open slide in layout `id`, its words kept. */
export function layOutSlide(id: string): void {
  const at = useEditor.getState().slideId;
  if (!at) return;
  selectObject(undefined);
  change((q) => updateSlide(q, at, (s) => relayoutSlide(s, id, q)));
}

/** The layouts, drawn in the deck's look (design/31 W3): "New slide", or "Layout" for the open slide. */
export function LayoutMenu({
  p,
  disabled,
  apply,
  icon,
  onFind,
}: {
  p: Presentation;
  disabled: boolean;
  /** Lays out the open slide instead of adding one. */
  apply?: boolean;
  icon?: boolean;
  /** Opens "Slides from a deck or file", offered under the layouts. */
  onFind?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const tiles = useMemo(() => {
    if (!open) return [];
    return deckLayouts(p).map((l) => ({
      ...l,
      slide: layoutTile(p, l.id, l.id === 'quote' ? { body: 'The passage', caption: 'John 1:1' } : SAMPLE),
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
        {onFind && (
          <button
            type="button"
            className="layout-find"
            onClick={() => {
              setOpen(false);
              onFind();
            }}
          >
            <Icon name="upload" size={16} />
            From a deck or file…
          </button>
        )}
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

/**
 * "Slides from a deck or file" (design/31 W12): find slides by their words, or read a file of this computer, and add
 * those chosen after the open one. `dropped`: files let go over the editor while this is open.
 */
export function SlideFinder({
  p,
  read,
  dropped,
  onClose,
}: {
  p: Presentation;
  read?: ReadSlides;
  dropped?: readonly File[];
  onClose: () => void;
}) {
  const all = useLibrary((s) => s.data.presentations);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<SlideHit[]>([]);
  const [file, setFile] = useState<{ name: string; deck: Presentation }>();
  const [reading, setReading] = useState<{ name: string; frac: number }>();
  const [wrong, setWrong] = useState('');
  const [adding, setAdding] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  /** The files read here, each deleted from the hub when this closes. */
  const open = useRef<FileSlides[]>([]);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      for (const x of open.current.splice(0)) void x.close();
    };
  }, []);
  const take = async (files: readonly File[]) => {
    const f = files.find((x) => /\.(pptx|ppsx|potx|pptm|pdf|ordo)$/i.test(x.name));
    if (!read || reading || !files.length) return;
    if (!f) {
      setWrong('Choose a PowerPoint, PDF or deck (.ordo) file.');
      return;
    }
    setWrong('');
    setReading({ name: f.name, frac: 0 });
    try {
      const got = await read(f, (frac) => setReading({ name: f.name, frac }));
      if (gone.current) {
        void got.close();
        return;
      }
      open.current.push(got);
      setFile({ name: f.name, deck: got.deck });
      setQ('');
    } catch (e) {
      setWrong(`${f.name}: ${errorText(e)}`);
    } finally {
      setReading(undefined);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a drop is taken once, when it comes
  useEffect(() => {
    if (dropped?.length) void take(dropped);
  }, [dropped]);
  const decks = useMemo(
    () =>
      all
        .filter((x) => x.kind !== 'song' && !x.archived && x.id !== p.id)
        .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')),
    [all, p.id],
  );
  const words = normalize(q);
  const hits = useMemo(() => {
    if (!file) return searchSlides(decks, words);
    if (words) return searchSlides([file.deck], words, 500);
    return file.deck.sections
      .flatMap((s) => s.slides)
      .map((slide, i): SlideHit => ({ deck: file.deck, slide, n: i + 1 }));
  }, [decks, words, file]);
  const isPicked = (h: SlideHit) => picked.some((x) => x.slide === h.slide);
  const every = hits.length > 0 && hits.every(isPicked);
  const add = async () => {
    setAdding(true);
    if (joinSlides(picked))
      await bringFonts(
        p.id,
        picked.map((h) => h.deck.id),
      );
    onClose();
  };
  return (
    <Dialog
      title="Slides from a deck or file"
      onClose={onClose}
      width={860}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            disabled={!picked.length || adding}
            onClick={() => void add()}
          >
            {picked.length > 1 ? `Add ${picked.length} slides` : 'Add slide'}
          </button>
        </>
      }
    >
      <div className="finder-from">
        <input
          type="search"
          autoFocus
          aria-label="Words on the slide"
          placeholder={
            file ? `Words on a slide of ${file.name}` : 'Words on the slide, or the name of its deck'
          }
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {read && (
          <button type="button" disabled={!!reading} onClick={() => input.current?.click()}>
            Upload a file…
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept={DECK_FILES}
          aria-label="File with slides"
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void take(files);
          }}
        />
      </div>
      {file && (
        <div className="finder-file">
          <b className="ellipsis grow">{file.name}</b>
          <button
            type="button"
            className="small"
            onClick={() =>
              setPicked((x) =>
                every
                  ? x.filter((y) => !hits.some((h) => h.slide === y.slide))
                  : [...x, ...hits.filter((h) => !isPicked(h))],
              )
            }
          >
            {every ? 'Select none' : `Select all ${hits.length}`}
          </button>
          <button
            type="button"
            className="small"
            onClick={() => {
              setPicked((x) => x.filter((y) => y.deck !== file.deck));
              setFile(undefined);
            }}
          >
            Search decks instead
          </button>
        </div>
      )}
      {reading && (
        <div className="finder-file" role="status">
          Reading {reading.name}… {Math.round(reading.frac * 100)}%
        </div>
      )}
      {wrong && (
        <div className="banner red small" role="alert">
          {wrong}
        </div>
      )}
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
              <SlidePic slide={dressedSlide(h.deck, h.slide)} deck={h.deck} />
              <span className="ellipsis">{file ? `Slide ${h.n}` : `${h.deck.title} · ${h.n}`}</span>
            </button>
          );
        })}
        {!hits.length && !reading && (
          <span className="muted">
            {words
              ? 'No slide has these words.'
              : `Type a few words you remember from the slide${read ? ', or drop a PowerPoint, Google Slides (.pptx), PDF or deck file here' : ''}.`}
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

/**
 * Whether this session is one that is asked for a name: someone with an account goes by its name, and nobody is asked
 * while the sign-in is up, or the words they type into the deck would end in this field.
 */
export const asksName = (s: ReturnType<typeof useSession.getState>): boolean =>
  !!roleNow(s) && !(s.me?.person ?? s.offlinePerson);

/** Asked once per device, the first time a deck is opened. */
export function NameDialog() {
  const name = useLocks((s) => s.name);
  const [later, setLater] = useState(false);
  const [v, setV] = useState('');
  const asked = useSession(asksName);
  if (name || later || !asked) return null;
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
