import { type ActionId, type Media, newId, type PlaylistItem, type Presentation } from '@ordo/domain';
import { useMemo, useState } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { PropertyRow, SegmentedControl, Select } from '../../components/fields.tsx';
import { Icon, playlistItemIconName } from '../../components/Icons.tsx';
import { SlidePreviewRoll, slidePreviewRollHeight } from '../../components/SlidePreviewRoll.tsx';
import { VirtualList } from '../../components/VirtualList.tsx';
import { accessTo, deckLink, isShared } from '../../lib/access.ts';
import { isTimeOfDay } from '../../lib/countdownStyle.ts';
import { MEDIA_KIND_LABEL } from '../../lib/mediaKinds.ts';
import { headerAddEntry, itemKindLabel, newHeader, playlistActionLabel } from '../../lib/playlistItems.ts';
import { navigate } from '../../useRoute.ts';
import { useLibrary } from '../../state/library.ts';
import { useSearch } from '../../services/search.ts';
import { stateTag } from '../library/mediaShared.tsx';
import { OwnerLine, ownerText } from '../library/OwnerTag.tsx';
import { YourDecks } from './YourDecks.tsx';

/** The actions a playlist item can run, by the names they have elsewhere. */
export const ACTIONS: { value: ActionId; label: string }[] = (
  [
    'clearAll',
    'clearSlide',
    'toggleBlankText',
    'toggleBlack',
    'clearLowerThird',
    'clearProps',
    'clearMedia',
    'clearBackground',
    'logo',
  ] as const
).map((value) => ({ value, label: playlistActionLabel(value) }));

type BrowserTab = 'presentation' | 'media' | 'other';

/** A double click on a row's button is two clicks on it, never the row's own (which adds the item). */
const ownClicks = {
  onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
};

/**
 * Insert presentations (with arrangement), media, timers and actions into a playlist
 * (design/30 §5.2): 3 segmented tabs (`Slides` | `Media` | `Timers & actions`), double-click to add,
 * and hover-revealed icon-only `+` button (accessible name `Add`). `locked` shows the list and adds nothing.
 */
export function AddItemsPanel({
  onAdd,
  onAddLoop,
  onCopyLoop,
  title = 'Library browser',
  locked = false,
}: {
  onAdd: (items: PlaylistItem[]) => void;
  /** Absent where a loop cannot be filled (Live). */
  onAddLoop?: () => void;
  /** Absent: no other playlist has a loop. */
  onCopyLoop?: () => void;
  title?: string;
  locked?: boolean;
}) {
  const lib = useLibrary((s) => s.data);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<BrowserTab>('presentation');
  const [time, setTime] = useState('10:00');
  const [label, setLabel] = useState('');
  const [action, setAction] = useState<ActionId>('clearAll');
  const [headerTitle, setHeaderTitle] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pickerPresId, setPickerPresId] = useState<string | null>(null);
  const pres = useMemo(() => new Map(lib.presentations.map((p) => [p.id, p])), [lib.presentations]);
  const media = useMemo(() => new Map(lib.media.map((m) => [m.id, m])), [lib.media]);
  const searchKind = tab === 'media' ? 'media' : 'presentation';
  const found = useSearch(q, { kind: searchKind, limit: 500 });
  const results = useMemo(
    () => (lib.access && tab === 'media' ? found.filter((d) => isShared(lib, d.id)) : found),
    [found, tab, lib],
  );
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
    if (locked) return;
    if (p.arrangements.length > 1) {
      setPickerPresId(p.id);
    } else {
      addPresentation(p, p.arrangements[0]?.id);
    }
  };

  const addMedia = (m: Media) => {
    if (locked || m.state !== 'ready') return;
    onAdd([{ id: newId(), kind: 'media', mediaId: m.id, loop: m.loop, onEnd: 'hold' }]);
  };
  const addTitle = locked ? 'End the service to add items' : 'Add to playlist';

  return (
    <div className="add-items pl-pane pl-pane-alt">
      <div className="col" style={{ padding: '6px 8px', gap: 6, borderBottom: '1px solid var(--line)' }}>
        <div className="prop-section-title" style={{ margin: 0 }}>
          <span className="ellipsis">{title}</span>
        </div>
        {locked && <span className="muted small">End the service to add items.</span>}
        <SegmentedControl<BrowserTab>
          size="xs"
          ariaLabel="Insert item type"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'presentation', label: 'Slides' },
            { value: 'media', label: 'Media' },
            { value: 'other', label: onAddLoop ? 'Loops, timers…' : 'Timers & actions' },
          ]}
        />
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
                Decks, videos and pictures that play one after the other and start over, before a service for
                instance.
              </span>
              <div className="row wrap" style={{ gap: 6 }}>
                <button type="button" className="small" disabled={locked} onClick={onAddLoop}>
                  <Icon name="loop" size={12} />
                  Add loop
                </button>
                {onCopyLoop && (
                  <button type="button" className="small" disabled={locked} onClick={onCopyLoop}>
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
            <PropertyRow label="Target time">
              <input
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                style={{ width: '100%', maxWidth: 118 }}
              />
            </PropertyRow>
            <div className="row wrap" style={{ gap: 6, marginTop: 2 }}>
              <button
                type="button"
                className="small"
                disabled={locked || !isTimeOfDay(time)}
                title={!locked && !isTimeOfDay(time) ? 'Set the target time first' : undefined}
                onClick={() =>
                  onAdd([
                    {
                      id: newId(),
                      kind: 'timer',
                      timer: { kind: 'countdownTo', timeOfDay: time, label: label.trim() || undefined },
                    },
                  ])
                }
              >
                <Icon name="timer" size={12} />
                Add countdown
              </button>
              <button
                type="button"
                className="small"
                disabled={locked}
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
            <div className="prop-section-title">Action</div>
            <PropertyRow label="Action">
              <Select value={action} options={ACTIONS} onChange={setAction} style={{ flex: 1 }} />
            </PropertyRow>
            <div>
              <button
                type="button"
                className="small"
                disabled={locked}
                onClick={() => onAdd([{ id: newId(), kind: 'action', action }])}
              >
                <Icon name="action" size={12} />
                Add action
              </button>
            </div>
          </div>
        </div>
      ) : (
        <VirtualList
          items={results}
          style={{ flex: 1 }}
          rowHeight={(d) =>
            d.kind === 'presentation' && expandedId === d.id
              ? slidePreviewRollHeight(pres.get(d.id), true)
              : d.kind === 'presentation' && ownerText(accessTo(lib, 'presentations', d.id))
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
                    label: 'Add to playlist',
                    disabled: locked,
                    onSelect: () => handleAddPresentation(p),
                  },
                  ...(p.arrangements.length > 1
                    ? [
                        {
                          kind: 'submenu' as const,
                          label: 'Add with arrangement',
                          disabled: locked,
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
                    onSelect: () => navigate(`#/edit/${p.id}`),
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
                  label: 'Add to playlist',
                  disabled: locked || m.state !== 'ready',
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
                  <div className="row" style={{ alignItems: 'center', gap: 5, width: '100%', minHeight: 28 }}>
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
                      title={`${p.title} (${itemKindLabel('presentation', p)})${locked ? '' : ': double-click to add'}`}
                    >
                      <span className="ellipsis">{p.title}</span>
                      <OwnerLine access={accessTo(lib, 'presentations', p.id)} />
                    </span>
                    <button
                      type="button"
                      className="ghost icon-btn row-hover-actions"
                      aria-label="Add"
                      title={addTitle}
                      disabled={locked}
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
                        onAddArrangement={locked ? undefined : (arrId) => addPresentation(p, arrId)}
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
                  title={`${m.name} (${MEDIA_KIND_LABEL[m.kind]})${locked || !ready ? '' : ': double-click to add'}`}
                >
                  {m.name}
                </span>
                {!ready && stateTag(m)}
                <button
                  type="button"
                  className="ghost icon-btn row-hover-actions"
                  aria-label="Add"
                  disabled={locked || !ready}
                  title={
                    locked || ready
                      ? addTitle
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
