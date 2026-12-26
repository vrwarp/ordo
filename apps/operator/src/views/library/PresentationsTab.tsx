import { api, ApiFailure } from '@ordo/client';
import { DEFAULT_THEME, newId, type Playlist, type Presentation, type PresentationKind } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { useMemo, useState } from 'react';
import { choiceDialog, confirmDialog, promptDialog } from '../../components/Confirm.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { PropertyRow, Select } from '../../components/fields.tsx';
import { Icon, playlistItemIconName } from '../../components/Icons.tsx';
import { SlidePreviewRoll } from '../../components/SlidePreviewRoll.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { VirtualList } from '../../components/VirtualList.tsx';
import { useLivePlaylistId, useLockedIds } from '../../hooks.ts';
import { accessTo, hasOwners, mayEdit, mayLeaveBooth, mayManage, mayOwn } from '../../lib/access.ts';
import { playlistsWith, trashText } from '../../lib/boothDeck.ts';
import type { LibraryData } from '../../lib/libraryData.ts';
import { removeLocal, upsertLocal, useLibrary } from '../../state/library.ts';
import { useSearch } from '../../services/search.ts';
import { flushPlaylist, updatePlaylistDraft } from '../../state/playlistOutbox.ts';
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
    return 'Someone else changed it in the meantime. Reload and try again.';
  return errorText(e);
}

/**
 * What Duplicate makes. With accounts the folder of the deck may not be there for Booth, or take nothing new from it: the
 * copy then goes without one, as copies in Decks do.
 */
export async function duplicateOf(p: Presentation, lib: LibraryData): Promise<Presentation> {
  const title = `${p.title} copy`;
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

const LOCKED = 'A service is running with it. It can be changed after the service.';

const CLOSED_FOLDER = 'Booth can use the decks in this folder, but not add to it.';

const kindText = (p: Presentation) =>
  p.kind === 'song' ? 'Song' : p.kind === 'loop' ? 'Announcement loop' : 'Slides';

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
    const n = await promptDialog({ title: 'Rename folder', label: 'Name', initial: f.name, ok: 'Rename' });
    if (!n || n === f.name) return;
    try {
      upsertLocal(
        'folders',
        await api<Folder>(`/folders/${f.id}`, { method: 'PUT', json: { ...f, name: n } }),
      );
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const del = async (f: Folder) => {
    if (
      !(await confirmDialog(
        'Delete folder',
        owned
          ? `Delete “${f.name}”? It goes to the trash for 30 days with what is in it. Anyone in Booth can restore it.`
          : `Delete “${f.name}”? Presentations in it stay in the library.`,
        'Delete',
        true,
      ))
    )
      return;
    try {
      await api(`/folders/${f.id}`, { method: 'DELETE' });
      removeLocal('folders', f.id);
      if (owned) void asBooth((a) => a.saidTrashed(f.id, f.name).then(() => true));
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
      <div className={`link link-row ${folderId === undefined ? 'active' : ''}`}>
        <button type="button" className="link-name" onClick={() => setUi({ libraryFolderId: undefined })}>
          All presentations
        </button>
      </div>
      {props.folders.map((f) => {
        const access = accessTo(lib, 'folders', f.id);
        const may = {
          rename: mayEdit(access),
          del: mayManage(access),
          leave: mayLeaveBooth(access),
        };
        return (
          <div
            key={f.id}
            className={`link link-row ${folderId === f.id ? 'active' : ''}${owned}`}
            title={owned ? f.name : undefined}
            onContextMenu={(e) => {
              openContextMenu(
                e,
                [
                  { label: 'Open', onSelect: () => setUi({ libraryFolderId: f.id }) },
                  ...(may.rename ? [{ label: 'Rename…', onSelect: () => void rename(f) }] : []),
                  ...(may.leave ? [{ label: 'Remove from Booth…', onSelect: () => void leave(f) }] : []),
                  ...(may.del
                    ? [
                        { kind: 'separator' as const },
                        { label: 'Delete…', danger: true, onSelect: () => void del(f) },
                      ]
                    : []),
                ],
                { ariaLabel: `Folder ${f.name} actions` },
              );
            }}
          >
            <button type="button" className="link-name" onClick={() => setUi({ libraryFolderId: f.id })}>
              <Icon name="folder" size={13} />
              <span className="col" style={{ gap: 0, minWidth: 0 }}>
                <span className="ellipsis folder-name">{f.name}</span>
                <OwnerLine access={access} />
              </span>
            </button>
            <span className="folder-acts">
              {may.rename && (
                <button
                  type="button"
                  className="ghost small"
                  title="Rename"
                  aria-label={`Rename ${f.name}`}
                  onClick={() => void rename(f)}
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
                  onClick={() => void leave(f)}
                >
                  <Icon name="close" size={12} />
                  <span className="touch-label">Remove from Booth</span>
                </button>
              )}
              {may.del && (
                <button
                  type="button"
                  className="ghost small"
                  title="Delete"
                  aria-label={`Delete ${f.name}`}
                  onClick={() => void del(f)}
                >
                  <Icon name="trash" size={12} />
                  <span className="touch-label">Delete</span>
                </button>
              )}
            </span>
          </div>
        );
      })}
      <div className="row" style={{ marginTop: 6 }}>
        <input
          className="grow"
          aria-label="New folder"
          placeholder="New folder"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void addFolder()}
        />
      </div>
      <div
        className={`link link-row ${folderId === null ? 'active' : ''}`}
        style={{ marginTop: 6, borderTop: '1px solid var(--line)', borderRadius: 0 }}
      >
        <button type="button" className="link-name" onClick={() => setUi({ libraryFolderId: null })}>
          Archived
        </button>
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
      del: mayManage(a),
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
        accounts
          ? trashText(p, playlistsWith(lib.playlists, p.id), !!dirtyEntry)
          : `Delete “${p.title}” and its history?${dirtyEntry ? ' Its unsaved edits will also be discarded.' : ''} Archive keeps it instead.`,
        'Delete',
        true,
      ))
    )
      return;
    try {
      await api(`/presentations/${p.id}`, { method: 'DELETE' });
      await dirtyEntry?.discard();
      removeLocal('presentations', p.id);
      if (accounts) void asBooth((a) => a.saidTrashed(p.id, p.title).then(() => true));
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
    let arrangement = p.arrangements[0];
    if (p.arrangements.length > 1) {
      const id = await choiceDialog({
        title: `Add “${p.title}” to ${pl.name}`,
        text: 'Which arrangement?',
        cancelValue: '',
        choices: [
          { value: '', label: 'Cancel' },
          ...p.arrangements.map((a, i) => ({
            value: a.id,
            label: a.name,
            ...(i === 0 ? { tone: 'primary' as const, autoFocus: true } : {}),
          })),
        ],
      });
      arrangement = p.arrangements.find((a) => a.id === id);
      if (!arrangement) return;
    }
    updatePlaylistDraft(pl, (cur) => ({
      ...cur,
      items: [
        ...cur.items,
        { id: newId(), kind: 'presentation', presentationId: p.id, arrangementId: arrangement?.id },
      ],
    }));
    if (await flushPlaylist(pl.id)) toast(`Added “${p.title}” at the end of ${pl.name}.`, 'ok');
  };

  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const selectedPres = results.find((p) => p.id === selectedId) ?? results[0];

  const emptyText = q.trim()
    ? `No presentations match “${q.trim()}”.`
    : tag
      ? `No presentations here have the tag “${tag}”.`
      : folderId === null
        ? 'Nothing is archived.'
        : folderId
          ? 'This folder is empty.'
          : 'No presentations yet. Start with New song or New presentation, or bring some in under Import.';

  const listPane = (
    <div className="pl-pane">
      <div className="pl-pane-head wrap" style={{ gap: 6 }}>
        <input
          className="grow"
          style={{ minWidth: 180 }}
          autoFocus
          aria-label="Search presentations"
          placeholder="Search presentations: title, lyrics, CCLI, tag…"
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
          <Icon name="plus" size={12} />
          New presentation
        </button>
        <button
          type="button"
          className="small"
          disabled={closedFolder}
          title={closedFolder ? CLOSED_FOLDER : undefined}
          onClick={() => void createPresentation('loop', folderId ?? undefined)}
        >
          <Icon name="plus" size={12} />
          New announcement loop
        </button>
      </div>
      <VirtualList
        items={results}
        style={{ flex: results.length ? 1 : undefined }}
        rowHeight={48}
        rowClass={(p) => (selectedPres?.id === p.id ? 'sel' : '')}
        keyOf={(p) => p.id}
        onRowClick={(p) => setSelectedId(p.id)}
        onRowContextMenu={(e, p) => {
          setSelectedId(p.id);
          const isLocked = locked.has(p.id);
          const { edit, manage, del: mayDel, leave } = may(p);
          const editablePlaylists = lib.playlists.filter((pl) => pl.id !== livePlaylistId);
          openContextMenu(
            e,
            [
              { label: edit ? 'Edit' : 'View', onSelect: () => navigate({ name: 'edit', id: p.id }) },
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
          const { a, edit, manage, del: mayDel, leave } = may(p);
          const isLocked = locked.has(p.id);
          return (
            <div className="row" style={{ alignItems: 'center', gap: 7, width: '100%', minHeight: 34 }}>
              <Icon name={playlistItemIconName('presentation', p.kind)} size={13} className="muted" />
              <div
                className="col grow"
                style={{ gap: 0, minWidth: 0 }}
                title={edit ? 'Double-click to edit' : 'Double-click to view'}
              >
                <span className="ellipsis row" style={{ gap: 5, alignItems: 'center' }}>
                  <b className="ellipsis">{p.title}</b>
                  <OwnerTag access={a} />
                  {Boolean(unsavedItems[`pres:${p.id}`]) && <span className="tag amber">unsaved</span>}
                  {isLocked && <span className="tag red">live · locked</span>}
                  {p.archived && <span className="tag">archived</span>}
                </span>
                <span className="muted ellipsis" style={{ fontSize: 10.5 }}>
                  {[
                    kindText(p),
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
                    disabled={isLocked}
                    title={isLocked ? LOCKED : undefined}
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
                    disabled={isLocked}
                    onClick={(e) => {
                      e.stopPropagation();
                      void del(p);
                    }}
                    title={isLocked ? LOCKED : 'Delete'}
                    aria-label="Delete"
                  >
                    <Icon name="trash" size={12} />
                    <span className="touch-label">Delete</span>
                  </button>
                )}
              </span>
            </div>
          );
        }}
      />
      {results.length === 0 && (
        <div className="center muted small" style={{ flex: 1, padding: 20, textAlign: 'center' }}>
          {emptyText}
        </div>
      )}
    </div>
  );

  const sel = selectedPres && may(selectedPres);
  const inspectorPane =
    selectedPres && sel ? (
      <div className="pl-pane pl-pane-alt">
        <div className="pl-pane-head">
          <span className="prop-section-title ellipsis grow" style={{ margin: 0 }}>
            {selectedPres.title}
          </span>
          <a className="btn small primary" href={`#/edit/${selectedPres.id}`}>
            <Icon name={sel.edit ? 'edit' : 'eye'} size={11} />
            {sel.edit ? 'Edit' : 'View'}
          </a>
        </div>
        <div className="pl-pane-scroll">
          <div className="prop-section">
            <div className="prop-section-title">Slides</div>
            <SlidePreviewRoll p={selectedPres} compact />
          </div>
          <div className="prop-section">
            <div className="prop-section-title">Details</div>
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
            {sel.manage && (
              <PropertyRow label="Folder">
                <Select
                  ariaLabel="Folder"
                  value={selectedPres.folderId ?? ''}
                  disabled={locked.has(selectedPres.id) || folders.length === 0}
                  options={[
                    { value: '', label: 'No folder' },
                    ...foldersFor(selectedPres).map((f) => ({ value: f.id, label: f.name })),
                  ]}
                  onChange={(fid) => void move(selectedPres, fid)}
                />
              </PropertyRow>
            )}
            {selectedPres.meta.key && (
              <PropertyRow label="Key">
                <span className="small">{selectedPres.meta.key}</span>
              </PropertyRow>
            )}
            {!!selectedPres.meta.tempo && (
              <PropertyRow label="Tempo">
                <span className="small">{selectedPres.meta.tempo} BPM</span>
              </PropertyRow>
            )}
            {selectedPres.arrangements.length > 1 && (
              <PropertyRow label="Arrangements">
                <span className="small">{selectedPres.arrangements.map((a) => a.name).join(', ')}</span>
              </PropertyRow>
            )}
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
                  title={locked.has(selectedPres.id) ? LOCKED : undefined}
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
                  title={locked.has(selectedPres.id) ? LOCKED : undefined}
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
      <div className="pl-pane pl-pane-alt center muted small">
        {results.length ? 'Select a presentation to see its slides.' : ''}
      </div>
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
