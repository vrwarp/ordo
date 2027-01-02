import { dressedSlide, type Presentation, type Slide } from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { FileSlides } from '../../components/appMode.ts';
import { DriveButton } from '../../components/DriveButton.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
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
import { getSlide, updateSlide } from './ops.ts';
import { readableSlide } from './ops/readableText.ts';
import {
  addLayoutSlide,
  deckLayouts,
  hidesBackground,
  layoutGroupOf,
  type LayoutGroup,
  type LayoutText,
  layoutGroups,
  layoutTile,
  nextLayout,
  relayoutSlide,
} from './ops/layouts.ts';

/** What opens the layouts to edit is called, with the name people know from Google Slides and PowerPoint. */
export const EDIT_LAYOUTS = 'Edit layouts (slide master)';

/** What each layout looks like, with words in it, for its tile. */
const SAMPLE = {
  title: 'Title',
  subtitle: 'Subtitle',
  body: 'First\nSecond\nThird',
  right: 'First\nSecond\nThird',
  caption: 'Caption',
};
const SAMPLES: Record<string, LayoutText> = {
  quote: { body: 'The passage', caption: 'John 1:1' },
  photoText: { title: 'Title', body: 'A few words beside the image' },
  number: { title: '120', caption: 'What it stands for' },
  steps: { title: 'Title', items: ['First', 'Second', 'Third'] },
  timeline: {
    title: 'Title',
    when: ['1998', '2007', '2016', '2024'],
    items: ['First', 'Second', 'Third', 'Fourth'],
  },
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
  const bg = shownBackground(deck ?? {}, slide);
  const url = useThumb(
    slide,
    {
      isSong: deck?.kind === 'song',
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

/** A new slide after the open one: of layout `id` in group `group`, else of the layout that goes on from it. */
export function newSlideOf(id?: string, group?: string): void {
  let made: string | undefined;
  change((q) => {
    const at = useEditor.getState().slideId;
    const r = addLayoutSlide(q, id ?? nextLayout(q, getSlide(q, at)), at, group);
    made = r.id;
    return r.p;
  });
  if (made) selectSlide(made);
}

/** The open slide in layout `id`, its words kept. */
export function layOutSlide(id: string, group?: string): void {
  const at = useEditor.getState().slideId;
  if (!at) return;
  selectObject(undefined);
  let covered = false;
  // The layout applies and skips what a user lock holds (follow-up 0.17.0); the backdrop changes with it as the
  // Background controls change it.
  change(
    (q) =>
      updateSlide(q, at, (s) => {
        const next = readableSlide(q, relayoutSlide(s, id, q, group));
        covered = hidesBackground(s, next, q.backgroundMediaId);
        return next;
      }),
    { lockExempt: 'background' },
  );
  if (covered)
    toast('The images or shapes on this slide stay and cover the layout background.', 'info', 8000);
}

/**
 * Which of the deck's themes the layouts under it are from; nothing for a deck with one. Once a look was chosen for every
 * slide the deck is in that one, whatever theme a layout came with.
 */
export function ThemeSwitch({
  p,
  groups,
  value,
  onPick,
}: {
  p: Pick<Presentation, 'meta'>;
  groups: readonly LayoutGroup[];
  value: string;
  onPick: (id: string) => void;
}) {
  if (groups.length < 2) return null;
  return (
    <label className="layout-theme">
      <span>{p.meta.look ? 'Layouts from' : 'Theme'}</span>
      <select value={value} onChange={(e) => onPick(e.target.value)}>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The deck's layouts as pictures: a tap adds a slide in one, or with `apply` lays out the open slide in it. */
export function LayoutTiles({ p, apply, onDone }: { p: Presentation; apply?: boolean; onDone: () => void }) {
  const [chosen, setChosen] = useState<string>();
  const grid = useRef<HTMLDivElement>(null);
  const slideId = useEditor((s) => s.slideId);
  const slide = getSlide(p, slideId);
  const groups = useMemo(() => layoutGroups(p), [p]);
  const group = groups.some((g) => g.id === chosen) ? chosen! : layoutGroupOf(p, slide);
  const tiles = useMemo(
    () =>
      deckLayouts(p, group).map((l) => ({
        ...l,
        slide: layoutTile(p, l.id, SAMPLES[l.id] ?? SAMPLE, group),
      })),
    [p, group],
  );
  return (
    <>
      <ThemeSwitch
        p={p}
        groups={groups}
        value={group}
        onPick={(id) => {
          setChosen(id);
          grid.current?.scrollTo?.({ top: 0 });
        }}
      />
      <div ref={grid} className="layout-grid">
        {tiles.map((t) => (
          <button
            key={t.id}
            type="button"
            className="layout-tile"
            title={t.name}
            aria-current={(apply && slide?.layout === t.id) || undefined}
            onClick={() => {
              onDone();
              (apply ? layOutSlide : newSlideOf)(t.id, group);
            }}
          >
            <SlidePic slide={t.slide} deck={p} />
            <span>{t.name}</span>
          </button>
        ))}
      </div>
    </>
  );
}

const useLayoutAsk = create<{ ask?: 'new' | 'apply' }>(() => ({}));
/** Opens the toolbar's layouts from a menu: an imported deck's names ("Custom 1 1 2") say nothing without pictures. */
export function pickLayout(ask: 'new' | 'apply'): void {
  // The toolbar has the open slide's layouts while nothing on it is selected.
  if (ask === 'apply') selectObject(undefined);
  useLayoutAsk.setState({ ask });
}

/** The layouts, drawn in the deck's look (design/31 W3): "New slide", or "Layout" for the open slide. */
export function LayoutMenu({
  p,
  disabled,
  apply,
  icon,
  onFind,
  onLayouts,
}: {
  p: Presentation;
  disabled: boolean;
  /** Lays out the open slide instead of adding one. */
  apply?: boolean;
  icon?: boolean;
  /** Opens "Slides from a deck or file", offered under the layouts. */
  onFind?: () => void;
  /** Opens the deck's layouts to edit, offered under them; absent while the deck is locked. */
  onLayouts?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const mine = useLayoutAsk(
    (s) => s.ask !== undefined && s.ask === (apply ? 'apply' : icon ? 'new' : 'none'),
  );
  useEffect(() => {
    if (!mine) return;
    useLayoutAsk.setState({ ask: undefined });
    if (!disabled) setOpen(true);
  }, [mine, disabled]);
  const themes = useMemo(() => open && layoutGroups(p).length > 1, [open, p]);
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
        onClick={() => {
          setOpen((v) => !v);
        }}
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
      <InsertPopover
        anchor={btn}
        open={open}
        onClose={() => setOpen(false)}
        label={name}
        width={432}
        className={`layout-pop${themes ? ' themes' : ''}`}
      >
        {open && <LayoutTiles p={p} apply={apply} onDone={() => setOpen(false)} />}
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
        {onLayouts && (
          <button
            type="button"
            className="layout-find"
            onClick={() => {
              setOpen(false);
              onLayouts();
            }}
          >
            <Icon name="grid" size={16} />
            {EDIT_LAYOUTS}
          </button>
        )}
      </InsertPopover>
    </>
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
      <div className="slide-finder-from">
        <input
          type="search"
          autoFocus
          aria-label="Text on the slide"
          placeholder={file ? `Text on a slide in ${file.name}` : 'Text on the slide, or the deck name'}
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
      {read && (
        <div style={{ paddingTop: 8 }}>
          <DriveButton disabled={!!reading} onFiles={(files) => void take(files)} />
        </div>
      )}
      {file && (
        <div className="slide-finder-file">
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
        <div className="slide-finder-file" role="status">
          Reading {reading.name}… {Math.round(reading.frac * 100)}%
        </div>
      )}
      {wrong && (
        <div className="banner red small" role="alert">
          {wrong}
        </div>
      )}
      <div className="slide-finder">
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
  // A repeat of a song's section may be what they have.
  const theirs = other?.slideId;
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
  if (s.settling)
    return (
      <div className="lockbar" role="status">
        Getting their latest changes…
      </div>
    );
  if (!other || !theirs) return null;
  const who = other.name || 'Someone else';
  return (
    <div className="lockbar" role="status" data-lock-held>
      <span className="grow">
        {other.offline
          ? `${who} is offline and was editing this slide. If they have unsaved changes, you’ll get both versions.`
          : s.asked === theirs
            ? `Asked ${who}. Waiting for an answer…`
            : s.declined
              ? `${who} is keeping this slide for now.`
              : `${who} is editing this slide.`}
      </span>
      {!other.offline && s.asked !== theirs && (
        <button type="button" className="small" onClick={() => askFor(theirs)}>
          Ask for it
        </button>
      )}
      <button
        type="button"
        className="small primary"
        onClick={() => {
          takeOver(theirs);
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
        Others see this name when you’re in the same deck. You only need to enter it once on this device.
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
