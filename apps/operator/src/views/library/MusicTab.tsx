import {
  formatDuration,
  type Media,
  musicActs,
  MUSIC_PLAYLISTS_MAX,
  MUSIC_SONGS_MAX,
  newId,
} from '@ordo/domain';
import type { MusicPlaylist } from '@ordo/domain';
import { useMemo, useRef, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { type ContextMenuEntry, openContextMenu } from '../../components/ContextMenu.tsx';
import { Check, TextField } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { DragHandle, useSortable } from '../../components/Sortable.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { isShared } from '../../lib/access.ts';
import { mediaAccept } from '../../lib/mediaKinds.ts';
import { usersText } from '../../lib/mediaUse.ts';
import { canPlayPreview } from '../../services/previewPlayer.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import {
  changeMusic,
  changeMusicPlaylist,
  duplicateMusicPlaylist,
  fillSongs,
  newMusicPlaylist,
} from '../../state/music.ts';
import { toast } from '../../state/toasts.ts';
import { SettingsHistory } from '../settings/SettingsHistory.tsx';
import { DropZone, stateTag, UploadProgress, uploadFiles } from './mediaShared.tsx';
import { SongFiles } from './SongFiles.tsx';
import { useListen } from './useListen.ts';

const NONE: MusicPlaylist[] = [];
const songCount = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`;

/** The library's music playlists (design/41): what plays before and after the service, kept from week to week. */
export function MusicTab() {
  const lib = useLibrary((s) => s.data);
  const lists = lib.settings.music ?? NONE;
  const live = useLive((s) => s.state.mode === 'live');
  const media = useMemo(() => new Map(lib.media.map((m) => [m.id, m])), [lib.media]);
  const [selId, setSelId] = useState<string>();
  const sel = lists.find((l) => l.id === selId) ?? lists[0];
  const { playing, listen } = useListen();
  const may = canPlayPreview(lib.settings.audio);

  const facts = (l: MusicPlaylist) => {
    const ms = l.songs.reduce((t, s) => t + (media.get(s.mediaId)?.durationMs ?? 0), 0);
    return `${songCount(l.songs.length)}${ms ? ` · ${formatDuration(ms)}` : ''}${l.shuffle ? ' · shuffled' : ''}`;
  };
  const decks = useMemo(() => new Map(lib.presentations.map((p) => [p.id, p])), [lib.presentations]);
  /** The playlists with a loop, an item or a slide that plays it. */
  const usedBy = (l: MusicPlaylist) =>
    lib.playlists.filter(
      (p) =>
        p.items.some((it) => it.kind === 'loop' && it.musicId === l.id) ||
        musicActs(p, (id) => decks.get(id)).some(({ act }) => 'play' in act && act.play === l.id),
    );

  const remove = async (l: MusicPlaylist) => {
    const users = usedBy(l);
    const ask = users.length
      ? `“${l.name}” is used by ${usersText(
          'playlist',
          users.map((p) => p.name || 'Untitled'),
        )}. They will play without music. Delete it anyway?`
      : `Delete “${l.name}”? The songs stay in Media.`;
    if (!(await confirmDialog('Delete music playlist', ask, 'Delete', true))) return;
    await changeMusic((all) => all.filter((x) => x.id !== l.id));
  };
  const menuOf = (l: MusicPlaylist): ContextMenuEntry[] => [
    {
      label: 'Duplicate',
      disabled: lists.length >= MUSIC_PLAYLISTS_MAX,
      onSelect: () => setSelId(duplicateMusicPlaylist(l)),
    },
    { kind: 'separator' },
    { label: 'Delete…', danger: true, onSelect: () => void remove(l) },
  ];

  return (
    <SplitPane
      storageKey="library-music"
      panels={[
        {
          id: 'music-list',
          size: 248,
          min: 200,
          max: 360,
          content: (
            <div className="studio-sidebar">
              <div className="pl-pane-head" style={{ justifyContent: 'space-between' }}>
                <span className="prop-section-title" style={{ margin: 0 }}>
                  Playlists
                </span>
                <span className="row" style={{ gap: 4 }}>
                  <SettingsHistory of="music" />
                  <button
                    type="button"
                    className="primary small"
                    disabled={lists.length >= MUSIC_PLAYLISTS_MAX}
                    onClick={() => setSelId(newMusicPlaylist())}
                  >
                    <Icon name="plus" size={13} />
                    New
                  </button>
                </span>
              </div>
              <div className="pl-pane-scroll" data-music-lists>
                {lists.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    className={`studio-list-row${sel?.id === l.id ? ' sel' : ''}`}
                    onClick={() => setSelId(l.id)}
                    onContextMenu={(e) => openContextMenu(e, menuOf(l), { ariaLabel: `${l.name} actions` })}
                  >
                    <div className="col grow" style={{ minWidth: 0, gap: 3 }}>
                      <span className="ellipsis" style={{ fontWeight: 600, fontSize: 14 }}>
                        {l.name}
                      </span>
                      <span className="muted small ellipsis">{facts(l)}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ),
        },
        {
          id: 'music-songs',
          content: sel ? (
            <Songs
              key={sel.id}
              list={sel}
              facts={facts(sel)}
              used={usedBy(sel).map((p) => p.name || 'Untitled')}
              live={live}
              media={media}
              playing={playing}
              {...(may ? { listen: (m: Media) => void listen(m) } : {})}
              onDuplicate={() => setSelId(duplicateMusicPlaylist(sel))}
              onDelete={() => void remove(sel)}
            />
          ) : (
            <div className="pl-pane center">
              <div
                className="col"
                style={{ alignItems: 'center', gap: 10, maxWidth: 380, textAlign: 'center' }}
              >
                <span className="muted">
                  A music playlist is songs in an order. Loops play it before and after a service, and you use
                  the same one from week to week.
                </span>
                <button type="button" className="primary" onClick={() => setSelId(newMusicPlaylist())}>
                  <Icon name="plus" size={13} />
                  New music playlist
                </button>
              </div>
            </div>
          ),
        },
        ...(sel
          ? [
              {
                id: 'music-files',
                size: 320,
                min: 240,
                max: 460,
                content: (
                  <Files
                    full={sel.songs.length >= MUSIC_SONGS_MAX}
                    has={new Set(sel.songs.map((s) => s.mediaId))}
                    playing={playing}
                    {...(may ? { listen: (m: Media) => void listen(m) } : {})}
                    onUploaded={(added) => {
                      const was = new Set(sel.songs.map((s) => s.mediaId));
                      const [now] = fillSongs([sel], added);
                      const filled = new Set(now!.songs.map((s) => s.mediaId).filter((id) => !was.has(id)));
                      void changeMusic((all) => fillSongs(all, added));
                      return added.map((m) => m.id).filter((id) => !filled.has(id));
                    }}
                    onAdd={(ids) => {
                      const add = ids.slice(0, MUSIC_SONGS_MAX - sel.songs.length);
                      if (add.length < ids.length)
                        toast(`A music playlist holds ${MUSIC_SONGS_MAX} songs at most.`, 'warn');
                      void changeMusicPlaylist(sel.id, (l) => ({
                        ...l,
                        songs: [...l.songs, ...add.map((mediaId) => ({ id: newId(), mediaId }))],
                      }));
                    }}
                  />
                ),
              },
            ]
          : []),
      ]}
    />
  );
}

function ListenButton(props: { m: Media; playing: boolean; listen: (m: Media) => void }) {
  const what = props.playing ? 'Stop' : 'Listen';
  return (
    <button
      type="button"
      className="ghost icon-btn"
      title={what}
      aria-label={`${what}: ${props.m.name}`}
      onClick={() => props.listen(props.m)}
    >
      <Icon name={props.playing ? 'stop' : 'play'} size={12} />
    </button>
  );
}

function Songs(props: {
  list: MusicPlaylist;
  facts: string;
  used: string[];
  live: boolean;
  media: ReadonlyMap<string, Media>;
  playing: string | undefined;
  listen?: (m: Media) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const { list, media } = props;
  const change = (f: (l: MusicPlaylist) => MusicPlaylist) => void changeMusicPlaylist(list.id, f);
  const move = (from: number, to: number) =>
    change((l) => {
      const song = l.songs[from];
      if (!song || to < 0 || to >= l.songs.length || to === from) return l;
      return { ...l, songs: l.songs.toSpliced(from, 1).toSpliced(to, 0, song) };
    });
  const drop = (id: string) => change((l) => ({ ...l, songs: l.songs.filter((s) => s.id !== id) }));
  const sort = useSortable({ group: 'music', axis: 'y', onMove: move });
  return (
    <div className="pl-pane" data-music-songs>
      <div className="pl-pane-head" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <TextField
          value={list.name}
          ariaLabel="Music playlist name"
          maxLength={200}
          commitOnBlur
          onChange={(name) => name.trim() && change((l) => ({ ...l, name: name.trim() }))}
          style={{ fontSize: 14, fontWeight: 600, width: 240 }}
        />
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="small ghost" onClick={props.onDuplicate}>
            <Icon name="copy" size={12} />
            Duplicate
          </button>
          <button type="button" className="small ghost danger" onClick={props.onDelete}>
            <Icon name="trash" size={12} />
            Delete…
          </button>
        </div>
      </div>
      <div
        className="row wrap"
        style={{ gap: 12, padding: '8px 14px', borderBottom: '1px solid var(--line)', alignItems: 'center' }}
      >
        <Check
          label="Shuffle"
          title="A new order each time through. No song plays twice in a row."
          value={list.shuffle === true}
          onChange={(on) => change(({ shuffle: _s, ...l }) => (on ? { ...l, shuffle: true as const } : l))}
        />
        <span className="muted small">{props.facts}. After the last song it starts over.</span>
        <span className="spacer" />
        <span className="muted small ellipsis" data-music-used>
          {props.used.length
            ? `Used by ${props.used.slice(0, 3).join(', ')}${props.used.length > 3 ? ` and ${props.used.length - 3} more` : ''}`
            : 'Not used by a playlist yet'}
        </span>
      </div>
      {props.live && (
        <div className="banner" style={{ margin: 8 }}>
          A service is live and keeps the songs it began with. What you change here plays from the next Go
          live.
        </div>
      )}
      <div className="pl-pane-scroll">
        {list.songs.some((s) => s.file) && (
          <div style={{ padding: 8 }}>
            <SongFiles lists={[list]} />
          </div>
        )}
        <ol ref={sort.ref} aria-label="Songs" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {list.songs.map((s, i) => {
            const m = media.get(s.mediaId);
            const name = m?.name ?? s.file ?? 'Deleted song';
            return (
              <li
                key={s.id}
                {...sort.item(i)}
                {...sort.mouseArea(i)}
                className={`studio-list-row music-song ${sort.cls(i)}`}
                onContextMenu={(e) =>
                  openContextMenu(e, [
                    { label: 'Move up', disabled: i === 0, onSelect: () => move(i, i - 1) },
                    {
                      label: 'Move down',
                      disabled: i === list.songs.length - 1,
                      onSelect: () => move(i, i + 1),
                    },
                    { kind: 'separator' },
                    { label: 'Remove', danger: true, onSelect: () => drop(s.id) },
                  ])
                }
              >
                <DragHandle label="Drag to reorder" {...sort.handle(i)} />
                <span className="muted small mono" style={{ width: 22, textAlign: 'right' }}>
                  {i + 1}
                </span>
                <span className="grow ellipsis" style={{ minWidth: 0 }}>
                  {name}
                </span>
                {!m && s.file && (
                  <span className="tag amber" title="An import named it, and its file is not here yet.">
                    waits for its file
                  </span>
                )}
                {!m && !s.file && (
                  <span className="tag red" title="It is not in Media any more. The other songs play.">
                    missing
                  </span>
                )}
                {m && m.state !== 'ready' && stateTag(m)}
                <span className="muted small mono">{m?.durationMs ? formatDuration(m.durationMs) : ''}</span>
                {m && props.listen && (
                  <ListenButton m={m} playing={props.playing === m.id} listen={props.listen} />
                )}
                <button
                  type="button"
                  className="ghost icon-btn"
                  title="Take it out"
                  aria-label={`Take out ${name}`}
                  onClick={() => drop(s.id)}
                >
                  <Icon name="close" size={12} />
                </button>
              </li>
            );
          })}
        </ol>
        {!list.songs.length && (
          <div className="muted" style={{ padding: 24, textAlign: 'center' }}>
            No songs yet. Add them from the right, or drop sound files there.
          </div>
        )}
      </div>
    </div>
  );
}

/** The library's sound files, to add from; new ones are uploaded and added in one step. */
function Files(props: {
  full: boolean;
  has: ReadonlySet<string>;
  playing: string | undefined;
  listen?: (m: Media) => void;
  onAdd: (mediaIds: string[]) => void;
  /** Gives new files to the songs that wait for them. The rest is to be added. */
  onUploaded: (added: Media[]) => string[];
}) {
  const lib = useLibrary((s) => s.data);
  const [q, setQ] = useState('');
  // The playlist that is open when the upload ends is the one that was open when it began: this pane is its own.
  const add = useRef(props.onAdd);
  const uploaded = useRef(props.onUploaded);
  const files = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return lib.media
      .filter((m) => m.kind === 'audio' && isShared(lib, m.id))
      .filter((m) => words.every((w) => m.name.toLowerCase().includes(w)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [lib, q]);
  add.current = props.onAdd;
  uploaded.current = props.onUploaded;
  return (
    <div className="pl-pane pl-pane-alt" data-music-files>
      <div className="col" style={{ padding: 8, gap: 8, borderBottom: '1px solid var(--line)' }}>
        <div className="prop-section-title" style={{ margin: 0 }}>
          Add songs
        </div>
        <input
          type="text"
          placeholder="Search sound files…"
          aria-label="Search sound files"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <DropZone
          accept={mediaAccept(['audio'])}
          label="Drop sound files here, or click to choose"
          touchLabel="Choose sound files"
          off={props.full}
          onFiles={(picked) => {
            const to = add.current;
            const give = uploaded.current;
            void uploadFiles(picked).then((added) => {
              const sounds = added.filter((m) => m.kind === 'audio');
              if (sounds.length < added.length) toast('Only sound files can be songs.', 'warn');
              const songs = give(sounds);
              if (songs.length) to(songs);
            });
          }}
        />
        <UploadProgress />
      </div>
      <div className="pl-pane-scroll">
        {files.map((m) => (
          <div key={m.id} className="studio-list-row" style={{ cursor: 'default' }}>
            <span className="grow ellipsis" style={{ minWidth: 0 }} title={m.name}>
              {m.name}
            </span>
            {props.has.has(m.id) && <span className="tag">added</span>}
            {m.state !== 'ready' && stateTag(m)}
            <span className="muted small mono">{m.durationMs ? formatDuration(m.durationMs) : ''}</span>
            {props.listen && m.state === 'ready' && (
              <ListenButton m={m} playing={props.playing === m.id} listen={props.listen} />
            )}
            <button
              type="button"
              className="ghost icon-btn"
              title="Add"
              aria-label={`Add ${m.name}`}
              disabled={props.full || m.state === 'failed'}
              onClick={() => props.onAdd([m.id])}
            >
              <Icon name="plus" size={13} />
            </button>
          </div>
        ))}
        {!files.length && (
          <div className="muted small" style={{ padding: 16 }}>
            {q ? 'No sound file has that name.' : 'There are no sound files in Media yet.'}
          </div>
        )}
      </div>
    </div>
  );
}
