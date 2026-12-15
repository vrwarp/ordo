/**
 * What the Media tab shares with other views (design/28 §3.1 "Code split"; B2 Q99.a): uploads with their
 * progress, the drop zone, the media accept list, the state tag and the preview dialog. Its own module so the
 * Media tab can be a page of the registry (pages.ts media) while the editor, the Import tab, the playlist
 * editor and the phone's Media view keep these without loading the tab: a phone gets the preview dialog only.
 */
import { fileUrl } from '@ordo/client';
import { formatDuration, type Media } from '@ordo/domain';
import { useRef, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from '../../components/Dialog.tsx';
import { useCoarsePointer } from '../../components/pointer.ts';
import { mediaAccept } from '../../lib/mediaKinds.ts';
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

/** Upload files one after another with per-file progress; returns the created media. */
export async function uploadFiles(files: File[], opts: { isBackground?: boolean } = {}): Promise<Media[]> {
  const out: Media[] = [];
  for (const f of files) {
    const id = ++uploadSeq;
    const set = (patch: Partial<UploadRow>) =>
      useUploads.setState((s) => ({ list: s.list.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
    useUploads.setState((s) => ({
      list: [...s.list.filter((r) => !r.done).slice(-20), { id, name: f.name, frac: 0, phase: 'uploading' }],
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
    } catch (e) {
      set({ error: errorText(e) });
      toast(`Upload of ${f.name} failed: ${errorText(e)}`, 'error', 10000);
    }
  }
  return out;
}

export function UploadProgress() {
  const list = useUploads((s) => s.list);
  if (!list.length) return null;
  return (
    <div className="col" style={{ gap: 4 }}>
      {list.map((r) => (
        <div key={r.id} className="row small">
          <span className="ellipsis" style={{ width: 220 }}>
            {r.name}
          </span>
          <div className="progress grow">
            <i
              style={{
                width: `${Math.round(r.frac * 100)}%`,
                background: r.error ? 'var(--red)' : undefined,
              }}
            />
          </div>
          <span className="muted" style={{ width: 132 }}>
            {r.error
              ? 'failed'
              : r.done
                ? 'uploaded'
                : r.phase === 'transcoding'
                  ? `preparing ${Math.round(r.frac * 100)}%`
                  : `${Math.round(r.frac * 100)}%`}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * Drop files or click to choose. Kept exported for ImportTab / FontsTab / compact reuse.
 */
export function DropZone(props: {
  onFiles: (f: File[]) => void;
  accept?: string;
  label?: string;
  touchLabel?: string;
  touchAccept?: string;
}) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const coarse = useCoarsePointer();
  if (coarse)
    return (
      <div className="drop touch">
        <button type="button" className="primary" onClick={() => input.current?.click()}>
          {props.touchLabel ?? 'Choose files'}
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept={props.touchAccept ?? props.accept}
          style={{ display: 'none' }}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) props.onFiles(files);
          }}
        />
      </div>
    );
  return (
    <div
      className={`drop ${over ? 'over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length) props.onFiles(files);
      }}
      onClick={() => input.current?.click()}
      style={{ cursor: 'pointer' }}
    >
      {props.label ?? 'Drop files here or click to choose'}
      <input
        ref={input}
        type="file"
        multiple
        accept={props.accept}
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
  const label = m.state === 'uploaded' ? 'queued' : m.state;
  return (
    <span className={`tag ${cls}`} title={m.error}>
      {label}
    </span>
  );
}

/** A media item's preview dialog (a sheet on the compact layout, where the phone's Media tab opens it). */
export function MediaPreview({ m, onClose }: { m: Media; onClose: () => void }) {
  const f = svgNote(m) ? m.original : (m.delivery ?? m.original);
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
      {m.kind === 'audio' && <span className="muted">Audio plays on the preview device.</span>}
      <div className="muted small" style={{ marginTop: 8 }}>
        {m.width && m.height ? `${m.width}×${m.height} · ` : ''}
        {m.durationMs ? formatDuration(m.durationMs) : ''} {m.hasAlpha ? '· alpha' : ''}{' '}
        {m.audio?.loudnessLufs !== undefined ? `· ${m.audio.loudnessLufs.toFixed(1)} LUFS` : ''}
      </div>
      {svgNote(m) && <div className="muted small">{svgNote(m)}</div>}
    </Dialog>
  );
}
