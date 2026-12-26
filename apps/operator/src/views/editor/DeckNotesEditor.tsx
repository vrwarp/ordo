import {
  dressedSlide,
  adaptStageRegions,
  arrangedSections,
  type Box,
  importedText,
  LOOK_STAGE,
  type Look,
  parseStageNoteLine,
  type Presentation,
  type PropBox,
  readableText,
  rgbaCss,
  type Slide,
  stageNotesEnabled,
  type TextStyle,
  withoutNoteLinks,
  scriptureOf,
} from '@ordo/domain';
import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useMediaLookup, useVisible } from '../../hooks.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { useClosed } from './useDeckEditing.ts';
import { useLibrary } from '../../state/library.ts';
import { selectSlide, useEditor } from './editorStore.ts';
import { NoteFormatButtons, setSlideNotes } from './NoteField.tsx';
import { useAppMode } from '../../components/appMode.ts';
import { handleSpeakerNoteKeyDown } from './noteEditing.ts';
import { addSlideAction } from './slideActions.ts';

/** A preacher's reading pace, words a minute: what the speaking times are reckoned with. */
const WORDS_PER_MINUTE = 135;
const PACE = `At ${WORDS_PER_MINUTE} words a minute`;

/** 1 word, 24 words, 1,240 words. */
const wordsText = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'}`;

const PLACEHOLDER = 'Click to add speaker notes… (**highlight**, • bullet, [PAUSE])';

function slideStageText(slide: Slide): string {
  const parts: string[] = [];
  for (const o of slide.objects) {
    if (o.type === 'text' && o.text.trim()) {
      const t = readableText(o).trim();
      if (t) parts.push(t);
    }
  }
  if (parts.length > 0) return parts.join('\n');
  const scripture = scriptureOf(slide)?.text.trim();
  if (scripture) return scripture;
  return importedText(slide).trim();
}

function boxStyle(b: Box): CSSProperties {
  return {
    left: b.x,
    top: b.y,
    width: b.w,
    height: b.h,
  };
}

function textStyleCss(s: TextStyle): CSSProperties {
  return {
    fontFamily: `"${s.fontFamily}", Inter, system-ui, sans-serif`,
    fontWeight: s.fontWeight,
    fontStyle: s.fontStyle,
    fontSize: s.fontSizePx,
    color: rgbaCss(s.color),
    lineHeight: s.lineHeight,
    letterSpacing: s.letterSpacing || undefined,
    textAlign: s.align,
    textTransform: s.transform === 'uppercase' ? 'uppercase' : undefined,
  };
}

function RichStageNotes(props: { text: string; placeholder: string }) {
  const trimmed = props.text.trim();
  if (!trimmed) {
    return <div className="ed-ms-stage-placeholder">{props.placeholder}</div>;
  }
  const paragraphs = props.text.replace(/\r\n?/g, '\n').split('\n');
  let linePos = 0;
  return (
    <div className="ed-ms-stage-notes-text">
      {paragraphs.map((p) => {
        const lineKey = `p-${linePos}`;
        linePos += p.length + 1;
        if (!p.trim()) {
          return <div key={lineKey} className="ed-ms-stage-para empty" />;
        }
        const parsed = parseStageNoteLine(p);
        if (parsed.plain) {
          return (
            <div key={lineKey} className="ed-ms-stage-para" dir="auto">
              {p}
            </div>
          );
        }
        let tokPos = 0;
        return (
          <div
            key={lineKey}
            className={parsed.bullet ? 'ed-ms-stage-para note-bullet' : 'ed-ms-stage-para'}
            dir="auto"
          >
            {parsed.bullet ? <span className="ed-stage-note-dot">{'• '}</span> : null}
            {parsed.tokens.map((tok) => {
              const tokKey = `t-${tokPos}`;
              tokPos += tok.text.length + 1;
              if (tok.kind === 'highlight') {
                return (
                  <strong key={tokKey} className="ed-stage-note-hl">
                    {tok.text}
                  </strong>
                );
              }
              if (tok.kind === 'cue') {
                return (
                  <span key={tokKey} className="ed-stage-note-cue">
                    {tok.text}
                  </span>
                );
              }
              return <Fragment key={tokKey}>{tok.text}</Fragment>;
            })}
          </div>
        );
      })}
    </div>
  );
}

function ManuscriptSlideRow(props: {
  slide: Slide;
  nextSlide?: Slide;
  presentation: Presentation;
  stageLook: Look;
  sectionLabel: string;
  slideNumber: number;
  selected: boolean;
  readOnly: boolean;
  onEditCanvas: () => void;
  onFieldFocus: () => void;
  registerTextarea: (slideId: string, el: HTMLTextAreaElement | null) => void;
  onStepSlide: (delta: -1 | 1) => void;
}) {
  const {
    slide,
    nextSlide,
    presentation: p,
    stageLook,
    sectionLabel,
    slideNumber,
    selected,
    readOnly,
    onEditCanvas,
  } = props;
  const media = useMediaLookup();
  const closed = useClosed(p.id);
  const [cardRef, visible] = useVisible<HTMLDivElement>();
  const stageFrameRef = useRef<HTMLDivElement | null>(null);
  const richClipRef = useRef<HTMLDivElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const [stageScale, setStageScale] = useState(0.32);
  const [editing, setEditing] = useState(false);
  const [overflows, setOverflows] = useState(false);

  const bgId = slide.backgroundMediaId ?? p.backgroundMediaId;
  const thumbUrl = useThumb(
    dressedSlide(p, slide),
    {
      isSong: false,
      presentationId: p.id,
      media,
      bg: bgId ? stillHash(media(bgId)) : undefined,
      width: 640,
    },
    visible,
  );

  const { decks } = useAppMode();
  const notes = slide.notes ?? '';
  const words = notes.trim() ? withoutNoteLinks(notes.trim()).split(/\s+/).length : 0;
  const currentText = useMemo(() => slideStageText(slide), [slide]);
  const nextText = useMemo(() => (nextSlide ? slideStageText(nextSlide) : ''), [nextSlide]);

  // The frame's width, so the 1920x1080 canvas in it scales to fit.
  useEffect(() => {
    const el = stageFrameRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setStageScale(w / 1920);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The Stage screen's regions as `apps/stage` and `text2d.ts` lay them out, always with the notes region, so a
  // slide without notes has a place to write them.
  const adapted = useMemo(() => {
    const fallbackRule = LOOK_STAGE.layers.slide;
    const rule = stageLook.layers.slide.mode === 'lyricOnly' ? stageLook.layers.slide : fallbackRule;
    const customNotes = stageLook.layers.props.style.notes;
    const defaultNotesBox: PropBox = customNotes ?? {
      fontFamily: rule.mode === 'lyricOnly' ? rule.style.fontFamily : 'Inter',
      fontWeight: 400,
      fontStyle: 'normal',
      fontSizePx: 32,
      color: { r: 235, g: 235, b: 235, a: 1 },
      align: 'left',
      valign: 'top',
      lineHeight: 1.2,
      letterSpacing: 0,
      padding: 8,
      transform: 'none',
      fill: { color: { r: 255, g: 255, b: 255, a: 0.1 }, radius: 10 },
      box: { x: 60, y: 972, w: 1800, h: 92, rotation: 0 },
    };
    return adaptStageRegions({
      preset: stageLook.layers.props.stagePreset,
      notesScale: stageLook.layers.props.notesScale,
      isSong: false,
      hasNotes: true,
      notesEnabled: true,
      hasCustomNotesStyle: Boolean(customNotes),
      current:
        rule.mode === 'lyricOnly' && rule.nonSong !== 'none' ? { box: rule.band, style: rule.style } : null,
      next:
        rule.mode === 'lyricOnly' && rule.nextSlide && p.kind !== 'loop'
          ? { box: rule.nextSlide.band, style: rule.nextSlide.style }
          : null,
      notes: defaultNotesBox,
    });
  }, [stageLook, p.kind]);

  // Detect whether the rich notes overflow the 1080p Stage notes box (where live Stage clips & fades).
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when notes or adapted box changes
  useLayoutEffect(() => {
    const clip = richClipRef.current;
    const inner = clip?.firstElementChild as HTMLElement | null;
    if (!clip || !inner) {
      setOverflows(false);
      return;
    }
    setOverflows(Boolean(notes.trim()) && inner.scrollHeight > clip.clientHeight + 2);
  }, [notes, adapted.notes]);

  const setNotes = (val: string, discrete = false) => {
    if (!readOnly) setSlideNotes(slide.id, val, discrete);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    handleSpeakerNoteKeyDown(e, {
      el: taRef.current,
      notes,
      readOnly,
      links: decks,
      commit: setNotes,
      onEscape: () => taRef.current?.blur(),
      onStepSlide: props.onStepSlide,
    });
  };

  const openCardMenu = (e: React.MouseEvent) => {
    selectSlide(slide.id);
    openContextMenu(
      e,
      [
        {
          label: 'Edit on canvas',
          onSelect: () => {
            selectSlide(slide.id);
            onEditCanvas();
          },
        },
        ...(notes.trim()
          ? [
              { kind: 'separator' as const },
              {
                label: 'Copy speaker notes',
                onSelect: () => void navigator.clipboard?.writeText?.(notes),
              },
              {
                label: 'Clear speaker notes',
                danger: true,
                disabled: readOnly,
                onSelect: () => setNotes(''),
              },
            ]
          : []),
      ],
      { ariaLabel: `Slide ${slideNumber} notes actions` },
    );
  };

  const placeholder = closed || readOnly ? 'No notes on this slide' : PLACEHOLDER;

  const notesRegion = adapted.notes;
  const notesFontCss = notesRegion ? textStyleCss(notesRegion) : undefined;

  return (
    <div
      ref={cardRef}
      data-manuscript-slide={slide.id}
      onClick={() => selectSlide(slide.id)}
      className={`ed-ms-card${selected ? ' sel' : ''}${slide.hidden ? ' hidden-slide' : ''}`}
    >
      {/* Left: the slide. */}
      <div className="ed-ms-main-pane" onContextMenu={openCardMenu}>
        <div className="ed-ms-pane-hdr">
          <div className="row" style={{ gap: 6, alignItems: 'center', minWidth: 0 }}>
            <span className="ed-ms-num-badge">#{slideNumber}</span>
            <span className="ed-ms-sec" title={sectionLabel}>
              {sectionLabel}
            </span>
            {slide.hidden && <span className="ed-ms-hidden-tag">Hidden</span>}
          </div>
          <button
            type="button"
            className="small ghost ed-ms-canvas-btn"
            onClick={(e) => {
              e.stopPropagation();
              selectSlide(slide.id);
              onEditCanvas();
            }}
          >
            Edit on canvas
          </button>
        </div>

        <div className="ed-ms-thumb-box">
          {thumbUrl ? (
            <img src={thumbUrl} alt={`Slide ${slideNumber}`} draggable={false} />
          ) : (
            <div className="ph" />
          )}
        </div>
      </div>

      {/* Right: the Stage screen, whose notes are the field. */}
      <div className="ed-ms-stage-pane">
        <div className="ed-ms-toolbar">
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="muted small">Stage screen</span>
            {words > 0 && (
              <span className="muted small" title={PACE}>
                {wordsText(words)} · about {Math.max(5, Math.round((words / WORDS_PER_MINUTE) * 60))} s
              </span>
            )}
            {overflows && (
              <span
                className="ed-ms-overflow-pill"
                title="These notes are taller than their box on the Stage screen, so the last lines fade out."
              >
                Too long for the Stage screen
              </span>
            )}
          </div>
          <NoteFormatButtons
            field={taRef}
            slideId={slide.id}
            notes={notes}
            disabled={readOnly}
            label={`Slide ${slideNumber} note formatting`}
          />
        </div>

        <div
          ref={stageFrameRef}
          className={`ed-ms-stage-frame${editing ? ' editing' : ''}`}
          style={{ background: rgbaCss(stageLook.clearColor) }}
        >
          <div
            className="ed-ms-stage-canvas"
            style={{
              transform: `scale(${stageScale})`,
              background: rgbaCss(stageLook.clearColor),
            }}
          >
            {adapted.current && (
              <div
                className="ed-ms-stage-region ed-ms-stage-current"
                style={{
                  ...boxStyle(adapted.current.box),
                  ...textStyleCss(adapted.current.style),
                  padding: adapted.current.style.padding,
                  background: adapted.current.style.fill
                    ? rgbaCss(adapted.current.style.fill.color)
                    : undefined,
                  borderRadius: adapted.current.style.fill?.radius,
                  justifyContent:
                    adapted.current.style.valign === 'middle'
                      ? 'center'
                      : adapted.current.style.valign === 'bottom'
                        ? 'flex-end'
                        : 'flex-start',
                }}
              >
                <div className="ed-ms-stage-slide-text" dir="auto">
                  {currentText || <span className="ed-ms-stage-empty-slide">(No words on this slide)</span>}
                </div>
              </div>
            )}

            {adapted.next && nextText && (
              <div
                className="ed-ms-stage-region ed-ms-stage-next"
                style={{
                  ...boxStyle(adapted.next.box),
                  ...textStyleCss(adapted.next.style),
                  padding: adapted.next.style.padding,
                  background: adapted.next.style.fill ? rgbaCss(adapted.next.style.fill.color) : undefined,
                  borderRadius: adapted.next.style.fill?.radius,
                  justifyContent:
                    adapted.next.style.valign === 'middle'
                      ? 'center'
                      : adapted.next.style.valign === 'bottom'
                        ? 'flex-end'
                        : 'flex-start',
                }}
              >
                <div className="ed-ms-stage-slide-text" dir="auto">
                  {nextText}
                </div>
              </div>
            )}

            {notesRegion && (
              <div
                className={`ed-ms-stage-region ed-ms-stage-notes${editing ? ' editing' : ''}${
                  !notes.trim() ? ' is-empty' : ''
                }`}
                style={{
                  ...boxStyle(notesRegion.box),
                  background: notesRegion.fill ? rgbaCss(notesRegion.fill.color) : undefined,
                  borderRadius: notesRegion.fill?.radius,
                }}
              >
                <div
                  ref={richClipRef}
                  className="ed-ms-stage-notes-rich"
                  data-cut={overflows ? '1' : undefined}
                  style={{
                    ...notesFontCss,
                    padding: notesRegion.padding,
                  }}
                >
                  <RichStageNotes text={notes} placeholder={placeholder} />
                </div>

                <textarea
                  ref={(el) => {
                    taRef.current = el;
                    props.registerTextarea(slide.id, el);
                  }}
                  aria-label={`Slide ${slideNumber} speaker notes`}
                  className="ed-ms-stage-notes-input"
                  style={{
                    ...notesFontCss,
                    padding: notesRegion.padding,
                  }}
                  value={notes}
                  disabled={readOnly}
                  onFocus={() => {
                    setEditing(true);
                    props.onFieldFocus();
                    selectSlide(slide.id);
                  }}
                  onBlur={() => setEditing(false)}
                  onKeyDown={onKeyDown}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={placeholder}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

type NoteFilter = 'all' | 'withNotes' | 'missing';

/**
 * The rows a filter shows. `written` (the slides whose field had the focus since the filter was chosen) stay: the
 * first letter typed under 'Missing' would otherwise take the field away, and leaving it would move every row below.
 */
export function filteredRows<R extends { slide: Slide }>(
  rows: readonly R[],
  filter: NoteFilter,
  written: ReadonlySet<string>,
): readonly R[] {
  if (filter === 'all') return rows;
  return rows.filter((r) => written.has(r.slide.id) || !!r.slide.notes?.trim() === (filter === 'withNotes'));
}

/**
 * The Speaker Notes view of a deck or a loop: every slide beside the Stage screen it makes, whose notes are typed
 * right where the Stage screen shows them, with its emphasis and at its size.
 */
export default function DeckNotesEditor(props: {
  presentation: Presentation;
  readOnly: boolean;
  selectedSlideId?: string;
  onSwitchToCanvas: () => void;
  banners?: ReactNode;
}) {
  const { presentation: p, readOnly, selectedSlideId, onSwitchToCanvas, banners } = props;
  const edSlideId = useEditor((s) => s.slideId);
  const looks = useLibrary((s) => s.data.settings.looks);
  const stageLook = useMemo(() => looks.find((l) => l.kind === 'stage') ?? LOOK_STAGE, [looks]);
  const [filter, setFilter] = useState<NoteFilter>('all');
  const [written, setWritten] = useState<ReadonlySet<string>>(new Set());
  const chooseFilter = (f: NoteFilter) => {
    setFilter(f);
    setWritten(new Set());
  };
  const taMap = useRef(new Map<string, HTMLTextAreaElement>());

  const flat = useMemo(() => {
    const list: { slide: Slide; sectionId: string; sectionLabel: string; number: number }[] = [];
    let n = 1;
    for (const sec of p.sections) {
      for (const sl of sec.slides) {
        list.push({ slide: sl, sectionId: sec.id, sectionLabel: sec.label || 'Slides', number: n++ });
      }
    }
    return list;
  }, [p]);

  // The slide the Stage screen names as next, as the service runs them (`slideAndNext`).
  const nextBySlideId = useMemo(() => {
    const ordered = arrangedSections(p).flatMap((s) => s.slides);
    const map = new Map<string, Slide | undefined>();
    for (let i = 0; i < ordered.length; i++) {
      const id = ordered[i]!.id;
      if (!map.has(id)) {
        map.set(
          id,
          ordered.slice(i + 1).find((s) => !s.hidden),
        );
      }
    }
    return map;
  }, [p]);

  const stats = useMemo(() => {
    let notedSlides = 0;
    let totalWords = 0;
    for (const item of flat) {
      const t = item.slide.notes?.trim();
      if (t) {
        notedSlides++;
        totalWords += withoutNoteLinks(t).split(/\s+/).length;
      }
    }
    const estMinutes = Math.max(1, Math.round(totalWords / WORDS_PER_MINUTE));
    return { notedSlides, totalWords, estMinutes };
  }, [flat]);

  const visibleRows = useMemo(() => filteredRows(flat, filter, written), [flat, filter, written]);

  const activeId = selectedSlideId ?? edSlideId ?? flat[0]?.slide.id;
  const addTo = flat.find((r) => r.slide.id === activeId)?.sectionId ?? p.sections.at(-1)?.id;

  const stepFocus = (fromSlideId: string, delta: -1 | 1) => {
    const idx = visibleRows.findIndex((r) => r.slide.id === fromSlideId);
    const target = visibleRows[idx + delta];
    if (!target) return;
    selectSlide(target.slide.id);
    const el = taMap.current.get(target.slide.id);
    if (el) {
      el.focus();
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  };

  return (
    <div className="ed-ms-studio" data-deck-notes-studio>
      <div className="ed-ms-studio-bar">
        <div className="row wrap" style={{ gap: 12, alignItems: 'center' }}>
          <span className="muted small" title={PACE}>
            {stats.totalWords > 0
              ? `${wordsText(stats.totalWords)} · about ${stats.estMinutes} min to speak`
              : 'No notes yet'}
          </span>
          {!stageNotesEnabled(stageLook) && (
            <span
              className="ed-ms-overflow-pill"
              title={`Speaker notes are off in the look “${stageLook.name}” (Settings → Looks)`}
            >
              The Stage screen does not show notes
            </span>
          )}
        </div>

        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <div className="ed-seg-bar">
            {(
              [
                ['all', 'All', flat.length],
                ['withNotes', 'With notes', stats.notedSlides],
                ['missing', 'Missing', flat.length - stats.notedSlides],
              ] as const
            ).map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                className={`small ${filter === id ? 'on' : ''}`}
                aria-pressed={filter === id}
                onClick={() => chooseFilter(id)}
              >
                {label} ({n})
              </button>
            ))}
          </div>
          {addTo && (
            <button
              type="button"
              className="small"
              disabled={readOnly}
              title="Add a new slide after the current slide"
              onClick={() => {
                if (filter === 'withNotes') chooseFilter('all');
                addSlideAction(addTo, activeId);
              }}
            >
              <Icon name="plus" size={12} />
              Add slide
            </button>
          )}
        </div>
      </div>

      {banners}

      <div className="ed-ms-scroll">
        {visibleRows.length === 0 ? (
          <div className="card center muted" style={{ padding: 32 }}>
            No slides match this filter.
          </div>
        ) : (
          visibleRows.map((row) => (
            <ManuscriptSlideRow
              key={row.slide.id}
              slide={row.slide}
              nextSlide={nextBySlideId.get(row.slide.id)}
              presentation={p}
              stageLook={stageLook}
              sectionLabel={row.sectionLabel}
              slideNumber={row.number}
              selected={row.slide.id === activeId}
              readOnly={readOnly}
              onEditCanvas={onSwitchToCanvas}
              onFieldFocus={() => setWritten((w) => (w.has(row.slide.id) ? w : new Set(w).add(row.slide.id)))}
              registerTextarea={(id, el) => {
                if (el) taMap.current.set(id, el);
                else taMap.current.delete(id);
              }}
              onStepSlide={(delta) => stepFocus(row.slide.id, delta)}
            />
          ))
        )}
      </div>
    </div>
  );
}
