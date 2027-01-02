import type { Presentation, Slide, SlideObject } from '@ordo/domain';
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useAppMode } from '../../components/appMode.ts';
import { Icon } from '../../components/Icons.tsx';
import { useLiveIds, useResetScroll } from '../../hooks.ts';
import { onBackLinkClick, useHistoryLayer } from '../../lib/useHistoryLayer.ts';
import { heldBy, useLocks } from '../../state/slideLocks.ts';
import { toast } from '../../state/toasts.ts';
import { ClosedBar, NotYoursBar } from '../../views/editor/ClosedBar.tsx';
import { LayoutTiles, LockBar, PeopleHere, SlidePic } from '../../views/editor/DeckTools.tsx';
import { change, selectObject, selectSlide, useEditor } from '../../views/editor/editorStore.ts';
import {
  DraftConfirmModal,
  DraftHeaderTitle,
  type DraftModalMode,
  Steps,
  useDraftEditing,
  useSavedBanner,
} from '../../views/editor/phone/PhoneParts.tsx';
import { useLowerThan, useViewportHeight } from '../../components/viewport.ts';
import { done } from '../../views/editor/phoneDraft.ts';
import { duplicateOnPhone } from '../../views/editor/phone/phoneSlides.ts';
import { deleteSlideAction } from '../../views/editor/slideActions.ts';
import { skipSlides } from '../../views/editor/slidePicks.ts';
import { useClosed } from '../../views/editor/useDeckEditing.ts';
import './phone.css';
import { dialog, page } from '../pages.tsx';
import { type Part, partsOf, shiftSlide, slidesOf } from './phoneEdit.ts';
import { PhonePhoto } from './PhonePhoto.tsx';
import { TemplateSlides } from './TemplateSlides.tsx';
import { PhoneSheet } from './PhoneSheet.tsx';
import { PhoneWords } from './PhoneWords.tsx';

const PhoneBoxes = page(
  'edit',
  () => import('./PhoneBoxes.tsx'),
  (m) => m.default,
);
const PhoneHistory = dialog(
  'history',
  'Version history',
  () => import('../../views/editor/phone/PhoneHistory.tsx'),
  (m) => m.default,
);

/** With less height than this the header, the field and its tools leave no room for a slide that could be read. */
const LOW_PX = 260;

/**
 * A deck on a phone (design/28 §17.3 to §17.5): its slides, and their words, photos and order. The slide is a drawn
 * picture; what can be changed is tapped on it or in the list under it. There is no canvas, so nothing here may load
 * Konva (test/phoneImports.test.ts). A change waits as a draft until Done.
 */
export default function PhoneEditor({ id, notice }: { id: string; notice?: ReactNode }) {
  const p = useEditor((s) => (s.id === id ? s.draft : undefined));
  const loadError = useEditor((s) => s.loadError);
  const closed = useClosed(id);
  const opened = useDraftEditing(id, !closed);
  useViewportHeight();
  const low = useLowerThan(LOW_PX);
  const [part, setPart] = useState<Pick<Part, 'key' | 'id' | 'kind' | 'cell'>>();
  const [initialTap, setInitialTap] = useState<{ x: number; y: number }>();
  const [boxes, setBoxes] = useState(false);
  const slideId = useEditor((s) => s.slideId);

  const slides = useMemo(() => (p ? slidesOf(p) : []), [p]);
  const slide = slides.find((s) => s.id === slideId) ?? slides[0];
  // A part that went (undo, somebody else's save) closes with its page.
  const parts = useMemo(() => (slide ? partsOf(slide) : []), [slide]);
  const open = part && parts.find((x) => x.key === part.key);
  const kind = open?.kind;
  const asText = kind === 'text' || kind === 'cell';
  const backFromBoxes = () => {
    setBoxes(false);
    selectObject(undefined);
  };
  const backFromPart = () => {
    setInitialTap(undefined);
    setPart(undefined);
    selectObject(undefined);
  };
  // Push history layers in drill-down order (Boxes -> Words/Photo) so native Back
  // returns one step along the user's path instead of jumping back to Decks home.
  useHistoryLayer(!!p && !!slide && opened && boxes, backFromBoxes);
  useHistoryLayer(!!p && !!slide && opened && !!open, backFromPart);

  if (!p || !slide || !opened)
    return (
      <div className="ph-ed">
        {notice}
        <header className="ph-top">
          <Back />
        </header>
        <div className="center muted" role="status">
          {loadError ? `This deck could not be opened: ${loadError}` : 'Opening…'}
        </div>
      </div>
    );
  const pick = (x: Pick<Part, 'key' | 'id' | 'kind' | 'cell'>, tap?: { x: number; y: number }) => {
    selectObject(x.id);
    if (x.cell !== undefined) useEditor.setState({ cell: x.cell, cellRange: undefined });
    setInitialTap(tap);
    setPart(x);
  };
  return (
    <div
      className="ph-ed"
      data-phone-editor={open ? kind : boxes ? 'boxes' : 'slides'}
      data-low={(low && asText) || undefined}
    >
      {notice}
      {open && asText ? (
        <PhoneWords
          key={open.key}
          p={p}
          slide={slide}
          part={open}
          closed={!!closed}
          initialTap={initialTap}
          onBack={backFromPart}
        />
      ) : open ? (
        <PhonePhoto key={open.id} slide={slide} part={open} closed={!!closed} onBack={backFromPart} />
      ) : boxes ? (
        <PhoneBoxes
          key={slide.id}
          p={p}
          slide={slide}
          closed={!!closed}
          onOpen={pick}
          onBack={backFromBoxes}
        />
      ) : (
        <SlidesPage
          p={p}
          slides={slides}
          slide={slide}
          parts={parts}
          onPart={pick}
          onBoxes={() => setBoxes(true)}
        />
      )}
    </div>
  );
}

const Back = ({ onDirty }: { onDirty?: () => void }) => (
  <a
    className="ph-icon"
    href="#/"
    aria-label="Back to decks"
    onClick={(e) => {
      if (onDirty) {
        e.preventDefault();
        onDirty();
        return;
      }
      onBackLinkClick('#/')(e);
    }}
  >
    <Icon name="chevronLeft" size={24} />
  </a>
);

function SlidesPage({
  p,
  slides,
  slide,
  parts,
  onPart,
  onBoxes,
}: {
  p: Presentation;
  slides: readonly Slide[];
  slide: Slide;
  parts: readonly Part[];
  onPart: (x: Part, tap?: { x: number; y: number }) => void;
  onBoxes: () => void;
}) {
  const id = p.id;
  const app = useAppMode();
  const [sheet, setSheet] = useState<'new' | 'layout' | 'deck' | 'history' | 'present'>();
  const shut = () => setSheet(undefined);
  const closed = useClosed(id);
  const live = useLiveIds().has(id);
  const dirty = useEditor((s) => s.dirty);
  const saving = useEditor((s) => s.saving);
  const notYours = useEditor((s) => s.notYours);
  const [busy, setBusy] = useState(false);
  const [savedText, flashSaved] = useSavedBanner();
  const [confirmMode, setConfirmMode] = useState<DraftModalMode>();
  const locks = useLocks();
  const held = !!heldBy(slide.id, locks) || locks.settling;
  const off = !!closed || held;
  const at = slides.indexOf(slide);
  const bodyRef = useResetScroll<HTMLDivElement>(slide.id);
  const presentOpts = app.phonePresentItems?.(id, slide.id) ?? [];
  const go = (n: number) => {
    const next = slides[at + n];
    if (next) selectSlide(next.id);
  };
  const finish = async () => {
    setBusy(true);
    const ok = await done(id);
    setBusy(false);
    if (ok) flashSaved('Saved to deck');
    return ok;
  };
  const move = (dir: -1 | 1) => change((q) => shiftSlide(q, slide.id, dir), { lockExempt: 'slide' });
  const isDirty = !closed && dirty;
  const showSaved = !isDirty && !!savedText;
  return (
    <>
      <header className={`ph-top${isDirty ? ' is-dirty' : showSaved ? ' is-saved' : ''}`}>
        <Back onDirty={isDirty ? () => setConfirmMode('leave') : undefined} />
        <DraftHeaderTitle
          id={id}
          title={p.title}
          dirty={isDirty}
          savedText={savedText}
          onReview={() => setConfirmMode('save')}
        />
        {presentOpts.length > 0 && (
          <button
            type="button"
            className={`ghost ph-icon${closed ? '' : ' ph-wide'}`}
            aria-label="Present"
            aria-haspopup="dialog"
            onClick={() => setSheet('present')}
          >
            <Icon name="play" size={20} />
          </button>
        )}
        {!closed && (
          <>
            <Steps off={false} />
            <button
              type="button"
              className="ghost ph-icon"
              aria-label="Deck settings"
              aria-haspopup="dialog"
              onClick={() => setSheet('deck')}
            >
              <Icon name="moreHorizontal" size={22} />
            </button>
            <button
              type="button"
              className={showSaved ? 'ph-done is-saved' : 'primary ph-done'}
              disabled={!dirty || busy || saving}
              onClick={() => setConfirmMode('save')}
            >
              {busy ? 'Saving…' : showSaved ? '✓ Saved' : 'Done'}
            </button>
          </>
        )}
      </header>
      <div ref={bodyRef} className="ph-body">
        {closed ? (
          <ClosedBar p={p} why={closed} unsaved={dirty} />
        ) : (
          <>
            {notYours && dirty && !saving && <NotYoursBar p={p} />}
            {!dirty && live && (
              <div className="ph-note" role="status" data-live-banner>
                The service that is live keeps an earlier version of this deck. What you change is for next
                time.
              </div>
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
            <Act icon="copy" label="Duplicate" off={off} onPress={() => duplicateOnPhone(slide)} />
            <Act icon="grid" label="Layout" off={off} onPress={() => setSheet('layout')} />
            <Act icon="arrange" label="Boxes" off={off} onPress={onBoxes} />
          </div>
        )}
        <Strip p={p} slides={slides} open={slide.id} onNew={off ? undefined : () => setSheet('new')} />
      </footer>
      {(sheet === 'new' || sheet === 'layout') && (
        <PhoneSheet title={sheet === 'new' ? 'New slide' : 'Layout'} onClose={shut}>
          <div className="layout-pop ph-layouts">
            <LayoutTiles p={p} apply={sheet === 'layout'} onDone={shut} />
            {sheet === 'new' && <TemplateSlides p={p} onDone={shut} />}
          </div>
        </PhoneSheet>
      )}
      {sheet === 'deck' && (
        <DeckSheet
          p={p}
          slide={slide}
          n={at + 1}
          held={held}
          onPresent={presentOpts.length > 0 ? () => setSheet('present') : undefined}
          onHistory={() => setSheet('history')}
          onClose={shut}
        />
      )}
      {sheet === 'history' && <PhoneHistory id={id} readOnly={!!closed} onClose={shut} />}
      <DraftConfirmModal
        id={id}
        mode={confirmMode}
        busy={busy}
        onMode={setConfirmMode}
        onSave={finish}
        onLeave={() => {
          window.location.hash = '#/';
        }}
      />
      {sheet === 'present' && (
        <PhoneSheet title="Present" onClose={shut}>
          <div className="ph-tools">
            {presentOpts.map((opt) => (
              <button
                key={String(opt.label)}
                type="button"
                onClick={() => {
                  shut();
                  opt.onSelect();
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </PhoneSheet>
      )}
    </>
  );
}

const partName = (x: Part): string =>
  x.kind === 'picture'
    ? x.label || 'Photo'
    : x.kind === 'place'
      ? 'Add a photo here'
      : x.label || (x.asks ? `Empty: ${x.asks}` : 'Empty text box');

function Act(props: {
  icon: 'arrowUp' | 'arrowDown' | 'eye' | 'eyeOff' | 'copy' | 'grid' | 'arrange';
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
  onPart: (x: Part, tap?: { x: number; y: number }) => void;
}) {
  const start = useRef<{ x: number; y: number }>(undefined);
  const stageRef = useRef<HTMLDivElement>(null);
  const boxes = new Map(slide.objects.map((o) => [o.id, o.box]));
  const step = (n: number) => {
    const all = slidesOf(p);
    const next = all[all.findIndex((s) => s.id === slide.id) + n];
    if (next) selectSlide(next.id);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a swipe is the Previous and Next buttons over again
    <div
      ref={stageRef}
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
            onClick={(e) => {
              const rect = stageRef.current?.getBoundingClientRect();
              const tap =
                rect && rect.width > 0 && rect.height > 0
                  ? {
                      x: ((e.clientX - rect.left) / rect.width) * 1920,
                      y: ((e.clientY - rect.top) / rect.height) * 1080,
                    }
                  : undefined;
              onPart(x, tap);
            }}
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

/** The deck's name and its history, and the one thing for a slide that has no place in the row under it. */
function DeckSheet(props: {
  p: Presentation;
  slide: Slide;
  n: number;
  held: boolean;
  /** Under 360 px the header has no room for Present, so it is here. */
  onPresent?: () => void;
  onHistory: () => void;
  onClose: () => void;
}) {
  const { p, slide } = props;
  return (
    <PhoneSheet title="Deck" onClose={props.onClose}>
      <div className="ph-tools">
        <label className="field">
          <span>Name</span>
          <input
            value={p.title}
            maxLength={1000}
            onChange={(e) => {
              const title = e.target.value;
              change((q) => ({ ...q, title }), 'title');
            }}
          />
        </label>
        {props.onPresent && (
          <button type="button" className="ph-narrow" aria-haspopup="dialog" onClick={props.onPresent}>
            <Icon name="play" size={18} /> Present…
          </button>
        )}
        <button type="button" onClick={props.onHistory}>
          <Icon name="history" size={18} /> Version history…
        </button>
        <button
          type="button"
          className="danger"
          disabled={props.held}
          onClick={() => {
            if (deleteSlideAction(slide.id)) toast('The slide is deleted. Undo brings it back.', 'info');
            props.onClose();
          }}
        >
          <Icon name="trash" size={18} /> Delete slide {props.n}
        </button>
      </div>
    </PhoneSheet>
  );
}

function Strip({
  p,
  slides,
  open,
  onNew,
}: {
  p: Presentation;
  slides: readonly Slide[];
  open: string;
  onNew?: () => void;
}) {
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
        <Fragment key={s.id}>
          <button
            type="button"
            aria-label={`Slide ${i + 1}${s.hidden ? ', hidden' : ''}`}
            aria-current={s.id === open || undefined}
            className={s.hidden ? 'hidden-slide' : ''}
            onClick={() => selectSlide(s.id)}
          >
            <SlidePic slide={s} deck={p} width={160} />
            <span className="ph-n">{i + 1}</span>
          </button>
          {/* A new slide goes after the open one, so its button is there. */}
          {onNew && s.id === open && (
            <button type="button" className="ph-new" aria-label="New slide" onClick={onNew}>
              <Icon name="plus" size={22} />
            </button>
          )}
        </Fragment>
      ))}
    </div>
  );
}
