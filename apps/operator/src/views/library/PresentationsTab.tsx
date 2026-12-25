import { api, ApiFailure } from '@ordo/client';
import { DEFAULT_THEME, newId, type Playlist, type Presentation, type PresentationKind } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { useMemo, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { PropertyRow, Select } from '../../components/fields.tsx';
import { Icon, playlistItemIconName } from '../../components/Icons.tsx';
import { SlidePreviewRoll, slidePreviewRollHeight } from '../../components/SlidePreviewRoll.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { VirtualList } from '../../components/VirtualList.tsx';
import { useLivePlaylistId, useLockedIds } from '../../hooks.ts';
import { accessTo, hasOwners, mayEdit, mayLeaveBooth, mayManage, mayOwn } from '../../lib/access.ts';
import type { LibraryData } from '../../lib/libraryData.ts';
import { removeLocal, upsertLocal, useLibrary } from '../../state/library.ts';
import { useSearch } from '../../services/search.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { setUi, useUi } from '../../state/ui.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { navigate } from '../../useRoute.ts';
import { chunk, PAGES, useChunk } from '../../pages.ts';
import { NewSongHost, warmNewSong } from './NewSongHost.tsx';
import { OwnerLine, OwnerTag } from './OwnerTag.tsx';

/**
 * What Booth does with others' decks and folders, loaded on a hub with accounts only: when the list opens, so that it is
 * there before the first click.
 */
const BOOTH_ACTIONS = chunk('./boothActions.ts', () => import('./boothActions.ts'));
type BoothActions = Awaited<ReturnType<typeof BOOTH_ACTIONS.load>>;
async function asBooth(act: (a: BoothActions) => Promise<boolean>): Promise<boolean> {
  const a = await BOOTH_ACTIONS.load().catch(() => undefined);
  if (a) return act(a);
  toast('Part of ordo could not be loaded from the hub. Check the connection, then try again.', 'error');
  return false;
}

export function explainSaveError(e: unknown): string {
  if (e instanceof ApiFailure && e.status === 423)
    return 'It is used by the live playlist and locked until End service.';
  if (e instanceof ApiFailure && e.status === 409 && (e.code === 'conflict' || e.code.startsWith('http_')))
    return 'Someone else changed it meanwhile. Reload and try again.';
  return errorText(e);
}

/**
 * What Duplicate makes. With accounts the folder of the deck may not be there for Booth, or take nothing new from it: the
 * copy then goes without one, as copies in Decks do.
 */
export async function duplicateOf(p: Presentation, lib: LibraryData): Promise<Presentation> {
  const title = `${p.title} (copy)`;
  if (hasOwners(lib)) return (await import('../editor/deckCopy.ts')).asCopy(p, lib, title);
  return { ...structuredClone(p), id: newId(), rev: 1, title };
}

export async function savePresentation(p: Presentation): Promise<Presentation | undefined> {
  try {
    const saved = await api<Presentation>(`/presentations/${p.id}`, { method: 'PUT', json: p });
    upsertLocal('presentations', saved);
    return saved;
  } catch (e) {
    toast(`Could not save “${p.title}”: ${explainSaveError(e)}`, 'error');
    return undefined;
  }
}

export async function createPresentation(kind: PresentationKind, folderId?: string): Promise<void> {
  const p: Presentation = {
    id: newId(),
    rev: 1,
    title: kind === 'loop' ? 'New announcement loop' : 'New presentation',
    kind,
    meta: { tags: [] },
    folderId,
    sections: [
      {
        id: newId(),
        label: kind === 'loop' ? 'Announcements' : 'Slides',
        short: 'S',
        slides: [{ id: newId(), objects: [] }],
      },
    ],
    arrangements: [],
    loop: kind === 'loop' ? { defaultSlideMs: 8000 } : undefined,
    themeId: DEFAULT_THEME.id,
    archived: false,
    source: { kind: 'manual' },
  };
  try {
    const saved = await api<Presentation>('/presentations', { method: 'POST', json: p });
    upsertLocal('presentations', saved);
    navigate({ name: 'edit', id: saved.id });
  } catch (e) {
    toast(`Could not create: ${errorText(e)}`, 'error');
  }
}

const CLOSED_FOLDER = 'Booth can use the decks in this folder, but not add to it.';

function FolderSide(props: {
  folders: Folder[];
  tags: string[];
  tag?: string;
  setTag: (t?: string) => void;
}) {
  const folderId = useUi((s) => s.libraryFolderId);
  const lib = useLibrary((s) => s.data);
  // With accounts a row also says whose folder it is, and takes the width for its words (styles.css `.link.owned`).
  const owned = hasOwners(lib) ? ' owned' : '';
  const [name, setName] = useState('');
  const addFolder = async () => {
    if (!name.trim()) return;
    try {
      const f = await api<Folder>('/folders', { method: 'POST', json: { name: name.trim() } });
      upsertLocal('folders', f);
      setName('');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const rename = async (f: Folder) => {
    const n = prompt('Folder name', f.name);
    if (!n?.trim()) return;
    try {
      upsertLocal(
        'folders',
        await api<Folder>(`/folders/${f.id}`, { method: 'PUT', json: { ...f, name: n.trim() } }),
      );
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const del = async (f: Folder) => {
    if (
      !(await confirmDialog(
        'Delete folder',
        `Delete “${f.name}”? Presentations in it stay in the library.`,
        'Delete',
        true,
      ))
    )
      return;
    try {
      await api(`/folders/${f.id}`, { method: 'DELETE' });
      removeLocal('folders', f.id);
      if (folderId === f.id) setUi({ libraryFolderId: undefined });
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const leave = async (f: Folder) => {
    if ((await asBooth((a) => a.removeFolderFromBooth(f))) && folderId === f.id)
      setUi({ libraryFolderId: undefined });
  };
  return (
    <div className="side col" style={{ gap: 4 }}>
      <h4>Folders</h4>
      <span
        className={`link ${folderId === undefined ? 'active' : ''}`}
        onClick={() => setUi({ libraryFolderId: undefined })}
      >
        All presentations
      </span>
      <span
        className={`link ${folderId === null ? 'active' : ''}`}
        onClick={() => setUi({ libraryFolderId: null })}
      >
        Archived
      </span>
      {props.folders.map((f) => {
        const access = accessTo(lib, 'folders', f.id);
        const may = {
          rename: mayEdit(access),
          del: mayOwn(access),
          leave: mayLeaveBooth(access) && !!access.owner,
        };
        return (
          <span
            key={f.id}
            className={`link ${folderId === f.id ? 'active' : ''}${owned}`}
            title={owned ? f.name : undefined}
            onClick={() => setUi({ libraryFolderId: f.id })}
            onContextMenu={(e) => {
              openContextMenu(
                e,
                [
                  { label: 'Open folder', onSelect: () => setUi({ libraryFolderId: f.id }) },
                  ...(may.rename ? [{ label: 'Rename folder…', onSelect: () => void rename(f) }] : []),
                  ...(may.leave ? [{ label: 'Remove from Booth…', onSelect: () => void leave(f) }] : []),
                  ...(may.del
                    ? [
                        { kind: 'separator' as const },
                        { label: 'Delete folder…', danger: true, onSelect: () => void del(f) },
                      ]
                    : []),
                ],
                { ariaLabel: `Folder ${f.name} actions` },
              );
            }}
          >
            <span className="grow ellipsis row" style={{ gap: 6, alignItems: 'center' }}>
              <Icon name="folder" size={13} />
              <span className="col" style={{ gap: 0, minWidth: 0 }}>
                <span className="ellipsis folder-name">{f.name}</span>
                <OwnerLine access={access} />
              </span>
            </span>
            <span className="folder-acts">
              {may.rename && (
                <button
                  type="button"
                  className="ghost small"
                  aria-label={`Rename ${f.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void rename(f);
                  }}
                >
                  <Icon name="edit" size={12} />
                  <span className="touch-label">Rename</span>
                </button>
              )}
              {may.leave && (
                <button
                  type="button"
                  className="ghost small"
                  aria-label={`Remove ${f.name} from Booth`}
                  title="Remove from Booth"
                  onClick={(e) => {
                    e.stopPropagation();
                    void leave(f);
                  }}
                >
                  <Icon name="close" size={12} />
                  <span className="touch-label">Remove from Booth</span>
                </button>
              )}
              {may.del && (
                <button
                  type="button"
                  className="ghost small"
                  aria-label={`Delete ${f.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void del(f);
                  }}
                >
                  <Icon name="trash" size={12} />
                  <span className="touch-label">Delete</span>
                </button>
              )}
            </span>
          </span>
        );
      })}
      <div className="row" style={{ marginTop: 6 }}>
        <input
          className="grow"
          placeholder="New folder"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void addFolder()}
        />
      </div>
      {props.tags.length > 0 && (
        <>
          <h4 style={{ marginTop: 14 }}>Tags</h4>
          <div className="row wrap" style={{ gap: 4 }}>
            {props.tags.map((t) => (
              <button
                key={t}
                type="button"
                className={`small ${props.tag === t ? 'on' : ''}`}
                onClick={() => props.setTag(props.tag === t ? undefined : t)}
              >
                {t}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function PresentationsTab() {
  const lib = useLibrary((s) => s.data);
  const folderId = useUi((s) => s.libraryFolderId);
  const locked = useLockedIds();
  const [q, setQ] = useState('');
  const [tag, setTag] = useState<string>();
  const [newSong, setNewSong] = useState(false);
  // The dialog's chunk state, read only (NewSongHost and the button start the load): the button's aria-busy.
  const newSongStatus = useChunk(PAGES.newSong, false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const byId = useMemo(() => new Map(lib.presentations.map((p) => [p.id, p])), [lib.presentations]);
  const tags = useMemo(
    () => [...new Set(lib.presentations.flatMap((p) => p.meta.tags ?? []))].sort(),
    [lib.presentations],
  );
  const docs = useSearch(q, {
    kind: 'presentation',
    includeArchived: folderId === null,
    folderId: folderId ?? undefined,
    tag,
  });
  const results = useMemo(() => {
    const list = docs.map((d) => byId.get(d.id)!).filter(Boolean);
    return folderId === null ? list.filter((p) => p.archived) : list;
  }, [docs, folderId, byId]);
  const folders = lib.folders;
  const accounts = hasOwners(lib);
  useChunk(BOOTH_ACTIONS, accounts);

  const unsavedItems = useUnsaved((s) => s.items);
  const setArchived = (p: Presentation, archived: boolean) => void savePresentation({ ...p, archived });
  const may = (p: Presentation) => {
    const a = accessTo(lib, 'presentations', p.id);
    return {
      a,
      edit: mayEdit(a),
      manage: mayManage(a),
      del: mayOwn(a),
      leave: mayLeaveBooth(a, p.kind === 'song'),
    };
  };
  const leaveBooth = (p: Presentation) => asBooth((a) => a.removeDeckFromBooth(p, locked.has(p.id)));
  // Without accounts a move changes nothing for anyone, and is not asked about.
  const agreed = async (p: Presentation, fid: string) => !accounts || asBooth((a) => a.moveAgreed(p, fid));
  const move = async (p: Presentation, fid: string) => {
    if ((p.folderId ?? '') === fid || !(await agreed(p, fid))) return;
    const now = useLibrary.getState().data.presentations.find((x) => x.id === p.id) ?? p;
    await savePresentation({ ...now, folderId: fid || undefined });
  };
  /** The folders a deck may go into: those Booth may change, and the one it is in. */
  const foldersFor = (p: Presentation) =>
    folders.filter((f) => f.id === p.folderId || mayEdit(accessTo(lib, 'folders', f.id)));
  const closedFolder = !!folderId && !mayEdit(accessTo(lib, 'folders', folderId));
  const del = async (p: Presentation) => {
    const dirtyEntry = useUnsaved.getState().items[`pres:${p.id}`];
    if (
      !(await confirmDialog(
        'Delete presentation',
        `Delete “${p.title}” and its history?${dirtyEntry ? ' Its unsaved edits will also be discarded.' : ''} Archive keeps it instead.`,
        'Delete',
        true,
      ))
    )
      return;
    try {
      await api(`/presentations/${p.id}`, { method: 'DELETE' });
      await dirtyEntry?.discard();
      removeLocal('presentations', p.id);
    } catch (e) {
      toast(`Could not delete: ${explainSaveError(e)}`, 'error');
    }
  };

  const livePlaylistId = useLivePlaylistId();
  const duplicatePresentation = async (p: Presentation) => {
    try {
      const copy = await duplicateOf(p, useLibrary.getState().data);
      // copyOf: the hub gives the copy the source's deck-embedded faces (B3).
      const saved = await api<Presentation>(`/presentations?copyOf=${encodeURIComponent(p.id)}`, {
        method: 'POST',
        json: copy,
      });
      upsertLocal('presentations', saved);
      toast(`Duplicated as “${saved.title}”.`, 'ok');
    } catch (e) {
      toast(`Could not duplicate: ${explainSaveError(e)}`, 'error');
    }
  };
  const addToPlaylist = async (p: Presentation, pl: Playlist) => {
    try {
      const next: Playlist = {
        ...pl,
        items: [
          ...pl.items,
          {
            id: newId(),
            kind: 'presentation',
            presentationId: p.id,
            arrangementId: p.arrangements[0]?.id,
          },
        ],
      };
      const saved = await api<Playlist>(`/playlists/${pl.id}`, { method: 'PUT', json: next });
      upsertLocal('playlists', saved);
      toast(`Added “${p.title}” to ${pl.name}.`, 'ok');
    } catch (e) {
      toast(`Could not add to playlist: ${errorText(e)}`, 'error');
    }
  };

  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const selectedPres = results.find((p) => p.id === selectedId) ?? results[0];

  const listPane = (
    <div className="pl-pane">
      <div className="pl-pane-head wrap" style={{ gap: 6 }}>
        <input
          className="grow"
          style={{ minWidth: 180 }}
          autoFocus
          placeholder={`Search ${lib.presentations.length} presentations: title, lyrics, CCLI, tag…`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button
          type="button"
          className="primary small"
          disabled={closedFolder}
          title={closedFolder ? CLOSED_FOLDER : undefined}
          aria-busy={newSong && newSongStatus.status === 'loading' ? true : undefined}
          onPointerEnter={() => warmNewSong()}
          onFocus={() => warmNewSong()}
          onClick={() => {
            warmNewSong();
            setNewSong(true);
          }}
        >
          <Icon name="plus" size={12} />
          New song
        </button>
        <button
          type="button"
          className="small"
          disabled={closedFolder}
          title={closedFolder ? CLOSED_FOLDER : undefined}
          onClick={() => void createPresentation('slides', folderId ?? undefined)}
        >
          New slides
        </button>
        <button
          type="button"
          className="small"
          disabled={closedFolder}
          title={closedFolder ? CLOSED_FOLDER : undefined}
          onClick={() => void createPresentation('loop', folderId ?? undefined)}
        >
          New announcement loop
        </button>
      </div>
      <VirtualList
        items={results}
        style={{ flex: 1 }}
        rowHeight={(p) => (expandedId === p.id ? slidePreviewRollHeight(p, false) : 48)}
        rowClass={(p) => `${selectedPres?.id === p.id ? 'sel ' : ''}${expandedId === p.id ? 'expanded' : ''}`}
        keyOf={(p) => p.id}
        onRowClick={(p) => setSelectedId(p.id)}
        onRowContextMenu={(e, p) => {
          setSelectedId(p.id);
          const isLocked = locked.has(p.id);
          const { edit, manage, del: mayDel, leave } = may(p);
          const isExpanded = expandedId === p.id;
          const editablePlaylists = lib.playlists.filter((pl) => pl.id !== livePlaylistId);
          openContextMenu(
            e,
            [
              {
                label: edit ? 'Edit presentation' : 'View presentation',
                onSelect: () => navigate({ name: 'edit', id: p.id }),
              },
              {
                label: isExpanded ? 'Collapse slide preview' : 'Preview slides',
                onSelect: () => setExpandedId(isExpanded ? null : p.id),
              },
              { label: 'Duplicate', onSelect: () => void duplicatePresentation(p) },
              { kind: 'separator' },
              ...(manage && folders.length > 0
                ? [
                    {
                      kind: 'submenu' as const,
                      label: 'Move to folder',
                      disabled: isLocked,
                      items: [
                        {
                          label: 'No folder',
                          checked: !p.folderId,
                          disabled: isLocked,
                          onSelect: () => void move(p, ''),
                        },
                        ...foldersFor(p).map((f) => ({
                          label: f.name,
                          checked: p.folderId === f.id,
                          disabled: isLocked,
                          onSelect: () => void move(p, f.id),
                        })),
                      ],
                    },
                  ]
                : []),
              ...(editablePlaylists.length > 0
                ? [
                    {
                      kind: 'submenu' as const,
                      label: 'Add to playlist',
                      items: editablePlaylists.map((pl) => ({
                        label: pl.name,
                        onSelect: () => void addToPlaylist(p, pl),
                      })),
                    },
                  ]
                : []),
              ...(manage
                ? [
                    {
                      label: p.archived ? 'Unarchive' : 'Archive',
                      disabled: isLocked,
                      onSelect: () => setArchived(p, !p.archived),
                    },
                  ]
                : []),
              ...(leave || mayDel ? [{ kind: 'separator' as const }] : []),
              ...(leave
                ? [
                    {
                      label: 'Remove from Booth…',
                      danger: !mayDel,
                      onSelect: () => void leaveBooth(p),
                    },
                  ]
                : []),
              ...(mayDel
                ? [
                    {
                      label: 'Delete…',
                      danger: true,
                      disabled: isLocked,
                      onSelect: () => void del(p),
                    },
                  ]
                : []),
            ],
            { ariaLabel: `${p.title} actions` },
          );
        }}
        onRowDoubleClick={(p) => navigate({ name: 'edit', id: p.id })}
        render={(p) => {
          const isExpanded = expandedId === p.id;
          const { a, edit, manage, del: mayDel, leave } = may(p);
          return (
            <>
              <div className="row" style={{ alignItems: 'center', gap: 7, width: '100%', minHeight: 34 }}>
                <button
                  type="button"
                  className="ghost icon-btn"
                  style={{ width: 20, height: 20, minHeight: 20 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(p.id);
                    setExpandedId(isExpanded ? null : p.id);
                  }}
                  title={isExpanded ? 'Collapse preview' : 'Expand slide preview'}
                  aria-label={isExpanded ? 'Collapse preview' : 'Expand slide preview'}
                >
                  <Icon name={isExpanded ? 'chevronDown' : 'chevronRight'} size={12} />
                </button>
                <Icon name={playlistItemIconName('presentation', p.kind)} size={13} className="muted" />
                <div
                  className="col grow"
                  style={{ gap: 0, cursor: 'pointer', minWidth: 0 }}
                  title={
                    edit ? 'Click to inspect, double-click to edit' : 'Click to inspect, double-click to view'
                  }
                >
                  <span className="ellipsis row" style={{ gap: 5, alignItems: 'center' }}>
                    <b className="ellipsis">{p.title}</b>
                    <OwnerTag access={a} />
                    {Boolean(unsavedItems[`pres:${p.id}`]) && <span className="tag amber">unsaved</span>}
                    {locked.has(p.id) && <span className="tag red">live · locked</span>}
                    {p.archived && <span className="tag">archived</span>}
                  </span>
                  <span className="muted ellipsis" style={{ fontSize: 10.5 }}>
                    {[
                      p.kind === 'song' ? 'Song' : p.kind === 'loop' ? 'Announcement loop' : 'Slides',
                      p.meta.author,
                      p.meta.ccli && `CCLI ${p.meta.ccli}`,
                      `${p.sections.length} ${p.sections.length === 1 ? 'section' : 'sections'}`,
                      p.meta.tags?.length ? p.meta.tags.join(', ') : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                <span className="row row-hover-actions" style={{ gap: 3, flexShrink: 0 }}>
                  <a className="btn small" href={`#/edit/${p.id}`} onClick={(e) => e.stopPropagation()}>
                    <Icon name={edit ? 'edit' : 'eye'} size={11} />
                    {edit ? 'Edit' : 'View'}
                  </a>
                  {manage && (
                    <button
                      type="button"
                      className="small ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        setArchived(p, !p.archived);
                      }}
                    >
                      {p.archived ? 'Unarchive' : 'Archive'}
                    </button>
                  )}
                  {leave && !mayDel && (
                    <button
                      type="button"
                      className="small ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        void leaveBooth(p);
                      }}
                    >
                      Remove from Booth
                    </button>
                  )}
                  {mayDel && (
                    <button
                      type="button"
                      className="ghost icon-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        void del(p);
                      }}
                      title="Delete"
                      aria-label="Delete"
                    >
                      <Icon name="trash" size={12} />
                      <span className="touch-label">Delete</span>
                    </button>
                  )}
                </span>
              </div>
              {isExpanded && (
                <div
                  className="col"
                  style={{
                    width: '100%',
                    marginTop: 6,
                    padding: '8px 10px',
                    background: 'var(--bg)',
                    borderRadius: 3,
                    border: '1px solid var(--line)',
                    gap: 8,
                    boxSizing: 'border-box',
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <SlidePreviewRoll p={p} />
                  <div
                    className="row"
                    style={{
                      justifyContent: 'flex-end',
                      alignItems: 'center',
                      paddingTop: 6,
                      borderTop: '1px solid var(--line)',
                      gap: 6,
                      flexShrink: 0,
                    }}
                  >
                    <button type="button" className="small" onClick={() => setExpandedId(null)}>
                      Close preview
                    </button>
                    <a className="btn small primary" href={`#/edit/${p.id}`}>
                      <Icon name={edit ? 'edit' : 'eye'} size={11} />
                      Open in Editor
                    </a>
                  </div>
                </div>
              )}
            </>
          );
        }}
      />
    </div>
  );

  const sel = selectedPres && may(selectedPres);
  const inspectorPane =
    selectedPres && sel ? (
      <div className="pl-pane pl-pane-alt">
        <div className="pl-pane-head">
          <span className="prop-section-title ellipsis grow" style={{ margin: 0 }}>
            Presentation Inspector
          </span>
          <a className="btn small primary" href={`#/edit/${selectedPres.id}`}>
            <Icon name={sel.edit ? 'edit' : 'eye'} size={11} />
            {sel.edit ? 'Edit' : 'View'}
          </a>
        </div>
        <div className="pl-pane-scroll">
          <div className="prop-section">
            <div className="prop-section-title">Slide Preview</div>
            <SlidePreviewRoll p={selectedPres} compact />
          </div>
          <div className="prop-section">
            <div className="prop-section-title">Metadata</div>
            <PropertyRow label="Type">
              <span className="tag">
                {selectedPres.kind === 'song'
                  ? 'Song'
                  : selectedPres.kind === 'loop'
                    ? 'Announcement loop'
                    : 'Slides'}
              </span>
            </PropertyRow>
            {sel.a.owner && (
              <PropertyRow label="Owner">
                <span className="small ellipsis" title={sel.a.owner.name}>
                  {sel.a.owner.name || 'Someone'}
                  {sel.a.mine ? ' (you)' : ''}
                </span>
              </PropertyRow>
            )}
            {!sel.edit && (
              <PropertyRow label="In Booth">
                <span className="small">Can view: use it, but not change it</span>
              </PropertyRow>
            )}
            {sel.manage && folders.length > 0 && (
              <PropertyRow label="Folder">
                <Select
                  ariaLabel="Folder"
                  value={selectedPres.folderId ?? ''}
                  disabled={locked.has(selectedPres.id)}
                  options={[
                    { value: '', label: 'No folder' },
                    ...foldersFor(selectedPres).map((f) => ({ value: f.id, label: f.name })),
                  ]}
                  onChange={(fid) => void move(selectedPres, fid)}
                />
              </PropertyRow>
            )}
            {selectedPres.meta.author && (
              <PropertyRow label="Author">
                <span className="small">{selectedPres.meta.author}</span>
              </PropertyRow>
            )}
            {selectedPres.meta.ccli && (
              <PropertyRow label="CCLI">
                <span className="small mono">{selectedPres.meta.ccli}</span>
              </PropertyRow>
            )}
            <PropertyRow label="Sections">
              <span className="small">{selectedPres.sections.length}</span>
            </PropertyRow>
          </div>
          <div className="prop-section">
            <div className="row wrap" style={{ gap: 6 }}>
              <button
                type="button"
                className="small"
                onClick={() => void duplicatePresentation(selectedPres)}
              >
                <Icon name="copy" size={12} />
                Duplicate
              </button>
              {sel.manage && (
                <button
                  type="button"
                  className="small"
                  disabled={locked.has(selectedPres.id)}
                  onClick={() => setArchived(selectedPres, !selectedPres.archived)}
                >
                  {selectedPres.archived ? 'Unarchive' : 'Archive'}
                </button>
              )}
              {sel.leave && (
                <button
                  type="button"
                  className="small"
                  data-remove-from-booth
                  onClick={() => void leaveBooth(selectedPres)}
                >
                  Remove from Booth
                </button>
              )}
              <span className="spacer" />
              {sel.del && (
                <button
                  type="button"
                  className="danger small"
                  disabled={locked.has(selectedPres.id)}
                  onClick={() => void del(selectedPres)}
                >
                  <Icon name="trash" size={12} />
                  Delete
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    ) : (
      <div className="pl-pane pl-pane-alt center muted small">Select a presentation to preview.</div>
    );

  return (
    <>
      <SplitPane
        storageKey="library-presentations"
        panels={[
          {
            id: 'folders',
            size: 192,
            min: 150,
            max: 300,
            content: <FolderSide folders={folders} tags={tags} tag={tag} setTag={setTag} />,
          },
          { id: 'pres-list', content: listPane },
          { id: 'pres-inspector', size: 296, min: 230, max: 440, content: inspectorPane },
        ]}
      />
      {newSong && <NewSongHost onClose={() => setNewSong(false)} folderId={folderId ?? undefined} />}
    </>
  );
}
