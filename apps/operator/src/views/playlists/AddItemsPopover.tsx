import { type Media, newId, type PlaylistItem, type Presentation, servicePartsOf } from '@ordo/domain';
import { lazy, type RefObject, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { SegmentedControl } from '../../components/fields.tsx';
import { Icon, playlistItemIconName } from '../../components/Icons.tsx';
import { usePopupOf } from '../../components/popupOf.ts';
import { SlidePreviewRoll, slidePreviewRollHeight } from '../../components/SlidePreviewRoll.tsx';
import { VirtualList } from '../../components/VirtualList.tsx';
import { accessTo, deckLink, isShared } from '../../lib/access.ts';
import { MEDIA_KIND_LABEL } from '../../lib/mediaKinds.ts';
import { headerAddEntry, itemKindLabel, newHeader } from '../../lib/playlistItems.ts';
import { newSection, newTrigger } from '../../lib/triggers.ts';
import { useSearch } from '../../services/search.ts';
import { useLibrary } from '../../state/library.ts';
import { navigate } from '../../useRoute.ts';
import { countdownItem } from '../countdown/item.ts';
import { stateTag } from '../library/mediaShared.tsx';
import { OwnerLine, ownerText } from '../library/OwnerTag.tsx';
import { useSongChoice } from '../band/SongFacts.tsx';
import { YourDecks } from './YourDecks.tsx';

const AddCountdownDialog = lazy(() =>
  import('../countdown/AddCountdownDialog.tsx').then((m) => ({ default: m.AddCountdownDialog })),
);

type PopoverTab = 'presentation' | 'media';

const ownClicks = {
  onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
};

/**
 * On-demand 520px quick-insert popover replacing the permanent AddItemsPanel column in PlaylistEditor.
 * Keeps lookup (Slides, Media, Your decks) separated from structural inserts (Header, Loop, Timer, Action),
 * stays open across multiple `+` clicks for rapid service building, and registers with `usePopupOf`.
 */
export function AddItemsPopover({
  playlistId,
  open,
  anchorRef,
  title,
  forLoop,
  inPlaylistIds,
  onAdd,
  onAddLoop,
  onCopyLoop,
  onMaybe,
  onClose,
}: {
  /** Where the editor's Back returns to. */
  playlistId: string;
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  title: string;
  forLoop?: boolean;
  inPlaylistIds: ReadonlySet<string>;
  onAdd: (items: PlaylistItem[]) => void;
  onAddLoop?: (part?: 'before' | 'after') => void;
  onCopyLoop?: () => void;
  /** Puts a song under "Maybe" (prd/16 MAYBE-1). */
  onMaybe?: (song: string) => void;
  onClose: () => void;
}) {
  const lib = useLibrary((s) => s.data);
  const popRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<PopoverTab>('presentation');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pickerPresId, setPickerPresId] = useState<string | null>(null);
  const [counting, setCounting] = useState(false);

  const pres = useMemo(() => new Map(lib.presentations.map((p) => [p.id, p])), [lib.presentations]);
  const media = useMemo(() => new Map(lib.media.map((m) => [m.id, m])), [lib.media]);
  const found = useSearch(q, { kind: tab, limit: 500 });
  const listed = useMemo(() => {
    let list = lib.access && tab === 'media' ? found.filter((d) => isShared(lib, d.id)) : found;
    if (forLoop) {
      list = list.filter((d) => {
        if (d.kind === 'presentation') return pres.get(d.id)?.kind !== 'song';
        const m = media.get(d.id);
        return m && m.kind !== 'audio';
      });
    }
    return list;
  }, [found, tab, lib, forLoop, pres, media]);

  const choice = useSongChoice(listed, pres, (p) => handleAddPresentation(p));
  const { results } = choice;
  usePopupOf(popRef, anchorRef, open && !counting && !pickerPresId && !choice.open, onClose);

  const pickerPres = pickerPresId ? (pres.get(pickerPresId) ?? null) : null;

  useLayoutEffect(() => {
    if (!open || !popRef.current) return;
    const place = () => {
      const w = Math.min(520, window.innerWidth - 24);
      const h = Math.min(620, window.innerHeight - 96);
      const tr = anchorRef.current?.getBoundingClientRect();
      const left = tr
        ? Math.max(12, Math.min(tr.right + 12, window.innerWidth - w - 12))
        : Math.max(12, Math.round((window.innerWidth - w) / 2));
      const top = Math.max(54, Math.min(82, window.innerHeight - h - 16));
      setPos({ left: Math.round(left), top: Math.round(top) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, anchorRef]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => searchRef.current?.focus());
    const onOutside = (e: Event) => {
      if (counting || pickerPresId || choice.open) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (popRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.('[data-popup-portal], .ctx-menu, .dialog, .select-popover'))
        return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || counting || pickerPresId || choice.open) return;
      e.stopPropagation();
      onClose();
      anchorRef.current?.focus();
    };
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, anchorRef, counting, pickerPresId, choice.open]);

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
    if (m.countdown) return onAdd([countdownItem(m)]);
    onAdd([{ id: newId(), kind: 'media', mediaId: m.id, loop: m.loop, onEnd: 'hold' }]);
  };

  if (!open && !counting && !pickerPres && !choice.open) return null;

  return (
    <>
      {open &&
        createPortal(
          <div
            ref={popRef}
            className="add-popover add-items"
            role="dialog"
            aria-label={title}
            data-keys="off"
            data-add-popover
            style={{ position: 'fixed', left: pos.left, top: pos.top }}
          >
            <div className="add-pop-head">
              <div className="row" style={{ gap: 8 }}>
                <span className="bold small ellipsis grow">{title}</span>
                <SegmentedControl<PopoverTab>
                  size="xs"
                  ariaLabel="Insert item type"
                  value={tab}
                  onChange={setTab}
                  options={[
                    { value: 'presentation', label: 'Slides' },
                    { value: 'media', label: 'Media' },
                  ]}
                />
                <button type="button" className="ghost icon-btn" onClick={onClose} aria-label="Close">
                  <Icon name="close" size={12} />
                </button>
              </div>
              <div className="row" style={{ position: 'relative' }}>
                <Icon
                  name="search"
                  size={13}
                  className="muted"
                  style={{ position: 'absolute', left: 9, pointerEvents: 'none' }}
                />
                <input
                  ref={searchRef}
                  className="grow"
                  placeholder={tab === 'media' ? 'Search media…' : 'Search title, lyrics, CCLI, tag…'}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  style={{ paddingLeft: 28, paddingRight: q ? 24 : undefined }}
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
            </div>

            {!forLoop && tab === 'presentation' && choice.narrow && (
              <div className="add-pop-struct">{choice.narrow}</div>
            )}
            {!forLoop && (
              <div className="add-pop-struct">
                <span className="muted xs">Insert:</span>
                <button
                  type="button"
                  className="small"
                  aria-haspopup="menu"
                  title="A heading that sets the lights, the stage and the timer as its part begins"
                  onClick={(e) =>
                    openContextMenu(
                      e,
                      servicePartsOf(lib.settings.serviceParts).map((p) => ({
                        label: p.name,
                        onSelect: () => {
                          onAdd([newSection(p)]);
                          onClose();
                        },
                      })),
                      { ariaLabel: 'Section' },
                    )
                  }
                >
                  <Icon name="layers" size={12} />
                  Section
                </button>
                {headerAddEntry() && (
                  <button
                    type="button"
                    className="small"
                    onClick={() => {
                      onAdd([newHeader('Header')]);
                      onClose();
                    }}
                  >
                    Add header
                  </button>
                )}
                {onAddLoop && (
                  <>
                    <button
                      type="button"
                      className="small"
                      title="A loop with music and a countdown to the service"
                      onClick={() => {
                        onAddLoop('before');
                        onClose();
                      }}
                    >
                      <Icon name="music" size={12} />
                      Add Pre-service
                    </button>
                    <button
                      type="button"
                      className="small"
                      title="A loop with music for when the service is over"
                      onClick={() => {
                        onAddLoop('after');
                        onClose();
                      }}
                    >
                      <Icon name="music" size={12} />
                      Add Post-service
                    </button>
                    <button
                      type="button"
                      className="small"
                      onClick={() => {
                        onAddLoop();
                        onClose();
                      }}
                    >
                      <Icon name="loop" size={12} />
                      Add loop
                    </button>
                  </>
                )}
                {onCopyLoop && (
                  <button
                    type="button"
                    className="small"
                    onClick={() => {
                      onClose();
                      onCopyLoop();
                    }}
                  >
                    <Icon name="copy" size={12} />
                    Copy loop…
                  </button>
                )}
                <button
                  type="button"
                  className="small"
                  onClick={() => {
                    setCounting(true);
                    onClose();
                  }}
                >
                  <Icon name="timer" size={12} />
                  Countdown…
                </button>
                <button
                  type="button"
                  className="small"
                  onClick={() => {
                    onAdd([{ id: newId(), kind: 'timer', timer: { kind: 'elapsed' } }]);
                    onClose();
                  }}
                >
                  <Icon name="clock" size={12} />
                  Elapsed timer
                </button>
                <button
                  type="button"
                  className="small ghost"
                  aria-haspopup="menu"
                  onClick={(e) =>
                    openContextMenu(e, [
                      {
                        label: 'Custom trigger',
                        onSelect: () => {
                          onAdd([newTrigger()]);
                          onClose();
                        },
                      },
                    ])
                  }
                >
                  More
                </button>
              </div>
            )}

            <div className="add-pop-list">
              <VirtualList
                items={results}
                style={{ flex: 1, minHeight: 220 }}
                rowHeight={(d) =>
                  d.kind === 'presentation' && expandedId === d.id
                    ? slidePreviewRollHeight(pres.get(d.id), true)
                    : d.kind === 'presentation' && ownerText(accessTo(lib, 'presentations', d.id))
                      ? 44 + (choice.tall(d.id) ? 14 : 0)
                      : choice.tall(d.id)
                        ? 44
                        : 34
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
                        { label: 'Add to playlist', onSelect: () => handleAddPresentation(p) },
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
                          onSelect: () => {
                            onClose();
                            navigate({ name: 'edit', id: p.id, from: { name: 'playlists', id: playlistId } });
                          },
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
                        disabled: m.state !== 'ready',
                        onSelect: () => addMedia(m),
                      },
                    ],
                    { ariaLabel: `${m.name} actions` },
                  );
                }}
                render={(d) => {
                  const alreadyIn = inPlaylistIds.has(d.id);
                  if (d.kind === 'presentation') {
                    const p = pres.get(d.id);
                    if (!p) return null;
                    const isExpanded = expandedId === p.id;
                    return (
                      <>
                        <div
                          className={`row${choice.under(p.id) ? ' vl-version' : ''}`}
                          style={{ alignItems: 'center', gap: 6, width: '100%', minHeight: 30 }}
                        >
                          <button
                            type="button"
                            className="ghost icon-btn"
                            style={{ width: 20, height: 20, minHeight: 20 }}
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
                          <Icon
                            name={playlistItemIconName('presentation', p.kind)}
                            size={12}
                            className="muted"
                          />
                          <span
                            className="col grow"
                            style={{ gap: 0, minWidth: 0 }}
                            title={`${p.title} (${itemKindLabel('presentation', p)}): click + or double-click to add`}
                          >
                            <span className="ellipsis">{p.title}</span>
                            {choice.facts(p.id)}
                            <OwnerLine access={accessTo(lib, 'presentations', p.id)} />
                          </span>
                          {choice.versions(p.id)}
                          {onMaybe && p.kind === 'song' && !alreadyIn && (
                            <button
                              type="button"
                              className="ghost small row-hover-actions"
                              title="Keep it in mind for this plan; the band does not see it"
                              {...ownClicks}
                              onClick={(e) => {
                                e.stopPropagation();
                                onMaybe(p.id);
                              }}
                            >
                              Maybe
                            </button>
                          )}
                          {alreadyIn && (
                            <span className="tag green xs">
                              <Icon name="check" size={10} /> In service
                            </span>
                          )}
                          <button
                            type="button"
                            className="small icon-btn"
                            aria-label={`Add ${p.title}`}
                            title="Add to playlist"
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
                                paddingTop: 4,
                                borderTop: '1px solid var(--line)',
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
                    <div
                      className="row"
                      style={{ alignItems: 'center', gap: 6, width: '100%', minHeight: 30 }}
                    >
                      <Icon name={m.kind} size={12} className="muted" />
                      <span
                        className="ellipsis grow"
                        title={`${m.name} (${MEDIA_KIND_LABEL[m.kind]})${!ready ? '' : ': click + or double-click to add'}`}
                      >
                        {m.name}
                      </span>
                      {!ready && stateTag(m)}
                      {alreadyIn && (
                        <span className="tag green xs">
                          <Icon name="check" size={10} /> In service
                        </span>
                      )}
                      <button
                        type="button"
                        className="small icon-btn"
                        aria-label={`Add ${m.name}`}
                        disabled={!ready}
                        title={
                          ready
                            ? 'Add to playlist'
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
                    </div>
                  );
                }}
              />
            </div>

            {tab === 'presentation' && <YourDecks query={q} onAdd={handleAddPresentation} />}

            <div className="add-pop-foot">
              <span>Click + to add multiple items in a row</span>
              <span>
                <span className="kbd">Esc</span> to close
              </span>
            </div>
          </div>,
          document.body,
        )}

      {choice.dialog}
      {counting && (
        <Suspense fallback={null}>
          <AddCountdownDialog
            onAdd={(it) => {
              onAdd([it]);
              setCounting(false);
              onClose();
            }}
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
    </>
  );
}
