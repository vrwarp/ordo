import { NoteText } from '../components/NoteText.tsx';
import { api, ApiFailure, setFilesBase } from '@ordo/client';
import { type Font, type Media, SLIDE_LINK, type Slide, slideWords } from '@ordo/domain';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type Comment, CommentBox, CommentThread, threads } from '../components/Comments.tsx';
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
  can: 'view' | 'comment';
  expiresAt: string;
  rev: number;
  slides: Slide[];
  backgroundMediaId?: string;
  pictures: Record<string, string>;
  fonts: Font[];
};
const POLL_MS = 15_000;

export function SharedDeck({ id, secret }: { id: string; secret: string }) {
  const at = `/shared/${encodeURIComponent(id)}`;
  const [deck, setDeck] = useState<Shared>();
  const [comments, setComments] = useState<Comment[]>([]);
  const [problem, setProblem] = useState('');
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

  const canComment = deck?.can === 'comment';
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
      toast(`The comment was not sent: ${errorText(e)}`, 'error');
      return false;
    }
  };

  if (!deck)
    return (
      <div className="center">
        <div className="card col" style={{ maxWidth: 380 }}>
          {problem ? (
            <span data-link-problem>{problem}</span>
          ) : (
            <span className="muted">Opening the deck…</span>
          )}
        </div>
      </div>
    );
  return (
    <div className="shared" data-shared>
      <header>
        <h1>{deck.title}</h1>
        <span className="muted small">
          {deck.slides.length} slide{deck.slides.length === 1 ? '' : 's'}. This link works until{' '}
          {new Date(deck.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.
        </span>
      </header>
      {deck.slides.map((s, i) => (
        <section key={s.id} id={`slide-${i + 1}`}>
          <Picture slide={s} deck={deck} n={i + 1} />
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
  const key = JSON.stringify([slide, deck.pictures, deck.backgroundMediaId]);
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
    drawSlide(slide, { id: scope, backgroundMediaId: deck.backgroundMediaId }, media, 1280).then(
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
          {linkAreas(slide).map((a) => {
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
        <span>{failed ? 'This slide could not be drawn.' : ''}</span>
      )}
    </div>
  );
}
