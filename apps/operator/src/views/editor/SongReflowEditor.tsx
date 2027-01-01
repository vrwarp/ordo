import {
  arrangedSections,
  type Arrangement,
  hasSongChart,
  newId,
  type Presentation,
  type Section,
  SONG_TOOLS_ON,
  titleSectionId,
  titleSlideId,
} from '@ordo/domain';
import { type ReactNode, useMemo, useState } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { Menu } from '../../components/Menu.tsx';
import { type OrderStep, OrderStrip } from '../../components/OrderStrip.tsx';
import { SongBandDialog } from '../band/SongBand.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import {
  authoringArrangement,
  blankSection,
  freeCode,
  insertSection,
  moveItem,
  parseArrangement,
  upsertArrangement,
} from '../../lib/arrangement.ts';
import { useLibrary } from '../../state/library.ts';
import { BackgroundPicker } from './BackgroundPicker.tsx';
import { change, useEditor } from './editorStore.ts';
import { LookPreviews } from './LookPreviews.tsx';
import { newSlideFor, setTitleSlide } from './ops.ts';
import { themeNow } from './slideActions.ts';
import { slideMenu } from './slideMenu.ts';
import { SongInfoFields, TitleField } from './SongInfoFields.tsx';
import { ReflowLines } from './ReflowLines.tsx';
import { SongScript } from './SongScript.tsx';
import { ThemeControl } from './ThemeControl.tsx';

export function SongReflowEditor(props: {
  presentation: Presentation;
  readOnly: boolean;
  selectedSlideId?: string;
  onSwitchToCanvas: () => void;
  /** Who else has this slide: it alone is only looked at then. */
  holderOf?: (slideId: string) => string | undefined;
  banners?: ReactNode;
  /** B4 song tools (default `SONG_TOOLS_ON`): the Re-flow control; injected so both ways are tested. */
  songTools?: boolean;
}) {
  const { presentation: p, readOnly, selectedSlideId, onSwitchToCanvas, holderOf, banners } = props;
  const songTools = props.songTools ?? SONG_TOOLS_ON;
  const ccliLicense = useLibrary((s) => s.data.settings.general.ccliLicense);
  const openSlideId = useEditor((s) => s.slideId);
  const [showSongInfo, setShowSongInfo] = useState(false);
  const [previewingTitle, setPreviewingTitle] = useState(false);
  const [showChart, setShowChart] = useState(false);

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

  const infoSummary = [
    p.meta.author,
    p.meta.ccli && `CCLI Song #${p.meta.ccli}`,
    p.meta.key && `Key: ${p.meta.key}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const [orderError, setOrderError] = useState('');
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
          className="small ghost"
          onClick={() => setShowChart(true)}
          data-song-chart-open
          title="Chords, PDFs, recordings and keys"
        >
          <Icon name="notes" size={13} />
          Chords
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
        {(() => {
          const seen = new Map<string, number>();
          const steps: OrderStep[] = [];
          const stepIds: string[] = [];
          for (const secId of arrangementIds) {
            const occ = (seen.get(secId) ?? 0) + 1;
            seen.set(secId, occ);
            const isTitle = secId === titleSecId;
            const sec = isTitle ? undefined : p.sections.find((s) => s.id === secId);
            if (!isTitle && !sec) continue;
            stepIds.push(secId);
            steps.push({
              key: `${secId}#${occ}`,
              id: secId,
              short: isTitle ? 'Title' : sec!.short || sec!.label,
              label: isTitle ? 'Title' : sec!.label,
              color: sec?.color,
              removable: !isTitle && arrangementIds.length > 1,
            });
          }
          const available = p.sections.map((sec) => ({
            id: sec.id,
            short: sec.short || sec.label,
            label: sec.label,
          }));
          const currentText = steps.map((s) => s.short).join(' ');
          return (
            <OrderStrip
              surface="inline"
              group={`reflow-arr-${p.id}`}
              steps={steps}
              available={available}
              disabled={readOnly}
              chipButtonClassName="song-arr-jump"
              label={
                p.arrangements.length > 1 ? (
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
                  <span className="order-strip-label muted small" title={activeArrangement.name}>
                    Order
                  </span>
                )
              }
              onMove={(from, to) => setArrangementSections(moveItem(stepIds, from, to))}
              onRemove={(idx) => setArrangementSections(stepIds.filter((_, j) => j !== idx))}
              onAdd={(id) => setArrangementSections([...stepIds, id])}
              onSelectStep={(idx) => showStep(stepIds[idx]!)}
              onContextMenuStep={(arrIdx, e) => {
                const secId = stepIds[arrIdx]!;
                const isTitle = secId === titleSecId;
                const label = steps[arrIdx]!.label;
                const removable = !isTitle && stepIds.length > 1;
                const removeStep = () => setArrangementSections(stepIds.filter((_, j) => j !== arrIdx));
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
                              const next = [...stepIds];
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
                            onSelect: () => setArrangementSections(moveItem(stepIds, arrIdx, arrIdx - 1)),
                          },
                        ]
                      : []),
                    ...(arrIdx < stepIds.length - 1
                      ? [
                          {
                            label: 'Move step right',
                            disabled: readOnly,
                            onSelect: () => setArrangementSections(moveItem(stepIds, arrIdx, arrIdx + 1)),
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
              afterAdd={
                p.sections.length > 0 ? (
                  <Menu
                    label="Add step"
                    title="Add a step to the order the song is sung in"
                    disabled={readOnly}
                    items={[
                      ...p.sections.map((sec) => ({
                        label: sec.label,
                        onSelect: () => setArrangementSections([...stepIds, sec.id]),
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
                ) : undefined
              }
              textEditor={
                !readOnly
                  ? {
                      value: currentText,
                      error: orderError,
                      ariaLabel: 'Order',
                      title: `Sections: ${available.map((s) => s.short).join(', ')}`,
                      onCommit: (text) => {
                        const extraTitle = p.meta.titleSlide
                          ? [{ id: titleSecId, label: 'Title', short: 'Title', slides: [] }]
                          : [];
                        const parsed = parseArrangement(text, { sections: [...extraTitle, ...p.sections] });
                        if (parsed.unknown.length) {
                          setOrderError(
                            `This song has no ${parsed.unknown.join(', ')}. It has ${available.map((s) => s.short).join(', ')}.`,
                          );
                          return false;
                        }
                        setOrderError('');
                        if (parsed.sectionIds.length) setArrangementSections(parsed.sectionIds);
                        return true;
                      },
                      onCancel: () => setOrderError(''),
                    }
                  : undefined
              }
            />
          );
        })()}
      </div>

      {showChart && (
        <SongBandDialog
          p={p}
          readOnly={readOnly}
          change={(fn, tag) => change(fn, tag)}
          first={hasSongChart(p) || readOnly ? 'read' : 'edit'}
          onClose={() => setShowChart(false)}
          steps={arrangedSections(p, activeArrangement.id).map((section, i) => ({
            key: `${section.id}-${i}`,
            section,
          }))}
        />
      )}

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
                  holderOf={holderOf}
                  selected={selectedSlideId ?? openSlideId}
                  previewingTitle={previewingTitle}
                  setPreviewingTitle={setPreviewingTitle}
                  slideMenu={(slide) => slideMenu(p, slide, readOnly || !!holderOf?.(slide.id), songTools)}
                  onAddStep={(id) => setArrangementSections([...arrangementIds, id])}
                  onSongInfo={() => setShowSongInfo((v) => !v)}
                  onNoTitleSlide={() => toggleTitleSlide(false)}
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
