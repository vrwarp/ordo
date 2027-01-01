import { type Media, newId, type PlaylistItem, type Presentation, servicePartsOf } from '@ordo/domain';
import { lazy, Suspense, useMemo, useState } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { PropertyRow, SegmentedControl } from '../../components/fields.tsx';
import { Icon, playlistItemIconName } from '../../components/Icons.tsx';
import { SlidePreviewRoll, slidePreviewRollHeight } from '../../components/SlidePreviewRoll.tsx';
import { VirtualList } from '../../components/VirtualList.tsx';
import { accessTo, deckLink, isShared } from '../../lib/access.ts';
import { MEDIA_KIND_LABEL } from '../../lib/mediaKinds.ts';
import { headerAddEntry, itemKindLabel, newHeader } from '../../lib/playlistItems.ts';
import { newSection, newTrigger } from '../../lib/triggers.ts';
import { navigate } from '../../useRoute.ts';
import { useLibrary } from '../../state/library.ts';
import { useSearch } from '../../services/search.ts';
import { stateTag } from '../library/mediaShared.tsx';
import { OwnerLine, ownerText } from '../library/OwnerTag.tsx';
import { countdownItem } from '../countdown/item.ts';
import { useSongChoice } from '../band/SongFacts.tsx';
import { YourDecks } from './YourDecks.tsx';

const AddCountdownDialog = lazy(() =>
  import('../countdown/AddCountdownDialog.tsx').then((m) => ({ default: m.AddCountdownDialog })),
);

type BrowserTab = 'presentation' | 'media' | 'other';

/** A double click on a row's button is two clicks on it, never the row's own (which adds the item). */
const ownClicks = {
  onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
};

/**
 * Insert presentations (with arrangement), media, timers, sections and triggers into a playlist
 * (design/30 §5.2): 3 segmented tabs (`Slides` | `Media` | `Timers & sections`), double-click to add,
 * and hover-revealed icon-only `+` button (accessible name `Add`).
 */
export function AddItemsPanel({
  onAdd,
  onAddLoop,
  onCopyLoop,
  title = 'Library browser',
  addLabel = 'Add to playlist',
  only,
  inService,
}: {
  onAdd: (items: PlaylistItem[]) => void;
  /** Absent where a loop cannot be filled (Live). */
  onAddLoop?: (part?: 'before' | 'after') => void;
  /** Absent: no other playlist has a loop. */
  onCopyLoop?: () => void;
  title?: string;
  /** What adding is called here. */
  addLabel?: string;
  /** Only decks and songs can be chosen. */
  only?: 'presentation';
  /** It goes into the service that runs, where nobody can set up a custom trigger afterwards: none is offered. */
  inService?: boolean;
}) {
  const lib = useLibrary((s) => s.data);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<BrowserTab>('presentation');
  const [counting, setCounting] = useState(false);
  const [label, setLabel] = useState('');
  const [headerTitle, setHeaderTitle] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pickerPresId, setPickerPresId] = useState<string | null>(null);
  const pres = useMemo(() => new Map(lib.presentations.map((p) => [p.id, p])), [lib.presentations]);
  const media = useMemo(() => new Map(lib.media.map((m) => [m.id, m])), [lib.media]);
  const searchKind = tab === 'media' ? 'media' : 'presentation';
  const found = useSearch(q, { kind: searchKind, limit: 500 });
  const listed = useMemo(
    () => (lib.access && tab === 'media' ? found.filter((d) => isShared(lib, d.id)) : found),
    [found, tab, lib],
  );
  const choice = useSongChoice(listed, pres, (p) => handleAddPresentation(p));
  const { results } = choice;
  const pickerPres = pickerPresId ? (pres.get(pickerPresId) ?? null) : null;

  const addPresentation = (p: Presentation, arrangementId?: string) => {
    onAdd([
      {
        id: newId(),
        kind: 'presentation',
        presentationId: p.id,
        arrangementId: arrangementId ?? p.arrangements[0]?.id,
      },
    ]);
  };

  const handleAddPresentation = (p: Presentation) => {
    if (p.arrangements.length > 1) {
      setPickerPresId(p.id);
    } else {
      addPresentation(p, p.arrangements[0]?.id);
    }
  };

  const addMedia = (m: Media) => {
    if (m.state !== 'ready') return;
    // As a picture it would show its first moment for good.
    if (m.countdown) return onAdd([countdownItem(m)]);
    onAdd([{ id: newId(), kind: 'media', mediaId: m.id, loop: m.loop, onEnd: 'hold' }]);
  };

  return (
    <div className="add-items pl-pane pl-pane-alt">
      <div className="col" style={{ padding: '6px 8px', gap: 6, borderBottom: '1px solid var(--line)' }}>
        <div className="prop-section-title" style={{ margin: 0 }}>
          <span className="ellipsis">{title}</span>
        </div>
        {!only && (
          <SegmentedControl<BrowserTab>
            size="xs"
            ariaLabel="Insert item type"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'presentation', label: 'Slides' },
              { value: 'media', label: 'Media' },
              { value: 'other', label: onAddLoop ? 'Loops, sections…' : 'Timers & sections' },
            ]}
          />
        )}
        {tab === 'presentation' && choice.narrow}
        {tab !== 'other' && (
          <div className="row" style={{ position: 'relative' }}>
            <input
              className="grow"
              placeholder={tab === 'media' ? 'Search media…' : 'Search title, lyrics, CCLI, tag…'}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              style={{ paddingRight: q ? 24 : undefined }}
            />
            {q && (
              <button
                type="button"
                className="ghost icon-btn"
                style={{ position: 'absolute', right: 2 }}
                onClick={() => setQ('')}
                aria-label="Clear search"
              >
                <Icon name="close" size={11} />
              </button>
            )}
          </div>
        )}
      </div>

      {tab === 'other' ? (
        <div className="pl-pane-scroll">
          {onAddLoop && (
            <div className="prop-section">
              <div className="prop-section-title">Loop</div>
              <span className="muted small">
                Decks, videos and pictures that play one after the other and start over, with music if you
                like. Pre-service and Post-service come ready made.
              </span>
              <div className="row wrap" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="small"
                  title="A loop with music and a countdown to the service"
                  onClick={() => onAddLoop('before')}
                >
                  <Icon name="music" size={12} />
                  Add Pre-service
                </button>
                <button
                  type="button"
                  className="small"
                  title="A loop with music for when the service is over"
                  onClick={() => onAddLoop('after')}
                >
                  <Icon name="music" size={12} />
                  Add Post-service
                </button>
                <button type="button" className="small" onClick={() => onAddLoop()}>
                  <Icon name="loop" size={12} />
                  Add loop
                </button>
                {onCopyLoop && (
                  <button type="button" className="small" onClick={onCopyLoop}>
                    <Icon name="copy" size={12} />
                    Copy a loop from another playlist…
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="prop-section">
            <div className="prop-section-title">Timer</div>
            <PropertyRow label="Label">
              <input
                placeholder="Optional label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                style={{ width: '100%' }}
              />
            </PropertyRow>
            <div className="row wrap" style={{ gap: 6, marginTop: 2 }}>
              <button type="button" className="small" onClick={() => setCounting(true)}>
                <Icon name="timer" size={12} />
                Add countdown…
              </button>
              <button
                type="button"
                className="small"
                onClick={() =>
                  onAdd([
                    {
                      id: newId(),
                      kind: 'timer',
                      timer: { kind: 'elapsed', label: label.trim() || undefined },
                    },
                  ])
                }
              >
                <Icon name="clock" size={12} />
                Add elapsed timer
              </button>
            </div>
          </div>

          {headerAddEntry() && (
            <div className="prop-section">
              <div className="prop-section-title">Header</div>
              <PropertyRow label="Title">
                <input
                  placeholder="Worship, Message, Response…"
                  aria-label="Header title"
                  value={headerTitle}
                  maxLength={200}
                  onChange={(e) => setHeaderTitle(e.target.value)}
                  style={{ width: '100%' }}
                />
              </PropertyRow>
              <div>
                <button
                  type="button"
                  className="small"
                  onClick={() => {
                    onAdd([newHeader(headerTitle.trim() || 'Header')]);
                    setHeaderTitle('');
                  }}
                >
                  Add header
                </button>
              </div>
            </div>
          )}

          <div className="prop-section">
            <div className="prop-section-title">Section</div>
            <span className="muted small">
              A heading that sets the lights, the stage and the timer as its part begins.
            </span>
            <div className="row wrap" style={{ gap: 6 }}>
              {servicePartsOf(lib.settings.serviceParts).map((p) => (
                <button key={p.id} type="button" className="small" onClick={() => onAdd([newSection(p)])}>
                  {p.name}
                </button>
              ))}
            </div>
          </div>

          {!inService && (
            <div className="prop-section">
              <div className="prop-section-title">More</div>
              <div>
                <button type="button" className="small" onClick={() => onAdd([newTrigger()])}>
                  Custom trigger
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <VirtualList
          items={results}
          style={{ flex: 1 }}
          rowHeight={(d) =>
            d.kind === 'presentation' && expandedId === d.id
              ? slidePreviewRollHeight(pres.get(d.id), true)
              : d.kind === 'presentation' && ownerText(accessTo(lib, 'presentations', d.id))
                ? 42 + (choice.tall(d.id) ? 14 : 0)
                : choice.tall(d.id)
                  ? 42
                  : 32
          }
          rowClass={(d) => (d.kind === 'presentation' && expandedId === d.id ? 'expanded' : '')}
          keyOf={(d) => d.id}
          onRowDoubleClick={(d) => {
            if (d.kind === 'presentation') {
              const p = pres.get(d.id);
              if (p) handleAddPresentation(p);
            } else {
              const m = media.get(d.id);
              if (m) addMedia(m);
            }
          }}
          onRowContextMenu={(e, d) => {
            if (d.kind === 'presentation') {
              const p = pres.get(d.id);
              if (!p) return;
              const isExpanded = expandedId === p.id;
              openContextMenu(
                e,
                [
                  {
                    label: addLabel,
                    onSelect: () => handleAddPresentation(p),
                  },
                  ...(p.arrangements.length > 1
                    ? [
                        {
                          kind: 'submenu' as const,
                          label: 'Add with arrangement',
                          items: p.arrangements.map((a) => ({
                            label: a.name,
                            onSelect: () => addPresentation(p, a.id),
                          })),
                        },
                      ]
                    : []),
                  { kind: 'separator' },
                  {
                    label: isExpanded ? 'Collapse slide preview' : 'Preview slides',
                    onSelect: () => setExpandedId(isExpanded ? null : p.id),
                  },
                  {
                    label: deckLink(lib, p.id) === 'view' ? 'View presentation…' : 'Edit presentation…',
                    onSelect: () => navigate({ name: 'edit', id: p.id, from: { name: 'live' } }),
                  },
                ],
                { ariaLabel: `${p.title} actions` },
              );
              return;
            }
            const m = media.get(d.id);
            if (!m) return;
            openContextMenu(
              e,
              [
                {
                  label: addLabel,
                  disabled: m.state !== 'ready',
                  onSelect: () => addMedia(m),
                },
              ],
              { ariaLabel: `${m.name} actions` },
            );
          }}
          render={(d) => {
            if (d.kind === 'presentation') {
              const p = pres.get(d.id);
              if (!p) return null;
              const isExpanded = expandedId === p.id;
              return (
                <>
                  <div
                    className={`row${choice.under(p.id) ? ' vl-version' : ''}`}
                    style={{ alignItems: 'center', gap: 5, width: '100%', minHeight: 28 }}
                  >
                    <button
                      type="button"
                      className="ghost icon-btn"
                      style={{ width: 18, height: 18, minHeight: 18 }}
                      {...ownClicks}
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedId(isExpanded ? null : p.id);
                      }}
                      title={isExpanded ? 'Collapse preview' : 'Preview slides'}
                      aria-label={isExpanded ? 'Collapse preview' : 'Preview slides'}
                    >
                      <Icon name={isExpanded ? 'chevronDown' : 'chevronRight'} size={11} />
                    </button>
                    <Icon name={playlistItemIconName('presentation', p.kind)} size={12} className="muted" />
                    <span
                      className="col grow"
                      style={{ gap: 0, minWidth: 0 }}
                      title={`${p.title} (${itemKindLabel('presentation', p)}): double-click to add`}
                    >
                      <span className="ellipsis">{p.title}</span>
                      {choice.facts(p.id)}
                      <OwnerLine access={accessTo(lib, 'presentations', p.id)} />
                    </span>
                    {choice.versions(p.id)}
                    <button
                      type="button"
                      className="ghost icon-btn row-hover-actions"
                      aria-label={only ? addLabel : 'Add'}
                      title={addLabel}
                      {...ownClicks}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleAddPresentation(p);
                      }}
                    >
                      <Icon name="plus" size={13} />
                    </button>
                  </div>
                  {isExpanded && (
                    <div
                      className="col"
                      style={{
                        width: '100%',
                        marginTop: 4,
                        padding: '8px 10px',
                        background: 'var(--bg)',
                        borderRadius: 3,
                        border: '1px solid var(--line)',
                        gap: 8,
                        boxSizing: 'border-box',
                      }}
                      {...ownClicks}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <SlidePreviewRoll
                        p={p}
                        compact={true}
                        onAddArrangement={(arrId) => addPresentation(p, arrId)}
                      />
                      <div
                        className="row"
                        style={{
                          justifyContent: 'flex-start',
                          alignItems: 'center',
                          paddingTop: 4,
                          borderTop: '1px solid var(--line)',
                          flexShrink: 0,
                        }}
                      >
                        <button type="button" className="small" onClick={() => setExpandedId(null)}>
                          Close
                        </button>
                      </div>
                    </div>
                  )}
                </>
              );
            }
            const m = media.get(d.id);
            if (!m) return null;
            const ready = m.state === 'ready';
            return (
              <>
                <Icon name={m.kind} size={12} className="muted" />
                <span
                  className="ellipsis grow"
                  title={`${m.name} (${MEDIA_KIND_LABEL[m.kind]})${!ready ? '' : ': double-click to add'}`}
                >
                  {m.name}
                </span>
                {!ready && stateTag(m)}
                <button
                  type="button"
                  className="ghost icon-btn row-hover-actions"
                  aria-label="Add"
                  disabled={!ready}
                  title={
                    ready
                      ? addLabel
                      : m.state === 'failed'
                        ? 'This file failed: see Library → Media'
                        : 'Available when processing has finished'
                  }
                  {...ownClicks}
                  onClick={(e) => {
                    e.stopPropagation();
                    addMedia(m);
                  }}
                >
                  <Icon name="plus" size={13} />
                </button>
              </>
            );
          }}
        />
      )}

      {tab === 'presentation' && <YourDecks query={q} onAdd={handleAddPresentation} />}

      {choice.dialog}
      {counting && (
        <Suspense fallback={null}>
          <AddCountdownDialog
            label={label.trim() || undefined}
            onAdd={(it) => onAdd([it])}
            onClose={() => setCounting(false)}
          />
        </Suspense>
      )}
      {pickerPres && (
        <Dialog
          title={`Choose an arrangement of “${pickerPres.title}”`}
          width={860}
          onClose={() => setPickerPresId(null)}
          footer={
            <button type="button" className="small" onClick={() => setPickerPresId(null)}>
              Close
            </button>
          }
        >
          <SlidePreviewRoll
            p={pickerPres}
            onAddArrangement={(arrId) => {
              addPresentation(pickerPres, arrId);
              setPickerPresId(null);
            }}
          />
        </Dialog>
      )}
    </div>
  );
}
