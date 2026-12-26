import {
  type Arrangement,
  type MidiTrigger,
  newId,
  type Presentation,
  type Section,
  type Slide,
  SONG_TOOLS_ON,
  titleSectionId,
  titleSlideId,
} from '@ordo/domain';
import { type ReactNode, useMemo, useState } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { Menu } from '../../components/Menu.tsx';
import {
  midiTriggerBadge,
  MidiTriggerPicker,
  shouldShowMidiUi,
  slideMidiTrigger,
} from '../../components/MidiTriggerPicker.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import {
  authoringArrangement,
  blankSection,
  freeCode,
  insertSection,
  upsertArrangement,
} from '../../lib/arrangement.ts';
import { sectionTone } from '../../lib/sectionColors.ts';
import { useLibrary } from '../../state/library.ts';
import { BackgroundPicker } from './BackgroundPicker.tsx';
import { change, useEditor } from './editorStore.ts';
import { LookPreviews } from './LookPreviews.tsx';
import { newSlideFor, setTitleSlide, updateSlide } from './ops.ts';
import { REFLOW_MAX, REFLOW_MIN } from './ops/song.ts';
import { themeNow } from './slideActions.ts';
import { slideMenu } from './slideMenu.ts';
import { reflowNow } from './songActions.ts';
import { SongInfoFields, TitleField } from './SongInfoFields.tsx';
import { type ScriptLighting, SongScript } from './SongScript.tsx';
import { ThemeControl } from './ThemeControl.tsx';

export function SongReflowEditor(props: {
  presentation: Presentation;
  readOnly: boolean;
  selectedSlideId?: string;
  onSwitchToCanvas: () => void;
  banners?: ReactNode;
  /** B4 song tools (default `SONG_TOOLS_ON`): the Re-flow control; injected so both ways are tested. */
  songTools?: boolean;
}) {
  const { presentation: p, readOnly, selectedSlideId, onSwitchToCanvas, banners } = props;
  const songTools = props.songTools ?? SONG_TOOLS_ON;
  const ccliLicense = useLibrary((s) => s.data.settings.general.ccliLicense);
  const surfacesSettings = useLibrary((s) => s.data.settings.surfaces);
  const midiPresets = surfacesSettings.midiPresets ?? [];
  const openSlideId = useEditor((s) => s.slideId);
  const [openMidiKey, setOpenMidiKey] = useState<string | null>(null);
  const [showSongInfo, setShowSongInfo] = useState(false);
  const [previewingTitle, setPreviewingTitle] = useState(false);

  const hasAnyMidi = useMemo(
    () =>
      p.sections.some((sec) => Boolean(sec.midi) || sec.slides.some((sl) => Boolean(slideMidiTrigger(sl)))),
    [p.sections],
  );
  const showMidi = shouldShowMidiUi(surfacesSettings, hasAnyMidi);

  const setSectionMidi = (sectionId: string, midi: MidiTrigger | undefined) => {
    if (readOnly) return;
    change((prev) => ({
      ...prev,
      sections: prev.sections.map((s) => (s.id === sectionId ? { ...s, midi } : s)),
    }));
  };

  const setSlideMidi = (slideId: string, midi: MidiTrigger | undefined) => {
    if (readOnly) return;
    change((prev) => updateSlide(prev, slideId, (sl) => ({ ...sl, midi, midiCues: undefined })));
  };

  const titleSecId = titleSectionId(p.id);
  // The arrangement the strip shows: the default one, unless another is chosen.
  const [shownId, setShownId] = useState<string>();
  const activeArrangement: Arrangement = useMemo(
    () => p.arrangements.find((a) => a.id === shownId) ?? p.arrangements[0] ?? authoringArrangement(p),
    [p, shownId],
  );

  const arrangementIds = useMemo(() => {
    if (!p.meta.titleSlide) return activeArrangement.sectionIds.filter((id) => id !== titleSecId);
    return activeArrangement.sectionIds.includes(titleSecId)
      ? activeArrangement.sectionIds
      : [titleSecId, ...activeArrangement.sectionIds];
  }, [activeArrangement.sectionIds, p.meta.titleSlide, titleSecId]);

  const setArrangementSections = (sectionIds: string[]) => {
    if (!readOnly) change((prev) => upsertArrangement(prev, { ...activeArrangement, sectionIds }));
  };

  const toggleTitleSlide = (nextOn: boolean) => {
    if (readOnly) return;
    change((prev) => setTitleSlide(prev, nextOn));
    setPreviewingTitle(nextOn);
  };

  /** A Blank step in the arrangement, of the song's Blank section (made when it has none). */
  const insertBlankStep = (where: 'start' | 'end') => {
    if (readOnly) return;
    change((prev) => {
      const existing = blankSection(prev);
      const blank: Section = existing ?? {
        id: newId(),
        label: 'Blank',
        short: freeCode('BLK', prev),
        slides: [newSlideFor(prev, themeNow(prev))],
      };
      const steps = { ...activeArrangement, sectionIds: arrangementIds };
      return upsertArrangement(
        existing ? prev : { ...prev, sections: [...prev.sections, blank] },
        insertSection(steps, blank.id, where === 'start' ? 0 : undefined),
      );
    });
  };

  const slideLight = (slide: Slide) => {
    const trigger = slideMidiTrigger(slide);
    const key = `sl:${slide.id}`;
    return { trigger, key, open: openMidiKey === key, badge: midiTriggerBadge(trigger, midiPresets) };
  };
  const lighting: ScriptLighting | undefined = showMidi
    ? {
        sectionButton: (sec) => {
          const badge = midiTriggerBadge(sec.midi, midiPresets);
          const key = `sec:${sec.id}`;
          const isOpen = openMidiKey === key;
          return (
            <button
              type="button"
              className={`small ${isOpen ? 'on' : badge ? '' : 'ghost'}`}
              title={
                badge
                  ? `Lighting when ${sec.label} starts: ${badge.title}`
                  : `Choose lighting for when ${sec.label} starts`
              }
              style={{
                borderLeft: badge?.color ? `3px solid ${badge.color}` : undefined,
              }}
              onClick={() => setOpenMidiKey(isOpen ? null : key)}
            >
              <Icon name="lights" size={13} />
              <span>{badge ? badge.label : 'Lighting'}</span>
            </button>
          );
        },
        sectionPanel: (sec) =>
          openMidiKey === `sec:${sec.id}` && (
            <div className="card col small" style={{ gap: 8, background: 'var(--panel)', padding: 12 }}>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <b>Lighting when “{sec.label}” starts</b>
                <button type="button" className="small ghost" onClick={() => setOpenMidiKey(null)}>
                  Done
                </button>
              </div>
              <MidiTriggerPicker
                value={sec.midi}
                disabled={readOnly}
                onChange={(midi) => setSectionMidi(sec.id, midi)}
                hint="Saved with the song, for every service. It fires each time the section comes round."
              />
            </div>
          ),
        slideBadge: (slide) => {
          const { badge: slideMidiBadge, key: slideMidiKey, open: slideMidiOpen } = slideLight(slide);
          return (
            slideMidiBadge && (
              <button
                type="button"
                className={`small ${slideMidiOpen ? 'on' : ''}`}
                title={`Lighting on this slide: ${slideMidiBadge.title}`}
                style={{
                  borderLeft: slideMidiBadge.color ? `3px solid ${slideMidiBadge.color}` : undefined,
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMidiKey(slideMidiOpen ? null : slideMidiKey);
                }}
              >
                <Icon name="lights" size={12} />
                {slideMidiBadge.label}
              </button>
            )
          );
        },
        slideButton: (slide) => {
          const { badge, key: slideMidiKey, open: slideMidiOpen } = slideLight(slide);
          return (
            !badge && (
              <button
                type="button"
                disabled={readOnly}
                className={`small ghost ${slideMidiOpen ? 'on' : ''}`}
                title="Choose lighting for this slide"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMidiKey(slideMidiOpen ? null : slideMidiKey);
                }}
              >
                <Icon name="lights" size={12} />
                Lighting
              </button>
            )
          );
        },
        slidePanel: (slide, number) => {
          const { trigger: slideTrigger, open } = slideLight(slide);
          return (
            open && (
              <div
                className="card col small"
                style={{ gap: 6, background: 'var(--well)', padding: 10 }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <b>Lighting on slide {number}</b>
                  <button type="button" className="small ghost" onClick={() => setOpenMidiKey(null)}>
                    Done
                  </button>
                </div>
                <MidiTriggerPicker
                  value={slideTrigger}
                  disabled={readOnly}
                  onChange={(midi) => setSlideMidi(slide.id, midi)}
                  hint="Fires when this slide is shown."
                />
              </div>
            )
          );
        },
        menu: (slide) => {
          const { trigger: slideTrigger, key: slideMidiKey, open: slideMidiOpen } = slideLight(slide);
          return [
            { kind: 'separator' },
            {
              label: 'Lighting…',
              disabled: readOnly,
              onSelect: () => setOpenMidiKey(slideMidiKey),
            },
            {
              label: 'Remove lighting',
              disabled: readOnly || !slideTrigger,
              onSelect: () => {
                setSlideMidi(slide.id, undefined);
                if (slideMidiOpen) setOpenMidiKey(null);
              },
            },
          ];
        },
      }
    : undefined;

  const infoSummary = [
    p.meta.author,
    p.meta.ccli && `CCLI Song #${p.meta.ccli}`,
    p.meta.key && `Key: ${p.meta.key}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const titleTone = sectionTone('Title', 'TTL');
  const showStep = (id: string) => {
    if (id === titleSecId) setPreviewingTitle(true);
    document
      .getElementById(id === titleSecId ? 'section-title-slide' : `section-${id}`)
      ?.scrollIntoView({ behavior: 'smooth' });
  };
  const effectivePreviewSlideId =
    previewingTitle && p.meta.titleSlide ? titleSlideId(p.id) : (selectedSlideId ?? openSlideId);

  return (
    <div className="ed-reflow col grow" style={{ minHeight: 0, overflow: 'hidden' }}>
      <div
        className="row wrap"
        style={{
          padding: '8px 16px',
          background: 'var(--subtle, #141416)',
          borderBottom: '1px solid var(--line)',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div className="row small" style={{ alignItems: 'center', gap: 6 }}>
          <span className="muted">Theme:</span>
          <ThemeControl p={p} readOnly={readOnly} />
        </div>

        <div
          className="row small"
          role="group"
          aria-label="Background"
          style={{ alignItems: 'center', gap: 6 }}
        >
          <span className="muted">Background:</span>
          <BackgroundPicker
            value={p.backgroundMediaId}
            disabled={readOnly}
            onChange={(bgId) => change((prev) => ({ ...prev, backgroundMediaId: bgId }))}
          />
        </div>

        <button
          type="button"
          className={`small ${showSongInfo ? 'on' : 'ghost'}`}
          onClick={() => setShowSongInfo((v) => !v)}
          aria-expanded={showSongInfo}
          data-song-info-toggle
          title={infoSummary || 'Title, author, CCLI song number, copyright, key and tempo'}
        >
          <Icon name="sliders" size={13} />
          Song info
        </button>

        <button
          type="button"
          className={`small ${p.meta.titleSlide ? 'on' : 'ghost'}`}
          disabled={readOnly}
          aria-pressed={Boolean(p.meta.titleSlide)}
          onClick={() => toggleTitleSlide(!p.meta.titleSlide)}
          data-title-slide-toggle
          title="Start the song with a slide made from its title, author, copyright and CCLI song number"
        >
          Title slide
        </button>

        {songTools && <ReflowLines p={p} readOnly={readOnly} />}

        <span className="spacer" />

        {/* The order the song is sung in, a chip a step. */}
        <div className="row small wrap" style={{ alignItems: 'center', gap: 4 }} data-arrangement-strip>
          {p.arrangements.length > 1 ? (
            <select
              aria-label="Arrangement"
              value={activeArrangement.id}
              onChange={(e) => setShownId(e.target.value)}
            >
              {p.arrangements.map((a, i) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {i === 0 ? ' (default)' : ''}
                </option>
              ))}
            </select>
          ) : (
            <span className="muted" title={activeArrangement.name}>
              Order:
            </span>
          )}
          {(() => {
            const seen = new Map<string, number>();
            return arrangementIds.map((secId, arrIdx) => {
              const occ = (seen.get(secId) ?? 0) + 1;
              seen.set(secId, occ);
              const isTitle = secId === titleSecId;
              const sec = isTitle ? undefined : p.sections.find((s) => s.id === secId);
              if (!isTitle && !sec) return null;
              const label = isTitle ? 'Title' : sec!.label;
              const short = isTitle ? 'Title' : sec!.short || sec!.label;
              const removable = !isTitle && arrangementIds.length > 1;
              const removeStep = () => setArrangementSections(arrangementIds.filter((_, j) => j !== arrIdx));
              return (
                <span
                  key={`${secId}#${occ}`}
                  className="song-arr-pill"
                  style={isTitle ? { borderLeft: `3px solid ${titleTone.border}` } : undefined}
                  onContextMenu={(e) => {
                    openContextMenu(
                      e,
                      [
                        {
                          label: isTitle ? 'Show the title slide' : `Jump to ${label}`,
                          onSelect: () => showStep(secId),
                        },
                        ...(isTitle
                          ? [
                              {
                                label: 'Song info…',
                                onSelect: () => setShowSongInfo(true),
                              },
                            ]
                          : [
                              {
                                label: 'Duplicate step in arrangement',
                                disabled: readOnly,
                                onSelect: () => {
                                  const next = [...arrangementIds];
                                  next.splice(arrIdx + 1, 0, secId);
                                  setArrangementSections(next);
                                },
                              },
                            ]),
                        ...(arrIdx > 0
                          ? [
                              {
                                label: 'Move step left',
                                disabled: readOnly,
                                onSelect: () => {
                                  const next = [...arrangementIds];
                                  [next[arrIdx - 1], next[arrIdx]] = [next[arrIdx]!, next[arrIdx - 1]!];
                                  setArrangementSections(next);
                                },
                              },
                            ]
                          : []),
                        ...(arrIdx < arrangementIds.length - 1
                          ? [
                              {
                                label: 'Move step right',
                                disabled: readOnly,
                                onSelect: () => {
                                  const next = [...arrangementIds];
                                  [next[arrIdx], next[arrIdx + 1]] = [next[arrIdx + 1]!, next[arrIdx]!];
                                  setArrangementSections(next);
                                },
                              },
                            ]
                          : []),
                        ...(removable
                          ? [
                              { kind: 'separator' as const },
                              {
                                label: 'Remove step from arrangement',
                                danger: true,
                                disabled: readOnly,
                                onSelect: removeStep,
                              },
                            ]
                          : []),
                      ],
                      { ariaLabel: `${label} arrangement step actions` },
                    );
                  }}
                >
                  <button type="button" className="song-arr-jump" onClick={() => showStep(secId)}>
                    {short}
                  </button>
                  {removable && (
                    <button
                      type="button"
                      className="song-arr-rm"
                      disabled={readOnly}
                      aria-label={`Remove ${label} from arrangement`}
                      title="Remove step from arrangement"
                      onClick={removeStep}
                    >
                      <Icon name="close" size={10} />
                    </button>
                  )}
                </span>
              );
            });
          })()}
          {p.sections.length > 0 && (
            <Menu
              label="Add step"
              title="Add a step to the order the song is sung in"
              disabled={readOnly}
              items={[
                ...p.sections.map((sec) => ({
                  label: sec.label,
                  onSelect: () => setArrangementSections([...arrangementIds, sec.id]),
                })),
                {
                  label: 'Blank at start',
                  onSelect: () => insertBlankStep('start'),
                },
                {
                  label: 'Blank at end',
                  onSelect: () => insertBlankStep('end'),
                },
              ]}
            />
          )}
        </div>
      </div>

      {showSongInfo && (
        <div
          className="col"
          data-song-info-panel
          style={{
            padding: '12px 18px',
            background: 'var(--bg2)',
            borderBottom: '1px solid var(--line)',
            gap: 10,
          }}
        >
          <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: 13 }}>Song info</strong>
            <div className="row" style={{ gap: 10, alignItems: 'center' }}>
              <span className="muted small">
                {ccliLicense ? (
                  <>Church CCLI license #{ccliLicense}</>
                ) : (
                  <>
                    Church CCLI license number not set (<a href="#/settings/general">Settings → General</a>)
                  </>
                )}
              </span>
              <button type="button" className="small ghost" onClick={() => setShowSongInfo(false)}>
                Done
              </button>
            </div>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 10,
              alignItems: 'end',
            }}
          >
            <TitleField p={p} readOnly={readOnly} />
            <SongInfoFields p={p} readOnly={readOnly} />
          </div>
        </div>
      )}

      {banners}

      <div className="grow" style={{ minHeight: 0, height: '100%', overflow: 'hidden' }}>
        <SplitPane
          storageKey="editor-reflow-split"
          panels={[
            {
              id: 'reflow-script',
              content: (
                <SongScript
                  p={p}
                  readOnly={readOnly}
                  selected={selectedSlideId ?? openSlideId}
                  previewingTitle={previewingTitle}
                  setPreviewingTitle={setPreviewingTitle}
                  slideMenu={(slide) => slideMenu(p, slide, readOnly, songTools)}
                  onAddStep={(id) => setArrangementSections([...arrangementIds, id])}
                  onSongInfo={() => setShowSongInfo((v) => !v)}
                  onNoTitleSlide={() => toggleTitleSlide(false)}
                  {...(lighting ? { lighting } : {})}
                />
              ),
            },
            {
              id: 'reflow-previews',
              size: 350,
              min: 280,
              max: 520,
              content: (
                <div className="studio-sidebar">
                  <div className="pl-pane-head" style={{ justifyContent: 'space-between' }}>
                    <strong style={{ fontSize: 13.5 }}>Screen previews</strong>
                    <button
                      type="button"
                      className="small ghost"
                      onClick={onSwitchToCanvas}
                      title="Open this slide on the Slide Canvas"
                    >
                      Edit on canvas
                    </button>
                  </div>
                  <div className="pl-pane-scroll col" style={{ padding: 14, gap: 12 }}>
                    <LookPreviews presentation={p} slideId={effectivePreviewSlideId} compact />
                  </div>
                </div>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
}

/**
 * B4 Re-flow lyrics (design/27 §11 item 16): every section joined and cut again every n lines, written to
 * `linesPerSlide`. A section whose later slides carry their own settings is left as it is, and the toast says how
 * many. One undo step. Shown only while the editor's `songTools` (default `SONG_TOOLS_ON`) is on.
 */
function ReflowLines({ p, readOnly }: { p: Presentation; readOnly: boolean }) {
  const options = Array.from({ length: REFLOW_MAX - REFLOW_MIN + 1 }, (_, i) => REFLOW_MIN + i);
  const now = p.linesPerSlide;
  return (
    <label className="row small" style={{ alignItems: 'center', gap: 6 }} data-song-tools="reflow">
      <span className="muted">Lines per slide:</span>
      <select
        value=""
        disabled={readOnly}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (n) reflowNow(n);
        }}
        title="Cut the whole song again to this many lines on a slide"
      >
        <option value="">{now ? `${now}` : 'Choose'}</option>
        {options.map((n) => (
          <option key={n} value={n}>
            Re-flow to {n} line{n === 1 ? '' : 's'}
          </option>
        ))}
      </select>
    </label>
  );
}
