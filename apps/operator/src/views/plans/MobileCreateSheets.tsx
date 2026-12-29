import { api } from '@ordo/client';
import {
  DEFAULT_LYRIC_STYLE,
  type LoopItem,
  newId,
  type Playlist,
  type PlaylistOp,
  type Presentation,
  type Section,
  type Slide,
} from '@ordo/domain';
import { useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
import { venueToday } from '../../lib/planWords.ts';
import { uploadMedia } from '../../services/upload.ts';
import { useLibrary } from '../../state/library.ts';
import { toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';

/**
 * Create a new service plan directly from a phone (+ New in Plans tab).
 * Lives outside views/compact/ so compactImports.test.ts write-isolation stays clean.
 */
export function NewPlanSheet({ onClose }: { onClose: () => void }) {
  const folders = useLibrary((s) => s.data.playlistFolders);
  const zone = useLibrary((s) => s.data.settings.general.timeZone);
  const [name, setName] = useState('');
  const [serviceDate, setServiceDate] = useState(() => venueToday(zone));
  const [serviceTime, setServiceTime] = useState('10:00');
  const [folderId, setFolderId] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const created = await api<Playlist>('/playlists', {
        method: 'POST',
        json: {
          name: trimmed,
          serviceDate: serviceDate || undefined,
          serviceTime: serviceTime || undefined,
          folderId: folderId || undefined,
          items: [],
        },
      });
      toast(`Created “${created.name}”.`, 'ok');
      onClose();
      navigate({ name: 'playlists', id: created.id });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not create plan.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="New plan"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="primary compact-wide"
          disabled={!name.trim() || busy}
          onClick={() => void create()}
        >
          {busy ? 'Creating…' : 'Create plan'}
        </button>
      }
    >
      <div className="plan-sheet" data-new-plan-sheet>
        <label className="field">
          <span>Name</span>
          <input
            type="text"
            placeholder="Sunday Morning 10:00"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="plan-when">
          <label className="field">
            <span>Date</span>
            <input type="date" value={serviceDate} onChange={(e) => setServiceDate(e.target.value)} />
          </label>
          <label className="field">
            <span>Time</span>
            <input type="time" value={serviceTime} onChange={(e) => setServiceTime(e.target.value)} />
          </label>
        </div>
        {folders.length > 0 && (
          <label className="field">
            <span>Folder</span>
            <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              <option value="">None</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </Dialog>
  );
}

/** Parse pasted lyrics (title + optional author + labeled or blank-line stanzas) into 2-line livestream-safe slides. */
function parsePastedSong(raw: string): { title: string; author?: string; sections: Section[] } {
  const blocks = raw
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((b) =>
      b
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    )
    .filter((b) => b.length > 0);
  const first = blocks[0] ?? ['Untitled song'];
  const headerIsMeta =
    blocks.length > 1 &&
    first.length <= 2 &&
    !/^(verse|chorus|bridge|pre-?chorus|tag|outro|intro)\b/i.test(first[0]!);
  const title = headerIsMeta ? first[0]! : 'Untitled song';
  const author = headerIsMeta && first.length === 2 ? first[1] : undefined;
  const stanzaBlocks = headerIsMeta ? blocks.slice(1) : blocks;
  const sections: Section[] = stanzaBlocks.map((lines, idx) => {
    const firstLine = lines[0] ?? '';
    const isLabel = /^(verse|chorus|bridge|pre-?chorus|tag|outro|intro)\b/i.test(firstLine);
    const label = isLabel ? firstLine : `Verse ${idx + 1}`;
    const short = label.replace(
      /^([A-Za-z])[a-z]*\s*(\d*).*/,
      (_, c: string, n: string) => `${c.toUpperCase()}${n}`,
    );
    const body = isLabel ? lines.slice(1) : lines;
    const slides: Slide[] = [];
    for (let i = 0; i < Math.max(1, body.length); i += 2) {
      const text = body.slice(i, i + 2).join('\n');
      slides.push({
        id: newId(),
        notes: '',
        objects: [
          {
            id: newId(),
            type: 'text',
            box: { x: 0.08, y: 0.25, w: 0.84, h: 0.5, rotation: 0 },
            text,
            style: { ...DEFAULT_LYRIC_STYLE },
            opacity: 1,
          },
        ],
      });
    }
    return { id: newId(), label, short, slides };
  });
  return { title, author, sections };
}

/**
 * Create a new song from pasted lyrics (SongSelect, Notes, WhatsApp) directly from phone Library.
 * Auto-splits into 2-line livestream-safe slides via POST /presentations (cap: 'light'), then opens Words Editor.
 */
export function NewSongSheet({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const parsed = parsePastedSong(trimmed);
      const created = await api<Presentation>('/presentations', {
        method: 'POST',
        json: {
          title: parsed.title,
          kind: 'song',
          meta: parsed.author ? { author: parsed.author } : {},
          sections: parsed.sections,
        },
      });
      toast(`Created “${created.title}”.`, 'ok');
      onClose();
      navigate({ name: 'edit', id: created.id });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not create song.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="New song from lyrics"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="primary compact-wide"
          disabled={!text.trim() || busy}
          onClick={() => void create()}
        >
          {busy ? 'Creating…' : 'Create & edit words'}
        </button>
      }
    >
      <div className="plan-sheet" data-new-song-sheet>
        <p className="muted">
          Paste a title and lyrics from SongSelect, Notes, or a message. Ordo splits them into slides
          automatically.
        </p>
        <textarea
          rows={7}
          dir="auto"
          aria-label="Song lyrics"
          placeholder={'Song Title\nAuthor\n\nVerse 1\nFirst line of lyrics\nSecond line of lyrics'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          style={{ width: '100%', fontSize: 16, padding: '10px', borderRadius: 8 }}
        />
      </div>
    </Dialog>
  );
}

/**
 * Chunked Camera Roll / Files media upload button for mobile Media tab.
 * Uses services/upload.ts (automatic EXIF stripping on Hub, live-safe video pacing).
 */
export function MobileMediaUploadButton({ label = 'Upload' }: { label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        const m = await uploadMedia(file, {}, () => undefined);
        toast(`Uploaded “${m.name}”.`, 'ok');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Upload failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="primary"
        data-media-upload
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <Icon name="plus" size={18} /> {busy ? 'Uploading…' : label}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*,video/*,audio/*"
        multiple
        hidden
        data-media-upload-input
        onChange={(e) => {
          const fl = e.target.files;
          void pick(fl).finally(() => {
            e.target.value = '';
          });
        }}
      />
    </>
  );
}

/**
 * Pre-service Loop & Announcements Manager sheet:
 * - Single cadence selector (5s / 8s / 10s / 15s)
 * - Accessible 44px toggle switches to include/hide individual slides for this Sunday without deleting
 * - Thumb-zone "Add photo from Camera Roll" that appends a full-bleed photo slide to the loop's deck.
 */
export function LoopManagerSheet({
  loop,
  make,
  onClose,
}: {
  loop: LoopItem;
  make: (op: PlaylistOp, text?: string) => void;
  onClose: () => void;
}) {
  const presentations = useLibrary((s) => s.data.presentations);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const sec = Math.max(1, Math.round((loop.defaultSlideMs ?? 8000) / 1000));

  const deckEntries = loop.entries
    .filter((e) => e.kind === 'presentation')
    .map((e) => ({
      entry: e,
      deck: presentations.find((p) => p.id === e.presentationId),
    }))
    .filter(
      (
        x,
      ): x is {
        entry: Extract<(typeof loop.entries)[number], { kind: 'presentation' }>;
        deck: Presentation;
      } => !!x.deck,
    );

  const allSlides = deckEntries.flatMap(({ entry, deck }) => {
    const hiddenSet = new Set(entry.hiddenSlides ?? []);
    return deck.sections.flatMap((s) =>
      s.slides.map((slide) => ({
        entry,
        deck,
        slide,
        active: !slide.hidden && !hiddenSet.has(slide.id),
      })),
    );
  });

  const activeCount = allSlides.filter((x) => x.active).length;

  const toggleSlide = (
    entry: Extract<(typeof loop.entries)[number], { kind: 'presentation' }>,
    slide: Slide,
  ) => {
    const cur = new Set(entry.hiddenSlides ?? []);
    if (cur.has(slide.id)) cur.delete(slide.id);
    else cur.add(slide.id);
    make({ k: 'hide', itemId: entry.id, hiddenSlides: [...cur] }, 'Updated loop slides.');
  };

  const addPhotoToLoop = async (file: File | undefined) => {
    const target = deckEntries[0]?.deck;
    if (!file || !target) return;
    setUploading(true);
    try {
      const m = await uploadMedia(file, {}, () => undefined);
      const newSlide: Slide = {
        id: newId(),
        backgroundMediaId: m.id,
        notes: '',
        objects: [],
      };
      const sections = target.sections.length
        ? target.sections.map((s, i) =>
            i === target.sections.length - 1 ? { ...s, slides: [...s.slides, newSlide] } : s,
          )
        : [{ id: newId(), label: 'Announcements', short: 'A', slides: [newSlide] }];
      await api(`/presentations/${encodeURIComponent(target.id)}`, {
        method: 'PUT',
        json: { ...target, sections },
      });
      toast(`Added “${m.name}” to ${loop.title || 'loop'}.`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not add photo to loop.', 'error');
    } finally {
      setUploading(false);
    }
  };

  return (
    <Dialog
      title={loop.title || 'Pre-service Loop'}
      onClose={onClose}
      footer={
        deckEntries[0] ? (
          <button
            type="button"
            className="primary compact-wide"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            <Icon name="image" size={18} /> {uploading ? 'Uploading…' : 'Add photo from Camera Roll'}
          </button>
        ) : undefined
      }
    >
      <div className="plan-sheet" data-loop-manager>
        <div className="compact-more-card">
          <div className="compact-more-row">
            <span>
              Auto-advance · <strong>{sec}s</strong> ({activeCount * sec}s round)
            </span>
          </div>
        </div>
        {allSlides.map(({ entry, slide, active }, idx) => {
          const title =
            slide.objects
              .find((o) => o.type === 'text')
              ?.text?.split('\n')[0]
              ?.trim() || `Slide ${idx + 1}`;
          return (
            <div key={slide.id} className="compact-more-row" data-loop-slide={slide.id}>
              <span style={{ flex: 1, minWidth: 0, opacity: active ? 1 : 0.55 }} dir="auto">
                <strong>{title}</strong>
                {!active && <span className="muted"> · Hidden</span>}
              </span>
              <button
                type="button"
                className="compact-switch"
                role="switch"
                aria-checked={active}
                aria-label={`Include ${title}`}
                onClick={() => toggleSlide(entry, slide)}
              >
                <span className="compact-switch-track">
                  <span className="compact-switch-thumb" />
                </span>
              </button>
            </div>
          );
        })}
        <p className="muted small">
          Toggling a slide off hides it from this service’s loop while keeping it safely in your library.
        </p>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            void addPhotoToLoop(f);
          }}
        />
      </div>
    </Dialog>
  );
}
