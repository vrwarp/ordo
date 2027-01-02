import { NoteText } from '../components/NoteText.tsx';
import { api, ApiFailure, setFilesBase } from '@ordo/client';
import {
  type DeckLook,
  type Font,
  type Media,
  SLIDE_LINK,
  shownBackground,
  type Slide,
  slideWords,
} from '@ordo/domain';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type Comment, CommentBox, CommentThread, threads } from '../components/Comments.tsx';
import { Icon } from '../components/Icons.tsx';
import { Toasts } from '../components/Toasts.tsx';
import { useVisible } from '../hooks.ts';
import { linkAreas } from '../lib/linkAreas.ts';
import { drawSlide } from '../services/slidePictures.ts';
import { thumbs } from '../services/thumbs.ts';
import { useLocks } from '../state/slideLocks.ts';
import { errorText, toast } from '../state/toasts.ts';

/**
 * What a link to one deck opens (ADR 0022), on a phone or a computer, with no PIN: the slides one under the other,
 * and their comments. It reads nothing but the link's own routes.
 */
type Shared = {
  title: string;
  can: 'view' | 'comment' | 'edit';
  expiresAt: string;
  rev: number;
  slides: Slide[];
  backgroundMediaId?: string;
  pictures: Record<string, string>;
  fonts: Font[];
  /** Slides whose words an edit link changes, each with its text boxes; without any, the words go into a new one. */
  editable?: Record<string, string[]>;
  /** The looks of those that get a new one, where the deck names one. */
  looks?: Record<string, DeckLook>;
  /** The slides that have a sound, which this page does not play. */
  sounds?: string[];
  guestDecks?: true;
};
const POLL_MS = 15_000;
/** The box that is made for a slide without one. */
const NEW_BOX = '';

export function SharedDeck({ id, secret }: { id: string; secret: string }) {
  const at = `/shared/${encodeURIComponent(id)}`;
  const [deck, setDeck] = useState<Shared>();
  const [comments, setComments] = useState<Comment[]>([]);
  const [problem, setProblem] = useState('');
  const [forking, setForking] = useState(false);
  /** The slide being typed on and the deck's version, as they were when typing began: the deck is read again meanwhile. */
  const [editing, setEditing] = useState<{ slide: Slide; rev: number }>();
  const editingSlideId = editing?.slide.id;
  /** The words of each text box typed on, in the slide's order. */
  const [editTexts, setEditTexts] = useState<{ id: string; text: string }[]>([]);
  const [editNotes, setEditNotes] = useState('');
  const [guestName, setGuestName] = useState(() => useLocks.getState().name || 'Guest');
  const [savingSlide, setSavingSlide] = useState(false);
  const rev = useRef<number | undefined>(undefined);
  const writes = useRef(0);

  const read = useCallback(async () => {
    const d = await api<Shared | undefined>(rev.current === undefined ? at : `${at}?rev=${rev.current}`);
    if (d) {
      rev.current = d.rev;
      thumbs.setFonts(d.fonts);
      setDeck(d);
    }
  }, [at]);
  const readComments = useCallback(async () => {
    const w = writes.current;
    const list = await api<Comment[]>(`${at}/comments`);
    if (w === writes.current) setComments(list);
  }, [at]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let opened = false;
    setFilesBase(`/api/v1${at}/files/`);
    const turn = async () => {
      try {
        if (!opened) await api(`${at}/open`, { method: 'POST', json: { secret } });
        opened = true;
        if (!document.hidden || rev.current === undefined) await read();
        if (!stopped) setProblem('');
      } catch (e) {
        if (stopped) return;
        setProblem(errorText(e));
        if (e instanceof ApiFailure && e.status === 404) {
          setDeck(undefined);
          return;
        }
      }
      if (!stopped) timer = setTimeout(() => void turn(), POLL_MS);
    };
    void turn();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [at, secret, read]);

  const canComment = deck?.can === 'comment' || deck?.can === 'edit';
  const canEdit = deck?.can === 'edit';
  useEffect(() => {
    if (!canComment) return;
    const go = () => {
      if (!document.hidden) void readComments().catch(() => undefined);
    };
    go();
    const t = setInterval(go, POLL_MS);
    return () => clearInterval(t);
  }, [canComment, readComments]);
  useEffect(() => {
    if (deck) document.title = deck.title;
  }, [deck]);

  const say = async (slideId: string, text: string, replyTo?: string): Promise<boolean> => {
    writes.current++;
    try {
      const list = await api<Comment[]>(`${at}/comments`, {
        method: 'POST',
        json: { slideId, text, name: useLocks.getState().name, ...(replyTo ? { replyTo } : {}) },
      });
      writes.current++;
      setComments(list);
      return true;
    } catch (e) {
      toast(`Couldn’t post comment: ${errorText(e)}`, 'error');
      return false;
    }
  };

  // Journey G4: Fork this sanitized shared deck into local-only Guest Decks (never writes back to hub).
  const forkToGuest = async () => {
    if (!deck) return;
    setForking(true);
    try {
      const [
        { newId, DEFAULT_THEME },
        { loadGuestDoc, saveGuestDoc, putGuestFile, isSafeGuestMime },
        { useGuestMode },
      ] = await Promise.all([
        import('@ordo/domain'),
        import('./guest/store.ts'),
        import('./guest/guestMode.ts'),
      ]);
      const doc = await loadGuestDoc();
      const newMedia: Media[] = [];
      for (const [mediaId, hash] of Object.entries(deck.pictures)) {
        const res = await fetch(`/api/v1${at}/files/${encodeURIComponent(hash)}`, {
          credentials: 'same-origin',
        });
        if (!res.ok) continue;
        const blob = await res.blob();
        const mime = blob.type || 'image/png';
        if (!isSafeGuestMime(mime)) continue;
        const stored = await putGuestFile(blob, mime);
        const ref = { hash: stored.hash, bytes: stored.bytes, mime, path: stored.hash };
        newMedia.push({
          id: mediaId,
          rev: 1,
          name: mediaId,
          kind: 'image',
          state: 'ready',
          original: ref,
          delivery: ref,
          tags: [],
          loop: false,
          isBackground: false,
        });
      }
      const forkedId = newId();
      const forked = {
        id: forkedId,
        rev: 1,
        title: `${deck.title} (local copy)`,
        kind: 'slides' as const,
        meta: { tags: [] },
        ...(deck.backgroundMediaId ? { backgroundMediaId: deck.backgroundMediaId } : {}),
        sections: [{ id: newId(), label: 'Slides', short: 'S', slides: deck.slides }],
        arrangements: [],
        themeId: DEFAULT_THEME.id,
        archived: false,
        source: { kind: 'manual' as const },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await saveGuestDoc({
        ...doc,
        media: [...doc.media, ...newMedia],
        presentations: [...doc.presentations, forked],
      });
      useGuestMode.getState().enter();
      location.hash = `#/edit/${encodeURIComponent(forkedId)}`;
    } catch (e) {
      toast(`Could not create local copy: ${errorText(e)}`, 'error');
    } finally {
      setForking(false);
    }
  };

  // Bridge B4: Save edits to a single visible slide via the scoped edit pass.
  const startEditSlide = (s: Slide) => {
    if (!deck) return;
    const may = new Set(deck.editable?.[s.id]);
    const boxes = s.objects.flatMap((o) => (o.type === 'text' && may.has(o.id) ? [o] : []));
    setEditTexts(boxes.length ? boxes.map(({ id, text }) => ({ id, text })) : [{ id: NEW_BOX, text: '' }]);
    setEditNotes(s.notes ?? '');
    setEditing({ slide: s, rev: deck.rev });
  };

  const saveEditSlide = async () => {
    if (!editing) return;
    const { slide: s } = editing;
    setSavingSlide(true);
    try {
      const typed = new Map(editTexts.map((t) => [t.id, t.text]));
      let updatedObjects = s.objects.map((o) =>
        o.type === 'text' && typed.has(o.id) ? { ...o, text: typed.get(o.id)! } : o,
      );
      const added = typed.get(NEW_BOX);
      if (added?.trim()) {
        const { newWords } = await import('./guest/newWords.ts');
        updatedObjects = [...updatedObjects, newWords(added, s, deck!, deck?.looks?.[s.id])];
      }
      const next = await api<Shared>(`${at}/slides/${encodeURIComponent(s.id)}`, {
        method: 'PUT',
        json: {
          guestName: guestName.trim() || 'Guest',
          objects: updatedObjects,
          notes: editNotes,
          rev: editing.rev,
        },
      });
      rev.current = next.rev;
      setDeck(next);
      setEditing(undefined);
      toast('Slide saved via Guest Edit Pass.', 'ok');
    } catch (e) {
      toast(`Could not save slide: ${errorText(e)}`, 'error');
    } finally {
      setSavingSlide(false);
    }
  };

  if (!deck)
    return (
      <div className="center">
        <div className="card col" style={{ maxWidth: 380 }}>
          {problem ? <span data-link-problem>{problem}</span> : <span className="muted">Opening deck…</span>}
        </div>
      </div>
    );
  return (
    <div className="shared" data-shared data-shared-can={deck.can}>
      <header className="col" style={{ gap: 8 }}>
        <div
          className="row"
          style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}
        >
          <div className="row" style={{ alignItems: 'center', gap: 8 }}>
            <h1 style={{ margin: 0 }}>{deck.title}</h1>
            {canEdit && (
              <span
                className="badge"
                data-guest-edit-pass
                style={{
                  fontSize: 12,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'rgba(59, 130, 246, 0.16)',
                  color: '#2563eb',
                }}
              >
                Guest Edit Pass
              </span>
            )}
          </div>
          {deck.guestDecks && (
            <button
              type="button"
              className="small"
              disabled={forking}
              onClick={() => void forkToGuest()}
              data-shared-fork-guest
            >
              {forking ? 'Opening copy…' : 'Open local copy in Guest Decks'}
            </button>
          )}
        </div>
        <span className="muted small">
          {deck.slides.length} slide{deck.slides.length === 1 ? '' : 's'}. This link works until{' '}
          {new Date(deck.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.
        </span>
      </header>
      {deck.slides.map((s, i) => (
        <section key={s.id} id={`slide-${i + 1}`}>
          <Picture slide={s} deck={deck} n={i + 1} />
          {deck.sounds?.includes(s.id) && (
            <p className="shared-sound" data-shared-sound>
              <Icon name="audio" size={15} />
              <span>This slide has a sound. It plays when the deck is presented.</span>
            </p>
          )}
          {canEdit && editingSlideId !== s.id && deck.editable?.[s.id] !== undefined && (
            <div className="row" style={{ marginTop: 6 }}>
              <button
                type="button"
                className="small"
                onClick={() => startEditSlide(s)}
                data-guest-edit-slide={i + 1}
              >
                Edit slide {i + 1}
              </button>
            </div>
          )}
          {canEdit && editingSlideId === s.id && (
            <div className="card col" style={{ gap: 8, padding: 12, marginTop: 8 }} data-guest-slide-editor>
              <label className="field">
                <span className="small">Your name (recorded in revision history)</span>
                <input
                  type="text"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  data-guest-edit-name
                />
              </label>
              {editTexts.map((t, k) => (
                <label className="field" key={t.id}>
                  <span className="small">
                    Slide {i + 1} text{editTexts.length > 1 && `, box ${k + 1} of ${editTexts.length}`}
                  </span>
                  <textarea
                    rows={Math.min(10, Math.max(editTexts.length > 1 ? 2 : 4, t.text.split('\n').length))}
                    placeholder={t.id === NEW_BOX ? undefined : 'This box is empty'}
                    value={t.text}
                    onChange={(e) => {
                      const text = e.target.value;
                      setEditTexts((was) => was.map((x) => (x.id === t.id ? { ...x, text } : x)));
                    }}
                    data-guest-edit-text
                  />
                </label>
              ))}
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="primary small"
                  disabled={savingSlide}
                  onClick={() => void saveEditSlide()}
                  data-guest-save-slide
                >
                  {savingSlide ? 'Saving…' : 'Save slide'}
                </button>
                <button
                  type="button"
                  className="ghost small"
                  disabled={savingSlide}
                  onClick={() => setEditing(undefined)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
          {s.notes?.trim() && (
            <p className="shared-notes">
              <NoteText notes={s.notes.trim()} />
            </p>
          )}
          {canComment && (
            <>
              {threads(comments.filter((c) => c.slideId === s.id)).map((t) => (
                <CommentThread key={t.first.id} {...t} onAnswer={(text) => say(s.id, text, t.first.id)} />
              ))}
              <CommentBox label={`Comment on slide ${i + 1}`} onSay={(text) => say(s.id, text)} />
            </>
          )}
        </section>
      ))}
      <Toasts all />
    </div>
  );
}

function Picture({ slide, deck, n }: { slide: Slide; deck: Shared; n: number }) {
  const [ref, visible] = useVisible<HTMLDivElement>();
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  // A new reading of the deck is new objects: drawn again only when this slide or its pictures differ.
  const whole = { backgroundMediaId: deck.backgroundMediaId, sections: [{ slides: deck.slides }] };
  const key = JSON.stringify([slide, deck.pictures, shownBackground(whole, slide)]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the slide and its files
  useEffect(() => {
    if (!visible) return;
    let made: string | undefined;
    let alive = true;
    const media = (id: string) => {
      const hash = deck.pictures[id];
      return hash ? ({ id, kind: 'image', original: { hash } } as unknown as Media) : undefined;
    };
    const scope = deck.fonts.find((f) => f.scope)?.scope ?? '';
    drawSlide(slide, { id: scope, ...whole }, media, 1280).then(
      (b) => {
        if (!alive) return;
        made = URL.createObjectURL(b);
        setUrl(made);
        setFailed(false);
      },
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [key, visible]);
  return (
    <div className="shared-slide" ref={ref}>
      {url ? (
        <>
          <img src={url} alt={[`Slide ${n}`, slideWords(slide)].filter(Boolean).join('. ')} />
          {linkAreas(slide, true).map((a) => {
            const to = a.link.startsWith(SLIDE_LINK) ? a.link.slice(SLIDE_LINK.length) : undefined;
            const at = to === undefined ? -1 : deck.slides.findIndex((s) => s.id === to);
            if (to !== undefined && at < 0) return null;
            const place = {
              left: `${a.x / 19.2}%`,
              top: `${a.y / 10.8}%`,
              width: `${a.w / 19.2}%`,
              height: `${a.h / 10.8}%`,
            };
            return to === undefined ? (
              <a
                key={`${a.link} ${a.x} ${a.y}`}
                className="shared-link"
                style={place}
                href={a.link}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={a.link}
              />
            ) : (
              <button
                key={`${a.link} ${a.x} ${a.y}`}
                type="button"
                className="shared-link"
                style={place}
                aria-label={`Slide ${at + 1}`}
                onClick={() =>
                  document.getElementById(`slide-${at + 1}`)?.scrollIntoView({ behavior: 'smooth' })
                }
              />
            );
          })}
        </>
      ) : (
        <span>{failed ? 'This slide couldn’t be displayed.' : ''}</span>
      )}
    </div>
  );
}
