import { ApiFailure, api, DEMO, fileUrl } from '@ordo/client';
import { formatDuration, type Media } from '@ordo/domain';
import { useEffect, useMemo, useRef, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Check, NumberField, PropertyRow, SegmentedControl, Select } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { DELETED_PRESET, shouldShowMidiUi } from '../../components/MidiTriggerPicker.tsx';
import { useCoarsePointer } from '../../components/pointer.ts';
import { SplitPane } from '../../components/SplitPane.tsx';
import { VirtualList } from '../../components/VirtualList.tsx';
import { useLiveMediaIds } from '../../hooks.ts';
import { accessTo, isShared, mayEdit, mayManage } from '../../lib/access.ts';
import { movesNote } from '../../lib/generated.ts';
import {
  isPresentationPicture,
  mediaInUseText,
  playlistsUsing,
  presentationsUsing,
} from '../../lib/mediaUse.ts';
import { patchMedia } from '../../services/mediaPatch.ts';
import { canPlayPreview, previewPlayer } from '../../services/previewPlayer.ts';
import { useSearch } from '../../services/search.ts';
import { addToSharedMedia } from '../../services/sharedMedia.ts';
import { svgNote, tileHash } from '../../services/thumbs.ts';
import { canTrimMedia, formatTrimMs } from '../../lib/mediaTrim.ts';
import { removeLocal, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import {
  MEDIA_ACCEPT,
  MediaPreview,
  mediaFacts,
  stateTag,
  UploadProgress,
  uploadFiles,
} from './mediaShared.tsx';
import type { MediaTrimDialog as MediaTrimDialogType } from './MediaTrimDialog.tsx';

const LIVE = 'A service is running with it. It can be changed after the service.';
const LIGHTING_HINT = 'Fires when this is the background of a slide.';

export function MediaTab() {
  const lib = useLibrary((s) => s.data);
  const coarse = useCoarsePointer();
  const { audio } = lib.settings;
  const locked = useLiveMediaIds();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'' | Media['kind']>('');
  const [bgOnly, setBgOnly] = useState(false);
  const [showPictures, setShowPictures] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [tileSize, setTileSize] = useState(168);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [dragOver, setDragOver] = useState(false);
  const [previewing, setPreviewing] = useState<Media>();
  const [trimming, setTrimming] = useState<Media>();
  const [TrimDialogComp, setTrimDialogComp] = useState<typeof MediaTrimDialogType>();
  const [playing, setPlaying] = useState<string>();

  const byId = useMemo(() => new Map(lib.media.map((m) => [m.id, m])), [lib.media]);
  const docs = useSearch(q, { kind: 'media' });
  // What is kept with someone's deck is here only to draw that deck. One's own shows, to add it to the shared media.
  const may = (m: Media) => {
    const a = accessTo(lib, 'media', m.id);
    return { edit: mayEdit(a), del: mayManage(a), add: !!a.held && !!a.mine };
  };
  const list = useMemo(
    () =>
      docs
        .map((d) => byId.get(d.id)!)
        .filter(
          (m) =>
            m &&
            (isShared(lib, m.id) || lib.access?.media[m.id]?.mine) &&
            (!kind || m.kind === kind) &&
            (!bgOnly || m.isBackground) &&
            (showPictures || !isPresentationPicture(m)),
        ),
    [docs, kind, bgOnly, showPictures, byId, lib],
  );

  const selected = list.find((m) => m.id === selectedId) ?? list[0];

  const handleUpload = async (files: File[]) => {
    // Files added while only backgrounds show are backgrounds (they would not show in the list otherwise).
    const added = await uploadFiles(files, { isBackground: bgOnly });
    if (added[0]) setSelectedId(added[0].id);
  };

  const del = async (m: Media) => {
    const users = presentationsUsing(m.id, lib.presentations);
    const lists = playlistsUsing(m.id, lib.playlists);
    const used = users.length + lists.length > 0;
    const ask = used ? mediaInUseText(m.name, users, lists) : `Delete “${m.name}”?`;
    if (!(await confirmDialog('Delete media', ask, 'Delete', true))) return;
    const remove = (force: boolean) => api(`/media/${m.id}${force ? '?force=1' : ''}`, { method: 'DELETE' });
    try {
      try {
        await remove(used);
      } catch (e) {
        // `more`: a deck that is not shown to this person needs it, and then the hub refuses however often it is confirmed.
        if (!(e instanceof ApiFailure && e.code === 'media_in_use') || e.details?.more) throw e;
        if (!(await confirmDialog('Delete media', `${e.message} Delete it anyway?`, 'Delete', true))) return;
        await remove(true);
      }
      removeLocal('media', m.id);
    } catch (e) {
      toast(`Could not delete: ${errorText(e)}`, 'error');
    }
  };

  // The sound being listened to ends by itself, with the Stop buttons, or when the tab is left.
  const stopListening = useRef<() => void>(undefined);
  useEffect(() => () => stopListening.current?.(), []);
  const listen = async (m: Media) => {
    const again = playing === m.id;
    stopListening.current?.();
    if (again) return;
    try {
      const p = await previewPlayer(audio);
      const stop = () => {
        if (stopListening.current !== stop) return;
        stopListening.current = undefined;
        p.onChange = undefined;
        p.stop();
        setPlaying(undefined);
      };
      stopListening.current = stop;
      await p.play(fileUrl((m.delivery ?? m.original).hash), m.audio?.gainDb ?? 0);
      if (stopListening.current !== stop) return;
      setPlaying(m.id);
      p.onChange = (on) => !on && stop();
    } catch (e) {
      stopListening.current?.();
      toast(`Could not play ${m.name}: ${errorText(e)}`, 'error');
    }
  };
  const canListen = canPlayPreview(audio);
  const closePreview = () => {
    if (previewing?.kind === 'audio') stopListening.current?.();
    setPreviewing(undefined);
  };
  const tryAgain = (m: Media) =>
    void api(`/media/${m.id}/retry`, { method: 'POST' }).catch((e) => toast(errorText(e), 'error'));

  const openMediaMenu = (e: React.MouseEvent, m: Media) => {
    setSelectedId(m.id);
    const { edit, del: mayDel, add } = may(m);
    openContextMenu(
      e,
      [
        { label: 'Preview', onSelect: () => setPreviewing(m) },
        ...(m.kind !== 'image'
          ? [
              {
                label: playing === m.id ? 'Stop' : 'Listen',
                disabled: !canListen,
                onSelect: () => void listen(m),
              },
            ]
          : []),
        ...(add ? [{ label: 'Add to shared media…', onSelect: () => void addToSharedMedia(m) }] : []),
        ...(edit ? [{ kind: 'separator' as const }] : []),
        ...(edit && m.kind !== 'audio'
          ? [
              {
                label: 'Show in the background picker',
                checked: m.isBackground,
                onSelect: () => void patchMedia(m, { isBackground: !m.isBackground }),
              },
            ]
          : []),
        ...(edit && m.kind !== 'image'
          ? [
              {
                label: 'Loop',
                checked: m.loop,
                onSelect: () => void patchMedia(m, { loop: !m.loop }),
              },
            ]
          : []),
        ...(edit && m.state === 'failed'
          ? [{ kind: 'separator' as const }, { label: 'Try again', onSelect: () => tryAgain(m) }]
          : []),
        ...(mayDel
          ? [
              { kind: 'separator' as const },
              { label: 'Delete…', danger: true, disabled: locked.has(m.id), onSelect: () => void del(m) },
            ]
          : []),
      ],
      { ariaLabel: `${m.name} media actions` },
    );
  };

  const emptyText = q.trim()
    ? `No media match “${q.trim()}”.`
    : kind || bgOnly
      ? 'No media of this kind.'
      : coarse
        ? 'No media yet. Press Upload media to add video, images, or audio.'
        : 'No media yet. Drop video, images, or audio here, or press Upload media.';

  const browserPane = (
    <div
      className="pl-pane"
      style={{ position: 'relative' }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length) void handleUpload(files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={MEDIA_ACCEPT}
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) void handleUpload(files);
        }}
      />
      <div className="pl-pane-head wrap" style={{ gap: 6 }}>
        <input
          className="grow"
          style={{ minWidth: 150, maxWidth: 260 }}
          placeholder="Search media…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <SegmentedControl<'' | Media['kind']>
          size="xs"
          ariaLabel="Filter media kind"
          value={kind}
          onChange={setKind}
          options={[
            { value: '', label: 'All' },
            { value: 'video', label: 'Video' },
            { value: 'image', label: 'Images' },
            { value: 'audio', label: 'Audio' },
          ]}
        />
        <label
          className="check small"
          style={{ gap: 5 }}
          title="Show backgrounds only. Files you upload while this is on become backgrounds."
        >
          <input type="checkbox" checked={bgOnly} onChange={(e) => setBgOnly(e.target.checked)} />
          Backgrounds
        </label>
        <label
          className="check small"
          style={{ gap: 5 }}
          title="Pages and images created by imports for presentations"
        >
          <input type="checkbox" checked={showPictures} onChange={(e) => setShowPictures(e.target.checked)} />
          Slide images
        </label>
        <span className="spacer" />
        <input
          type="range"
          min={120}
          max={260}
          step={16}
          value={tileSize}
          disabled={viewMode === 'list'}
          onChange={(e) => setTileSize(Number(e.target.value))}
          title={viewMode === 'list' ? 'Thumbnail size, in the grid view' : 'Thumbnail size'}
          aria-label="Media thumbnail size"
          style={{ width: 72 }}
        />
        <SegmentedControl<'grid' | 'list'>
          size="xs"
          ariaLabel="Media view mode"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'grid', label: <Icon name="grid" size={12} />, title: 'Grid view' },
            { value: 'list', label: <Icon name="list" size={12} />, title: 'List view' },
          ]}
        />
        <button type="button" className="primary small" onClick={() => fileInputRef.current?.click()}>
          <Icon name="upload" size={12} />
          Upload media
        </button>
      </div>

      <UploadProgress floating />

      {list.length === 0 ? (
        <div className="center muted small" style={{ flex: 1, padding: 32, textAlign: 'center' }}>
          {emptyText}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="pl-pane-scroll">
          <div
            className="media-grid"
            style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${tileSize}px, 1fr))` }}
          >
            {list.map((m) => {
              const still = tileHash(m);
              const note = svgNote(m);
              const isSel = selected?.id === m.id;
              return (
                <div
                  key={m.id}
                  className={`media-tile${isSel ? ' sel' : ''}`}
                  onClick={() => setSelectedId(m.id)}
                  onDoubleClick={() => setPreviewing(m)}
                  onContextMenu={(e) => openMediaMenu(e, m)}
                >
                  <div
                    className="media-tile-thumb"
                    style={
                      still
                        ? { background: `#07080a center/cover no-repeat url(${fileUrl(still)})` }
                        : undefined
                    }
                  >
                    {!still && <Icon name={m.kind === 'audio' ? 'audio' : 'video'} size={22} />}
                    <div className="media-tile-badges">
                      {may(m).add && <span className="tag">yours</span>}
                      {m.state !== 'ready' && stateTag(m)}
                      {m.isBackground && (
                        <span className="tag" style={{ background: 'rgba(0,0,0,0.65)', color: '#fff' }}>
                          Background
                        </span>
                      )}
                      {m.durationMs && (
                        <span
                          className="tag mono"
                          style={{ background: 'rgba(0,0,0,0.65)', color: '#e7eaee' }}
                        >
                          {formatDuration(m.durationMs)}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="col media-tile-cap">
                    <b className="ellipsis">{m.name}</b>
                    <span className="muted ellipsis" style={{ fontSize: 10 }}>
                      {mediaFacts({ ...m, durationMs: undefined })}
                      {note && (
                        <span title={note} data-svg-note>
                          {' '}
                          · SVG: a still on screens, moves in previews only
                        </span>
                      )}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <VirtualList
          items={list}
          rowHeight={coarse ? 64 : 44}
          style={{ flex: 1 }}
          keyOf={(m) => m.id}
          rowClass={(m) => (selected?.id === m.id ? 'sel' : '')}
          onRowClick={(m) => setSelectedId(m.id)}
          onRowDoubleClick={(m) => setPreviewing(m)}
          onRowContextMenu={openMediaMenu}
          render={(m) => {
            const still = tileHash(m);
            const note = svgNote(m);
            return (
              <>
                <div
                  style={{
                    width: 56,
                    height: 32,
                    borderRadius: 3,
                    background: still ? `#000 center/cover url(${fileUrl(still)})` : '#07080a',
                    flex: 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '1px solid var(--line)',
                  }}
                >
                  {!still && (
                    <Icon name={m.kind === 'audio' ? 'audio' : 'video'} size={14} className="muted" />
                  )}
                </div>
                <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
                  <span className="row" style={{ gap: 6, alignItems: 'center' }}>
                    <b className="ellipsis">{m.name}</b>
                    {may(m).add && <span className="tag">yours</span>}
                    {m.state !== 'ready' && stateTag(m)}
                    {m.isBackground && <span className="tag">Background</span>}
                    {m.generated && <span className="tag">Generated</span>}
                    {m.countdown && <span className="tag">Countdown</span>}
                  </span>
                  <span className="muted" style={{ fontSize: 10.5 }}>
                    {mediaFacts(m)}
                    {note && (
                      <span title={note} data-svg-note>
                        {' '}
                        · SVG: a still on screens, moves in previews only
                      </span>
                    )}
                  </span>
                </span>
              </>
            );
          }}
        />
      )}

      {dragOver && (
        <div className="drop-overlay">
          <Icon name="upload" size={28} />
          <b>Drop video, images, or audio to upload</b>
        </div>
      )}
    </div>
  );

  const selMay = selected && may(selected);
  const inspectorPane =
    selected && selMay ? (
      <div className="pl-pane pl-pane-alt">
        <div className="pl-pane-head">
          <span className="prop-section-title ellipsis grow" style={{ margin: 0 }}>
            {selected.name}
          </span>
          <button type="button" className="small" onClick={() => setPreviewing(selected)}>
            <Icon name="eye" size={12} />
            Preview
          </button>
        </div>
        <div className="pl-pane-scroll">
          <div style={{ padding: 8, borderBottom: '1px solid var(--line)', background: 'var(--bg)' }}>
            <div
              className="media-tile-thumb"
              style={{
                borderRadius: 3,
                border: '1px solid var(--line)',
                cursor: 'pointer',
                ...(tileHash(selected)
                  ? { backgroundImage: `url(${fileUrl(tileHash(selected)!)})` }
                  : undefined),
              }}
              onClick={() => setPreviewing(selected)}
            >
              {!tileHash(selected) && <Icon name={selected.kind === 'audio' ? 'audio' : 'video'} size={24} />}
            </div>
            <div className="col" style={{ gap: 2, marginTop: 6 }}>
              <span className="muted" style={{ fontSize: 11 }}>
                {mediaFacts(selected)}
              </span>
              {selected.state === 'failed' && (
                <span style={{ fontSize: 11, color: 'var(--red)' }}>
                  Failed{selected.error ? `: ${selected.error}` : '.'}
                </span>
              )}
              {svgNote(selected) && (
                <span className="muted" style={{ fontSize: 10.5 }} data-svg-note>
                  {svgNote(selected)}
                </span>
              )}
              {selected.generated && (
                <span className="muted" style={{ fontSize: 10.5 }} data-generated-note>
                  {movesNote(selected, lib.settings.motion)}
                </span>
              )}
            </div>
          </div>

          {selMay.add && (
            <div className="prop-section" data-add-to-shared>
              <span className="muted small">
                This is yours: it is kept with your decks, and only you see it in this list.
              </span>
              <div>
                <button type="button" className="small" onClick={() => void addToSharedMedia(selected)}>
                  Add to shared media
                </button>
              </div>
            </div>
          )}
          {selMay.edit && (
            <div className="prop-section">
              <div className="prop-section-title">Properties</div>
              {selected.kind !== 'audio' && (
                <Check
                  label="Show in the background picker"
                  value={selected.isBackground}
                  onChange={(isBackground) => void patchMedia(selected, { isBackground })}
                />
              )}
              {selected.kind !== 'image' && (
                <Check
                  label="Loop"
                  value={selected.loop}
                  onChange={(loop) => void patchMedia(selected, { loop })}
                />
              )}
              {!DEMO && canTrimMedia(selected) && (
                <PropertyRow label="Trim">
                  <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                    <span className="muted small grow ellipsis">
                      {selected.trim
                        ? `${formatTrimMs(selected.trim.startMs)} – ${formatTrimMs(selected.trim.endMs)}`
                        : 'Full length'}
                    </span>
                    <button
                      type="button"
                      className="small"
                      disabled={locked.has(selected.id) || selected.state === 'processing'}
                      title={locked.has(selected.id) ? LIVE : undefined}
                      onClick={() => {
                        setTrimming(selected);
                        if (!TrimDialogComp) {
                          void import('./MediaTrimDialog.tsx').then((mod) =>
                            setTrimDialogComp(() => mod.MediaTrimDialog),
                          );
                        }
                      }}
                    >
                      Trim…
                    </button>
                  </div>
                </PropertyRow>
              )}
              {selected.kind !== 'audio' &&
                shouldShowMidiUi(lib.settings.surfaces, Boolean(selected.midi)) && (
                  <PropertyRow label="Lighting" hint={LIGHTING_HINT}>
                    {(() => {
                      const midiPresets = lib.settings.surfaces.midiPresets ?? [];
                      const selectedMidiId = selected.midi?.kind === 'preset' ? selected.midi.presetId : '';
                      const isCustom = selected.midi?.kind === 'cues';
                      const missing = Boolean(
                        selectedMidiId && !midiPresets.some((p) => p.id === selectedMidiId),
                      );
                      return (
                        <Select
                          ariaLabel="Lighting"
                          value={isCustom ? '__custom' : selectedMidiId}
                          options={[
                            { value: '', label: 'None' },
                            ...midiPresets.map((p) => ({ value: p.id, label: p.name })),
                            ...(missing ? [{ value: selectedMidiId, label: DELETED_PRESET }] : []),
                            ...(isCustom ? [{ value: '__custom', label: 'Custom MIDI' }] : []),
                          ]}
                          onChange={(v) => {
                            if (v === '__custom') return;
                            void patchMedia(selected, { midi: v ? { kind: 'preset', presetId: v } : null });
                          }}
                        />
                      );
                    })()}
                  </PropertyRow>
                )}
              {selected.kind !== 'image' && (
                <>
                  <PropertyRow label="Sound output">
                    <Select
                      ariaLabel="Sound output"
                      value={selected.audio?.pairId ?? ''}
                      options={[
                        { value: '', label: 'Default pair' },
                        ...audio.pairs.map((p) => ({ value: p.id, label: p.name })),
                      ]}
                      onChange={(pairId) =>
                        void patchMedia(selected, {
                          audio: { pairId: pairId || undefined, gainDb: selected.audio?.gainDb ?? 0 },
                        })
                      }
                    />
                  </PropertyRow>
                  <PropertyRow label="Volume">
                    <NumberField
                      value={selected.audio?.gainDb ?? 0}
                      min={-40}
                      max={20}
                      step={1}
                      suffix="dB"
                      stepper
                      width={58}
                      onChange={(gainDb) =>
                        void patchMedia(selected, { audio: { pairId: selected.audio?.pairId, gainDb } })
                      }
                    />
                  </PropertyRow>
                </>
              )}
            </div>
          )}

          <div className="prop-section">
            <div className="row wrap" style={{ gap: 6 }}>
              {selected.kind !== 'image' && (
                <button
                  type="button"
                  className="small"
                  style={{ minWidth: 78 }}
                  disabled={!canListen}
                  title={canListen ? undefined : 'Audio can be played on the booth computer.'}
                  onClick={() => void listen(selected)}
                >
                  <Icon name={playing === selected.id ? 'stop' : 'play'} size={12} />
                  {playing === selected.id ? 'Stop' : 'Listen'}
                </button>
              )}
              {selMay.edit && selected.state === 'failed' && (
                <button type="button" className="small" onClick={() => tryAgain(selected)}>
                  Try again
                </button>
              )}
              <span className="spacer" />
              {selMay.del && (
                <button
                  type="button"
                  className="danger small"
                  disabled={locked.has(selected.id)}
                  title={locked.has(selected.id) ? LIVE : undefined}
                  onClick={() => void del(selected)}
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
        {list.length ? 'Select a media item to see its details.' : ''}
      </div>
    );

  return (
    <>
      <SplitPane
        storageKey="library-media"
        panels={[
          { id: 'media-bin', content: browserPane },
          { id: 'media-inspector', size: 286, min: 230, max: 420, content: inspectorPane },
        ]}
      />
      {previewing && (
        <MediaPreview
          m={previewing}
          onClose={closePreview}
          listen={
            canListen
              ? { playing: playing === previewing.id, toggle: () => void listen(previewing) }
              : undefined
          }
        />
      )}
      {trimming && TrimDialogComp && <TrimDialogComp m={trimming} onClose={() => setTrimming(undefined)} />}
    </>
  );
}
