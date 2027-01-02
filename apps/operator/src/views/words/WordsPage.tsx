import { firstText, type Presentation, type Slide, type TextObject, showsDeck } from '@ordo/domain';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { DialogHost } from '../../components/DialogHost.tsx';
import { Icon } from '../../components/Icons.tsx';
import { PageHost } from '../../components/PageHost.tsx';
import { useLiveIds } from '../../hooks.ts';
import { chunk } from '../../pages.ts';
import { thumbs } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { heldBy, useLocks } from '../../state/slideLocks.ts';
import { goBack } from '../compact/trail.ts';
import { BackgroundPicker } from '../editor/BackgroundPicker.tsx';
import { ClosedBar, NotYoursBar } from '../editor/ClosedBar.tsx';
import { LockBar } from '../editor/DeckTools.tsx';
import { change, useEditor } from '../editor/editorStore.ts';
import { FindReplaceDialog, NO_QUERY } from '../editor/FindReplaceDialog.tsx';
import { LookPreviews } from '../editor/LookPreviews.tsx';
import { mergePair, resetSlideToTheme, setTitleSlide, updateSlide } from '../editor/ops.ts';
import {
  DraftConfirmModal,
  DraftHeaderTitle,
  type DraftModalMode,
  Steps,
  useDraftEditing,
  useSavedBanner,
} from '../editor/phone/PhoneParts.tsx';
import { duplicateOnPhone } from '../editor/phone/phoneSlides.ts';
import { useKeyboardUp, useViewportHeight } from '../../components/viewport.ts';
import { done } from '../editor/phoneDraft.ts';
import { ReflowLines } from '../editor/ReflowLines.tsx';
import { deleteSlideAction, mergeSlidesAction, themeNow } from '../editor/slideActions.ts';
import { canShiftSlide, shiftSlide, skipSlides } from '../editor/slidePicks.ts';
import { SongInfoFields, TitleField } from '../editor/SongInfoFields.tsx';
import { scriptEdits, SongScript } from '../editor/SongScript.tsx';
import { scriptLines, scriptText, twoLinePieces } from '../editor/songScript.ts';
import { ThemeControl } from '../editor/ThemeControl.tsx';
import { useClosed } from '../editor/useDeckEditing.ts';
import './words.css';

// Not React.lazy: one that cannot be loaded, as the hub is away, would take the page with it (design/28 §17).
const ORDER = chunk('./SongOrder.tsx', () => import('./SongOrder.tsx').then((m) => m.default));
const HISTORY = chunk('../editor/phone/PhoneHistory.tsx', () =>
  import('../editor/phone/PhoneHistory.tsx').then((m) => m.default),
);
const DECK = chunk('./DeckLightEditor.tsx', () => import('./DeckLightEditor.tsx').then((m) => m.default));

/**
 * The words of a song — or light text/notes editing of a non-song deck — on a phone (design/28 §2.7, §17.6):
 * What is changed waits as a draft until Done/Save. There is no canvas here, and nothing on this page may load
 * one (test/phoneImports.test.ts).
 */
export function WordsPage({ id }: { id: string }) {
  const p = useEditor((s) => (s.id === id ? s.draft : undefined));
  const loadError = useEditor((s) => s.loadError);
  const closed = useClosed(id);
  const opened = useDraftEditing(id, !closed);
  useViewportHeight();
  if (p && opened && p.kind === 'song') return <Words p={p} />;
  if (p && opened)
    return (
      <PageHost
        name="words"
        chunk={DECK}
        props={{ p }}
        loading={
          <div className="ph-ed">
            <div className="center muted">Opening…</div>
          </div>
        }
        part="alone"
        above={
          <header className="ph-top">
            <Back id={id} />
          </header>
        }
      />
    );
  return (
    <div className="ph-ed">
      <header className="ph-top">
        <Back id={id} />
      </header>
      <div className="center muted" role="status">
        {loadError ? `This deck could not be opened: ${loadError}` : 'Opening…'}
      </div>
    </div>
  );
}

const Back = ({ id, onDirty }: { id: string; onDirty?: () => void }) => (
  <button
    type="button"
    className="ghost ph-icon"
    aria-label="Back"
    onClick={() => (onDirty ? onDirty() : goBack({ name: 'edit', id }))}
  >
    <Icon name="chevronLeft" size={24} />
  </button>
);

type Sheet = 'song' | 'slide' | 'screens' | 'order' | 'history' | undefined;

function Words({ p }: { p: Presentation }) {
  const { id } = p;
  const closed = useClosed(id);
  const live = useLiveIds().has(id);
  const dirty = useEditor((s) => s.dirty);
  const saving = useEditor((s) => s.saving);
  const notYours = useEditor((s) => s.notYours);
  const slideId = useEditor((s) => s.slideId);
  const plans = useLibrary((s) => s.data.plans.filter((x) => showsDeck(x, id)).length);
  const [busy, setBusy] = useState(false);
  const [savedText, flashSaved] = useSavedBanner();
  const [confirmMode, setConfirmMode] = useState<DraftModalMode>();
  const [sheet, setSheet] = useState<Sheet>();
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState(NO_QUERY);
  const [previewingTitle, setPreviewingTitle] = useState(false);
  const up = useKeyboardUp();
  const body = useRef<HTMLDivElement>(null);
  const slides = useMemo(() => p.sections.flatMap((s) => s.slides), [p]);
  const slide = slides.find((s) => s.id === slideId) ?? slides[0];
  const locks = useLocks();
  const held = !!slide && (!!heldBy(slide.id, locks) || locks.settling);
  const off = !!closed;
  const edits = scriptEdits(off || held, () => setPreviewingTitle(false));
  const lines = slide ? scriptLines(scriptText(slide)).length : 0;
  useGrowingFields(body, p);
  // The keyboard took part of the page away: the words that are typed stay in sight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when it opens and closes
  useEffect(() => {
    const el = document.activeElement;
    if (el instanceof HTMLElement && body.current?.contains(el)) el.scrollIntoView({ block: 'nearest' });
  }, [up]);

  const finish = async () => {
    setBusy(true);
    const ok = await done(id);
    setBusy(false);
    if (ok) flashSaved('Saved to song');
    return ok;
  };
  const isDirty = !closed && dirty;
  const showSaved = !isDirty && !!savedText;
  return (
    <div className="ph-ed ph-song" data-words-page>
      <header className={`ph-top${isDirty ? ' is-dirty' : showSaved ? ' is-saved' : ''}`}>
        <Back id={id} onDirty={isDirty ? () => setConfirmMode('leave') : undefined} />
        <DraftHeaderTitle
          id={id}
          title={p.title || 'Untitled song'}
          dirty={isDirty}
          savedText={savedText}
          onReview={() => setConfirmMode('save')}
        />
        {!closed && (
          <>
            <Steps off={false} />
            <button
              type="button"
              className="ghost ph-icon"
              aria-label="Song settings"
              aria-haspopup="dialog"
              onClick={() => setSheet('song')}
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
      <div className="ph-body" ref={body}>
        {closed ? (
          <ClosedBar p={p} why={closed} unsaved={dirty} />
        ) : (
          <>
            {notYours && dirty && !saving && <NotYoursBar p={p} />}
            {!dirty && live && (
              <div className="ph-note" role="status" data-live-banner>
                The service that is live keeps an earlier version of this song. What you change is for next
                time.
              </div>
            )}
            {plans > 1 && (
              <p className="muted small" data-used-in={plans}>
                Used in {plans} plans. What you change here changes in all of them.
              </p>
            )}
            <LockBar slideId={slide?.id} />
          </>
        )}
        <SongScript
          p={p}
          readOnly={off}
          selected={slide?.id}
          previewingTitle={previewingTitle}
          setPreviewingTitle={setPreviewingTitle}
          onSongInfo={() => setSheet('song')}
          onNoTitleSlide={() => change((q) => setTitleSlide(q, false))}
          onSlideMore={() => setSheet('slide')}
        />
      </div>
      {slide && (
        <footer className="ph-foot">
          <FitNote p={p} slide={slide} />
          {!up && !previewingTitle && (
            <div className="ph-meter-row">
              <span className={`ph-meter-pill ${lines > 2 ? 'warn' : 'ok'}`} data-wrap-meter>
                {lines > 2
                  ? `${lines} lines · Exceeds 2-line livestream`
                  : `${lines} ${lines === 1 ? 'line' : 'lines'} · Fits all screens`}
              </span>
              <button
                type="button"
                className="ghost ph-preview-btn"
                aria-label="This slide on every screen"
                onClick={() => setSheet('screens')}
              >
                Preview ›
              </button>
            </div>
          )}
          {!off && (
            <div className="ph-bar" role="toolbar" aria-label="This slide">
              <BarButton
                label="Split here"
                icon="scissors"
                off={held || !lines}
                onPress={() => edits.splitAtCursor(slide.id)}
              />
              <BarButton
                label="Auto-split"
                icon="list"
                off={held || lines < 3}
                onPress={() => edits.splitInto(slide.id, twoLinePieces)}
              />
              {up ? (
                <BarButton
                  label="Done"
                  icon="check"
                  off={false}
                  onPress={() => {
                    (document.activeElement as HTMLElement | null)?.blur();
                  }}
                />
              ) : (
                <BarButton
                  label="More"
                  icon="moreHorizontal"
                  off={false}
                  onPress={() => {
                    (document.activeElement as HTMLElement | null)?.blur();
                    setSheet('slide');
                  }}
                />
              )}
            </div>
          )}
        </footer>
      )}
      {sheet === 'song' && (
        <SongSheet
          p={p}
          readOnly={off}
          onClose={() => setSheet(undefined)}
          onFind={() => {
            setSheet(undefined);
            setFinding(true);
          }}
          onSheet={setSheet}
        />
      )}
      {sheet === 'slide' && slide && (
        <SlideSheet p={p} slide={slide} off={off || held} onClose={() => setSheet(undefined)} />
      )}
      {sheet === 'screens' && slide && (
        <Dialog title="On every screen" onClose={() => setSheet(undefined)}>
          <LookPreviews presentation={p} slideId={slide.id} compact />
        </Dialog>
      )}
      <DraftConfirmModal
        id={id}
        mode={confirmMode}
        busy={busy}
        onMode={setConfirmMode}
        onSave={finish}
        onLeave={() => goBack({ name: 'edit', id })}
      />
      {sheet === 'order' && (
        <DialogHost
          chunk={ORDER}
          props={{ p, readOnly: off, onClose: () => setSheet(undefined) }}
          name="order"
          title="Order"
          loading={null}
        />
      )}
      {sheet === 'history' && (
        <DialogHost
          chunk={HISTORY}
          props={{ id, readOnly: off, onClose: () => setSheet(undefined) }}
          name="history"
          title="Version history"
          loading={null}
        />
      )}
      {finding && (
        <FindReplaceDialog
          readOnly={off}
          view="script"
          query={query}
          onQuery={setQuery}
          onClose={() => setFinding(false)}
        />
      )}
    </div>
  );
}

function BarButton(props: {
  label: string;
  icon: 'scissors' | 'list' | 'moreHorizontal' | 'check';
  off: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      className="ghost ph-tool ph-worded"
      disabled={props.off}
      // The cursor stays in the words, and with it the keyboard.
      onMouseDown={(e) => e.preventDefault()}
      onClick={props.onPress}
    >
      <Icon name={props.icon} size={18} />
      <span>{props.label}</span>
    </button>
  );
}

/** Words that do not fit their box, asked of the thumbnail worker, which has the text engine and the fonts. */
function FitNote({ p, slide }: { p: Presentation; slide: Slide }) {
  const text = slide.objects.find((o): o is TextObject => o.type === 'text' && o.id === slide.lyricObjectId);
  const [cut, setCut] = useState(false);
  useEffect(() => {
    if (!text || !firstText(slide)) return setCut(false);
    let left = false;
    const timer = setTimeout(() => void thumbs.fit(text, p.id).then((fits) => !left && setCut(!fits)), 300);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [text, slide, p.id]);
  return (
    <div role="status" data-fit-note>
      {cut && (
        <p className="ph-cut">
          These words do not fit on the slide. Split or shorten them, or make the box larger on a computer.
        </p>
      )}
    </div>
  );
}

/** Fields as high as their words, long lines that wrap included (`field-sizing` where the browser has it). */
function useGrowingFields(root: { current: HTMLElement | null }, p: Presentation): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the words change
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || CSS.supports('field-sizing', 'content')) return;
    const fit = () => {
      for (const t of el.querySelectorAll<HTMLTextAreaElement>('textarea')) {
        t.style.height = 'auto';
        t.style.height = `${t.scrollHeight + 2}px`;
      }
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [p]);
}

function SongSheet(props: {
  p: Presentation;
  readOnly: boolean;
  onClose: () => void;
  onFind: () => void;
  onSheet: (s: Sheet) => void;
}) {
  const { p, readOnly } = props;
  return (
    <Dialog title="Song settings" onClose={props.onClose}>
      <div className="ph-settings" data-song-sheet>
        <button type="button" onClick={() => props.onSheet('order')}>
          <Icon name="arrange" size={18} /> Order…
        </button>
        <button type="button" onClick={props.onFind}>
          <Icon name="search" size={18} /> Find and replace…
        </button>
        <button type="button" onClick={() => props.onSheet('history')}>
          <Icon name="history" size={18} /> Version history…
        </button>
        <Part title="Theme">
          <ThemeControl p={p} readOnly={readOnly} />
        </Part>
        <Part title="Background">
          <BackgroundPicker
            value={p.backgroundMediaId}
            disabled={readOnly}
            onChange={(bg) => change((q) => ({ ...q, backgroundMediaId: bg }))}
          />
        </Part>
        <ReflowLines p={p} readOnly={readOnly} />
        <label className="row">
          <input
            type="checkbox"
            checked={!!p.meta.titleSlide}
            disabled={readOnly}
            onChange={(e) => {
              const on = e.target.checked;
              change((q) => setTitleSlide(q, on));
            }}
          />
          Start with a title slide, made from the song info
        </label>
        <Part title="Song info">
          <TitleField p={p} readOnly={readOnly} />
          <SongInfoFields p={p} readOnly={readOnly} />
        </Part>
      </div>
    </Dialog>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="col">
    <h4>{title}</h4>
    {children}
  </section>
);

/** What a computer has in a slide's right-click menu, as far as a phone may do it. */
function SlideSheet({
  p,
  slide,
  off,
  onClose,
}: {
  p: Presentation;
  slide: Slide;
  off: boolean;
  onClose: () => void;
}) {
  const { id } = slide;
  const step = (by: -1 | 1) =>
    canShiftSlide(p, id, by)
      ? () => change((q) => shiftSlide(q, id, by), { lockExempt: 'slide' })
      : undefined;
  const pair = mergePair(p, id);
  const next = pair?.[1];
  const act = (
    label: string,
    icon: Parameters<typeof Icon>[0]['name'],
    run?: () => unknown,
    danger = false,
  ) => (
    <button
      type="button"
      className={danger ? 'danger' : ''}
      disabled={off || !run}
      onClick={() => {
        run?.();
        onClose();
      }}
    >
      <Icon name={icon} size={18} /> {label}
    </button>
  );
  const n = p.sections.flatMap((s) => s.slides).findIndex((s) => s.id === id) + 1;
  return (
    <Dialog title={`Slide ${n}`} onClose={onClose}>
      <div className="ph-settings" data-slide-sheet>
        {act(slide.hidden ? 'Show everywhere' : 'Hide everywhere', slide.hidden ? 'eye' : 'eyeOff', () =>
          skipSlides([id], !slide.hidden),
        )}
        {act('Duplicate', 'copy', () => duplicateOnPhone(slide))}
        {act('Move up', 'arrowUp', step(-1))}
        {act('Move down', 'arrowDown', step(1))}
        {act('Merge with next', 'arrange', next ? () => mergeSlidesAction(id) : undefined)}
        {!!slide.overrides?.length &&
          act('Reset to theme', 'theme', () =>
            change((q) => updateSlide(q, id, (s) => resetSlideToTheme(s, themeNow(q)))),
          )}
        {act('Delete', 'trash', () => deleteSlideAction(id), true)}
        <p className="muted small">
          Hiding or deleting a slide changes the song in every plan. Undo brings it back.
        </p>
      </div>
    </Dialog>
  );
}
