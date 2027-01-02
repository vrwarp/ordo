/**
 * What the Media tab shares with other views (design/28 §3.1 "Code split"; B2 Q99.a): uploads with their
 * progress, the drop zone, the media accept list, the state tag and the preview dialog. Its own module so the
 * Media tab can be a page of the registry (pages.ts media) while the editor, the Import tab, the playlist
 * editor and the phone's Media view keep these without loading the tab: a phone gets the preview dialog only.
 */
import { fileUrl } from '@ordo/client';
import { formatDuration, type Media } from '@ordo/domain';
import { type ReactNode, useRef, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useCoarsePointer } from '../../components/pointer.ts';
import { useCurrentLayout } from '../../lib/layout.ts';
import { MEDIA_KIND_LABEL, MEDIA_STATE_LABEL, mediaAccept } from '../../lib/mediaKinds.ts';
import { svgNote } from '../../services/thumbs.ts';
import { type UploadPhase, uploadMedia } from '../../services/upload.ts';
import { upsertLocal } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';

type UploadRow = {
  id: number;
  name: string;
  frac: number;
  phase?: UploadPhase;
  error?: string;
  done?: boolean;
};
export const useUploads = create<{ list: UploadRow[] }>(() => ({ list: [] }));
let uploadSeq = 0;
/** How long a finished upload stays in the list. */
const DONE_MS = 4000;
const dropUpload = (id: number) => useUploads.setState((s) => ({ list: s.list.filter((r) => r.id !== id) }));

/** Upload files one after another with per-file progress; returns the created media. */
export async function uploadFiles(files: File[], opts: { isBackground?: boolean } = {}): Promise<Media[]> {
  const out: Media[] = [];
  for (const f of files) {
    const id = ++uploadSeq;
    const set = (patch: Partial<UploadRow>) =>
      useUploads.setState((s) => ({ list: s.list.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
    useUploads.setState((s) => ({
      list: [...s.list.slice(-20), { id, name: f.name, frac: 0, phase: 'uploading' }],
    }));
    try {
      const m = await uploadMedia(
        f,
        {
          ...opts,
          onPhase: (phase, frac) => set({ phase, frac }),
        },
        (frac) => set({ frac }),
      );
      upsertLocal('media', m);
      out.push(m);
      set({ frac: 1, done: true });
      setTimeout(() => dropUpload(id), DONE_MS);
    } catch (e) {
      set({ error: errorText(e) });
      toast(`Upload of ${f.name} failed: ${errorText(e)}`, 'error', 10000);
    }
  }
  return out;
}

/**
 * The uploads under way: finished ones leave by themselves, failed ones stay with their reason until they are
 * closed. `floating` lays them over the bottom of a positioned pane, so nothing in it moves.
 */
export function UploadProgress({ floating }: { floating?: boolean } = {}) {
  const list = useUploads((s) => s.list);
  if (!list.length) return null;
  return (
    <div className={`col${floating ? ' upload-float' : ''}`} style={{ gap: 4 }}>
      {list.map((r) => (
        <div key={r.id} className="row small">
          <span className="ellipsis" style={{ width: 220 }}>
            {r.name}
          </span>
          {r.error ? (
            <>
              <span className="grow ellipsis" title={r.error} style={{ color: 'var(--red)' }}>
                Failed: {r.error}
              </span>
              <button
                type="button"
                className="ghost small icon-btn"
                aria-label={`Close the message about ${r.name}`}
                title="Close"
                onClick={() => dropUpload(r.id)}
              >
                <Icon name="close" size={12} />
              </button>
            </>
          ) : (
            <>
              <div className="progress grow">
                <i style={{ width: `${Math.round(r.frac * 100)}%` }} />
              </div>
              <span className="muted" style={{ width: 132 }}>
                {r.done
                  ? 'Uploaded'
                  : r.phase === 'transcoding'
                    ? `Preparing ${Math.round(r.frac * 100)}%`
                    : `${Math.round(r.frac * 100)}%`}
              </span>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

/** Drop files or press to choose: on touch, where nothing can be dropped, a plain button. */
export function DropZone(props: {
  onFiles: (f: File[]) => void;
  accept?: string;
  label?: ReactNode;
  touchLabel?: string;
  touchAccept?: string;
  /**
   * Nothing can be added now (the page says why). The zone still takes a dropped file, and does nothing with it:
   * the browser would open the file in place of the app.
   */
  off?: boolean;
}) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const coarse = useCoarsePointer();
  return (
    <div className={coarse ? 'drop touch' : undefined}>
      <button
        type="button"
        className={coarse ? 'primary' : `drop${over ? ' over' : ''}`}
        aria-disabled={props.off || undefined}
        style={props.off ? { opacity: 0.45, cursor: 'default' } : undefined}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          if (props.off) e.dataTransfer.dropEffect = 'none';
          else setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const files = [...e.dataTransfer.files];
          if (files.length && !props.off) props.onFiles(files);
        }}
        onClick={() => {
          if (!props.off) input.current?.click();
        }}
      >
        {coarse
          ? (props.touchLabel ?? 'Choose files')
          : (props.label ?? 'Drop files here or click to choose')}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept={(coarse && props.touchAccept) || props.accept}
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) props.onFiles(files);
        }}
      />
    </div>
  );
}

export const MEDIA_ACCEPT = mediaAccept(['video', 'image', 'audio']);

export function stateTag(m: Media) {
  const cls = m.state === 'ready' ? 'green' : m.state === 'failed' ? 'red' : 'amber';
  return (
    <span className={`tag ${cls}`} title={m.error}>
      {MEDIA_STATE_LABEL[m.state]}
    </span>
  );
}

/** What a media item is, in one line: 'Video · 1920×1080 · 0:42'. */
export function mediaFacts(m: Media): string {
  return [
    MEDIA_KIND_LABEL[m.kind],
    m.width && m.height ? `${m.width}×${m.height}` : '',
    m.durationMs ? formatDuration(m.durationMs) : '',
    m.hasAlpha ? 'with transparency' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * A media item's preview dialog (a sheet on the compact layout, where the phone's Media tab opens it). A sound
 * plays on the preview speakers, which only the Media tab can reach: it passes `listen`.
 */
export function MediaPreview({
  m,
  onClose,
  listen,
}: {
  m: Media;
  onClose: () => void;
  listen?: { playing: boolean; toggle: () => void };
}) {
  const compact = useCurrentLayout() === 'compact';
  const f = svgNote(m) ? m.original : (m.delivery ?? m.original);
  const loudness = compact ? undefined : m.audio?.loudnessLufs;
  return (
    <Dialog title={m.name} onClose={onClose} width={760}>
      {m.kind === 'image' && <img src={fileUrl(f.hash)} alt={m.name} style={{ width: '100%' }} />}
      {m.kind === 'video' && (
        <video
          src={fileUrl(f.hash)}
          poster={m.poster ? fileUrl(m.poster.hash) : undefined}
          controls
          muted
          style={{ width: '100%' }}
        />
      )}
      {m.kind === 'audio' &&
        (listen ? (
          <button type="button" onClick={listen.toggle}>
            <Icon name={listen.playing ? 'stop' : 'play'} size={13} />
            {listen.playing ? 'Stop' : 'Listen'}
          </button>
        ) : (
          <span className="muted">Audio can be played on the booth computer.</span>
        ))}
      <div className="muted small" style={{ marginTop: 8 }}>
        {mediaFacts(m)}
        {loudness !== undefined && ` · loudness ${loudness.toFixed(0).replace('-', '−')} LUFS`}
      </div>
      {svgNote(m) && <div className="muted small">{svgNote(m)}</div>}
    </Dialog>
  );
}

/** The switch for the pictures imports made for presentations (`setAside`): off at first. */
export function SlideImages(props: { on: boolean; onChange: (on: boolean) => void; small?: boolean }) {
  return (
    <label
      className={`check${props.small ? ' small' : ''}`}
      style={props.small ? { gap: 5 } : undefined}
      title="Pages and images created by imports for presentations"
    >
      <input type="checkbox" checked={props.on} onChange={(e) => props.onChange(e.target.checked)} /> Slide
      images
    </label>
  );
}
