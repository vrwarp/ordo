import type { Presentation, Slide, SlideObject } from '@ordo/domain';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { DraftChanges } from '../../components/DraftChanges.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useLockedIds } from '../../hooks.ts';
import { keepsDrafts } from '../../state/deckDrafts.ts';
import { journalFlushNow } from '../../state/draftJournal.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { heldBy, useLocks } from '../../state/slideLocks.ts';
import { toast } from '../../state/toasts.ts';
import { ClosedBar, NotYoursBar } from '../../views/editor/ClosedBar.tsx';
import { LockBar, PeopleHere, SlidePic } from '../../views/editor/DeckTools.tsx';
import {
  change,
  parkActivePresentation,
  redo,
  selectObject,
  selectSlide,
  undo,
  useEditor,
} from '../../views/editor/editorStore.ts';
import {
  discardDraft,
  done,
  draftChanged,
  flush,
  openWithDraft,
  useDraftPlace,
  waitsForDone,
} from '../../views/editor/phoneDraft.ts';
import { duplicateSlides, skipSlides } from '../../views/editor/slidePicks.ts';
import { useClosed, useDeckLocks, useDeckSaving, useStillThere } from '../../views/editor/useDeckEditing.ts';
import './phone.css';
import { type Part, partsOf, shiftSlide, slidesOf } from './phoneEdit.ts';
import { PhonePhoto } from './PhonePhoto.tsx';
import { PhoneWords } from './PhoneWords.tsx';

/**
 * A deck on a phone (design/28 §17.3 to §17.5): its slides, and their words, photos and order. The slide is a drawn
 * picture; what can be changed is tapped on it or in the list under it. There is no canvas, so nothing here may load
 * Konva (test/phoneImports.test.ts). A change waits as a draft until Done.
 */
export default function PhoneEditor({ id }: { id: string }) {
  const lib = useLibrary((s) => s.data.presentations.find((p) => p.id === id));
  const connected = useLive((s) => s.hubConnected);
  const ready = useEditor((s) => s.id === id && !!s.draft);
  const p = useEditor((s) => (s.id === id ? s.draft : undefined));
  const loadError = useEditor((s) => s.loadError);
  const closed = useClosed(id);
  const [opened, setOpened] = useState(false);
  const [part, setPart] = useState<Part>();
  const slideId = useEditor((s) => s.slideId);

  // biome-ignore lint/correctness/useExhaustiveDependencies: opened once, and again when the hub is back without it
  useEffect(() => {
    waitsForDone();
    let left = false;
    void openWithDraft(id, lib).finally(() => {
      if (!left) setOpened(true);
    });
    return () => {
      left = true;
    };
  }, [id, connected && !!loadError && !ready]);
  useEffect(() => {
    let last = useEditor.getState().draft;
    const off = useEditor.subscribe((s) => {
      if (s.id !== id || s.draft === last) return;
      last = s.draft;
      draftChanged(id);
    });
    // A phone's page may never come back once it is left.
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      void journalFlushNow();
      void flush(id);
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onHide);
      void flush(id);
      parkActivePresentation();
    };
  }, [id]);
  useStillThere(id, ready);
  useDeckLocks(id, ready && !closed);
  // Only what others save comes in by itself here; `true`: nothing of this phone's goes out.
  useDeckSaving(id, true, true);
  useViewportHeight();

  const slides = useMemo(() => (p ? slidesOf(p) : []), [p]);
  const slide = slides.find((s) => s.id === slideId) ?? slides[0];
  // A part that went (undo, somebody else's save) closes with its page.
  const parts = useMemo(() => (slide ? partsOf(slide) : []), [slide]);
  const open = part && parts.find((x) => x.key === part.key);
  const kind = open?.kind;
  const asText = kind === 'text' || kind === 'cell';

  if (!p || !slide || !opened)
    return (
      <div className="ph-ed">
        <header className="ph-top">
          <Back />
        </header>
        <div className="center muted" role="status">
          {loadError ? `This deck could not be opened: ${loadError}` : 'Opening…'}
        </div>
      </div>
    );
  const pick = (x: Part) => {
    selectObject(x.id);
    if (x.cell !== undefined) useEditor.setState({ cell: x.cell, cellRange: undefined });
    setPart(x);
  };
  const back = () => {
    setPart(undefined);
    selectObject(undefined);
  };
  return (
    <div className="ph-ed" data-phone-editor={open ? kind : 'slides'}>
      {open && asText ? (
        <PhoneWords key={open.key} p={p} slide={slide} part={open} closed={!!closed} onBack={back} />
      ) : open ? (
        <PhonePhoto key={open.id} slide={slide} part={open} closed={!!closed} onBack={back} />
      ) : (
        <SlidesPage p={p} slides={slides} slide={slide} parts={parts} onPart={pick} />
      )}
    </div>
  );
}

/** The height left over the keyboard, as `--ph-h`: iOS lays its keyboard over a page and leaves its height as it was. */
function useViewportHeight(): void {
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const set = () => {
      const s = document.documentElement.style;
      s.setProperty('--ph-h', `${Math.round(vv.height)}px`);
      s.setProperty('--ph-top', `${Math.round(vv.offsetTop)}px`);
    };
    set();
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    return () => {
      vv.removeEventListener('resize', set);
      vv.removeEventListener('scroll', set);
      document.documentElement.style.removeProperty('--ph-h');
      document.documentElement.style.removeProperty('--ph-top');
    };
  }, []);
}

const Back = () => (
  <a className="ph-icon" href="#/" aria-label="Back to decks">
    <Icon name="chevronLeft" size={24} />
  </a>
);

/** Undo and Redo, on every page of the editor. */
export function Steps({ off }: { off: boolean }) {
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  return (
    <>
      <button
        type="button"
        className="ghost ph-icon"
        aria-label="Undo"
        disabled={off || !canUndo}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => undo()}
      >
        <Icon name="undo" size={22} />
      </button>
      <button
        type="button"
        className="ghost ph-icon"
        aria-label="Redo"
        disabled={off || !canRedo}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => redo()}
      >
        <Icon name="redo" size={22} />
      </button>
    </>
  );
}

function SlidesPage({
  p,
  slides,
  slide,
  parts,
  onPart,
}: {
  p: Presentation;
  slides: readonly Slide[];
  slide: Slide;
  parts: readonly Part[];
  onPart: (x: Part) => void;
}) {
  const id = p.id;
  const closed = useClosed(id);
  const live = useLockedIds().has(id);
  const dirty = useEditor((s) => s.dirty);
  const saving = useEditor((s) => s.saving);
  const notYours = useEditor((s) => s.notYours);
  const [busy, setBusy] = useState(false);
  const locks = useLocks();
  const held = !!heldBy(slide.id, locks) || locks.settling;
  const off = !!closed || held;
  const at = slides.indexOf(slide);
  const go = (n: number) => {
    const next = slides[at + n];
    if (next) selectSlide(next.id);
  };
  const finish = async () => {
    setBusy(true);
    const ok = await done(id);
    setBusy(false);
    if (ok) toast('Your changes are in the deck.', 'ok');
  };
  const move = (dir: -1 | 1) => change((q) => shiftSlide(q, slide.id, dir), { lockExempt: 'slide' });
  return (
    <>
      <header className="ph-top">
        <Back />
        <h1 className="ph-title">{p.title}</h1>
        {!closed && (
          <>
            <Steps off={false} />
            <button
              type="button"
              className="primary ph-done"
              disabled={!dirty || busy || saving || live}
              onClick={() => void finish()}
            >
              {busy ? 'Saving…' : 'Done'}
            </button>
          </>
        )}
      </header>
      <div className="ph-body">
        {closed ? (
          <ClosedBar p={p} why={closed} unsaved={dirty} />
        ) : (
          <>
            {notYours && dirty && !saving && <NotYoursBar p={p} />}
            {dirty ? (
              <WaitsBar id={id} live={live} />
            ) : (
              live && (
                <div className="ph-note" role="status" data-locked-banner>
                  This deck is in the service that is live now. What you change waits until the service has
                  ended.
                </div>
              )
            )}
            <LockBar slideId={slide.id} />
          </>
        )}
        <SlideView p={p} slide={slide} parts={off ? [] : parts} onPart={onPart} />
        <div className="ph-step">
          <button
            type="button"
            className="ghost ph-icon"
            aria-label="Previous slide"
            disabled={at === 0}
            onClick={() => go(-1)}
          >
            <Icon name="chevronLeft" size={24} />
          </button>
          <span aria-live="polite" data-slide-position>
            Slide {at + 1} of {slides.length}
            {slide.hidden && <span className="tag">Hidden</span>}
          </span>
          <button
            type="button"
            className="ghost ph-icon"
            aria-label="Next slide"
            disabled={at === slides.length - 1}
            onClick={() => go(1)}
          >
            <Icon name="chevronRight" size={24} />
          </button>
        </div>
        <PeopleHere />
        <ul className="ph-parts" aria-label="On this slide">
          {parts.map((x) => (
            <li key={x.key}>
              <button type="button" disabled={off || x.locked} onClick={() => onPart(x)} data-part={x.kind}>
                <Icon name={x.kind === 'picture' || x.kind === 'place' ? 'image' : 'textBox'} size={20} />
                <span className="ellipsis" dir="auto">
                  {partName(x)}
                </span>
                {x.locked ? <Icon name="lock" size={16} /> : !off && <Icon name="chevronRight" size={18} />}
              </button>
            </li>
          ))}
          {!parts.length && <li className="muted ph-none">This slide has no words or photos to change.</li>}
        </ul>
      </div>
      <footer className="ph-foot">
        {!closed && (
          <div className="ph-acts" role="group" aria-label="This slide">
            <Act icon="arrowUp" label="Earlier" off={off || at === 0} onPress={() => move(-1)} />
            <Act
              icon="arrowDown"
              label="Later"
              off={off || at === slides.length - 1}
              onPress={() => move(1)}
            />
            <Act
              icon={slide.hidden ? 'eye' : 'eyeOff'}
              label={slide.hidden ? 'Show' : 'Hide'}
              off={off}
              onPress={() => skipSlides([slide.id], !slide.hidden)}
            />
            <Act icon="copy" label="Duplicate" off={off} onPress={() => duplicateSlides([slide.id])} />
          </div>
        )}
        <Strip p={p} slides={slides} open={slide.id} />
      </footer>
    </>
  );
}

const partName = (x: Part): string =>
  x.kind === 'picture'
    ? x.label || 'Photo'
    : x.kind === 'place'
      ? 'Add a photo here'
      : x.label || 'Empty text box';

function Act(props: {
  icon: 'arrowUp' | 'arrowDown' | 'eye' | 'eyeOff' | 'copy';
  label: string;
  off: boolean;
  onPress: () => void;
}) {
  return (
    <button type="button" className="ghost ph-act" disabled={props.off} onClick={props.onPress}>
      <Icon name={props.icon} size={20} />
      <span>{props.label}</span>
    </button>
  );
}

/** What waits, where it is, and the ways out beside Done (design/28 §17.4). */
function WaitsBar({ id, live }: { id: string; live: boolean }) {
  const place = useDraftPlace((s) => s[id]);
  const base = useEditor((s) => s.base);
  const draft = useEditor((s) => s.draft);
  const [looking, setLooking] = useState(false);
  const discard = async () => {
    if (
      await confirmDialog(
        'Discard your changes?',
        'What you changed here is not in the deck yet. It cannot be brought back.',
        'Discard',
        true,
      )
    ) {
      setLooking(false);
      await discardDraft(id);
    }
  };
  const where = !keepsDrafts()
    ? 'Kept on this phone only.'
    : place?.at === 'hub'
      ? 'Kept for you on every device you sign in on.'
      : place?.at === 'here'
        ? place.why
          ? `Kept on this phone only: ${place.why}`
          : 'Kept on this phone until the hub answers.'
        : 'Keeping it…';
  return (
    <>
      <div className="ph-note ph-waits" role="status" data-draft-waits={place?.at ?? 'here'}>
        <span className="grow">
          <b>Not in the deck yet.</b>{' '}
          {live ? 'The service with this deck is live: press Done when it has ended.' : where}
        </span>
        <button type="button" className="small" onClick={() => setLooking(true)}>
          See changes
        </button>
        <button type="button" className="small ghost" onClick={() => void discard()}>
          Discard
        </button>
      </div>
      {looking && base && draft && (
        <DraftChanges base={base} draft={draft} onClose={() => setLooking(false)} />
      )}
    </>
  );
}

/** The slide as it is drawn, with a place to tap over each part. The list under it is the same for everyone else. */
function SlideView({
  p,
  slide,
  parts,
  onPart,
}: {
  p: Presentation;
  slide: Slide;
  parts: readonly Part[];
  onPart: (x: Part) => void;
}) {
  const start = useRef<{ x: number; y: number }>(undefined);
  const boxes = new Map(slide.objects.map((o) => [o.id, o.box]));
  const step = (n: number) => {
    const all = slidesOf(p);
    const next = all[all.findIndex((s) => s.id === slide.id) + n];
    if (next) selectSlide(next.id);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a swipe is the Previous and Next buttons over again
    <div
      className="ph-slide"
      onTouchStart={(e) => {
        const t = e.touches[0];
        start.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : undefined;
      }}
      onTouchEnd={(e) => {
        const from = start.current;
        const t = e.changedTouches[0];
        if (!from || !t) return;
        const dx = t.clientX - from.x;
        if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(t.clientY - from.y)) step(dx < 0 ? 1 : -1);
      }}
    >
      <SlidePic slide={slide} deck={p} width={960} />
      {parts
        .filter((x) => !x.locked && x.kind !== 'cell')
        .map((x) => (
          <span
            key={x.key}
            className="ph-spot"
            aria-hidden="true"
            style={spot(boxes.get(x.id)!)}
            onClick={() => onPart(x)}
          />
        ))}
    </div>
  );
}
const spot = (b: SlideObject['box']) => ({
  left: `${(b.x / 1920) * 100}%`,
  top: `${(b.y / 1080) * 100}%`,
  width: `${(b.w / 1920) * 100}%`,
  height: `${(b.h / 1080) * 100}%`,
  ...(b.rotation ? { transform: `rotate(${b.rotation}deg)` } : {}),
});

function Strip({ p, slides, open }: { p: Presentation; slides: readonly Slide[]; open: string }) {
  const box = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the open slide is kept in sight, also when it moves
  useEffect(() => {
    const el = box.current;
    const at = el?.querySelector<HTMLElement>('[aria-current]');
    if (el && at) el.scrollLeft = at.offsetLeft - (el.clientWidth - at.offsetWidth) / 2;
  }, [open, slides]);
  return (
    <div ref={box} className="ph-strip" role="group" aria-label="All slides">
      {slides.map((s, i) => (
        <button
          key={s.id}
          type="button"
          aria-label={`Slide ${i + 1}${s.hidden ? ', hidden' : ''}`}
          aria-current={s.id === open || undefined}
          className={s.hidden ? 'hidden-slide' : ''}
          onClick={() => selectSlide(s.id)}
        >
          <SlidePic slide={s} deck={p} width={160} />
          <span className="ph-n">{i + 1}</span>
        </button>
      ))}
    </div>
  );
}
