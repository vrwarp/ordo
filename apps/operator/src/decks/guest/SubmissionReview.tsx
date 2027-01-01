import { api, ApiFailure } from '@ordo/client';
import {
  dressedSlide,
  drawnMediaIds,
  type Media,
  type Presentation,
  type Slide,
  slideMediaIds,
  slideWords,
} from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { API_PREFIX } from '@ordo/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { NoteText } from '../../components/NoteText.tsx';
import { useMediaLookup, useVisible } from '../../hooks.ts';
import { drawSlide } from '../../services/slidePictures.ts';
import { errorText } from '../../state/toasts.ts';
import type { Submission } from './DropoffInbox.tsx';

/** A picture that came with the deck and waits on the hub until somebody accepts it. */
type SentPicture = {
  id: string;
  hash: string;
  name: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
};
type Sent = Submission & { deck: Presentation; pictures?: SentPicture[] };

/** The pictures as media, to draw the slides with. */
export const picturesAsMedia = (list: readonly SentPicture[]): Map<string, Media> =>
  new Map(
    list.map(({ id, hash, name, mime, bytes, width, height }) => [
      id,
      {
        ...{ id, rev: 1, name, tags: [], kind: 'image', state: 'ready', width, height, loop: false },
        ...{ isBackground: false, original: { hash, mime, bytes, path: '' } },
      } as Media,
    ]),
  );

/** What is said of a slide beside its picture. */
export function slideRemarks(
  p: Pick<Presentation, 'backgroundMediaId'>,
  s: Slide,
  media: (id: string) => unknown,
): string[] {
  const bg = s.clearBackground ? undefined : (s.backgroundMediaId ?? p.backgroundMediaId);
  const gone = [...drawnMediaIds(s), ...slideMediaIds(s), ...(bg ? [bg] : [])].some((id) => !media(id));
  return [
    ...(s.hidden || s.secondOf ? ['Hidden: it is skipped when the deck is presented.'] : []),
    ...(gone ? ['A picture or clip of this slide was not sent.'] : []),
  ];
}

/** What accepting does, in words. */
export function acceptWords(sub: Pick<Submission, 'acceptedPresentationId' | 'targetBooth'>): string {
  if (sub.acceptedPresentationId)
    return 'Accepting replaces all slides of the deck you accepted before, also what your team changed on them. The version before stays in its version history.';
  return `Accepting puts it in your decks${sub.targetBooth ? ', and shares it with Booth' : ''}.`;
}

/**
 * A guest's deck as it was sent, before anybody accepts it (bridge B1): every slide, its notes, and what is missing. What
 * is accepted is the version seen here; when the guest sent another meanwhile, that one is shown instead.
 */
export function SubmissionReview({
  id,
  busy,
  onAccept,
  onDismiss,
  onBack,
}: {
  id: string;
  busy: boolean;
  /** Both reject when the hub refused. */
  onAccept: (s: Submission) => Promise<void>;
  onDismiss: (s: Submission) => Promise<void>;
  onBack: () => void;
}) {
  const [sent, setSent] = useState<Sent>();
  const [problem, setProblem] = useState('');
  const library = useMediaLookup();
  const pictures = useMemo(() => picturesAsMedia(sent?.pictures ?? []), [sent]);
  const media = useCallback((m: string) => pictures.get(m) ?? library(m), [pictures, library]);
  const urls = useMemo(
    () =>
      Object.fromEntries(
        (sent?.pictures ?? []).map((p) => [
          p.hash,
          `${API_PREFIX}/dropoffs/submissions/${encodeURIComponent(id)}/pictures/${p.hash}`,
        ]),
      ),
    [sent, id],
  );
  const read = useCallback(async () => {
    try {
      setSent(await api<Sent>(`/dropoffs/submissions/${encodeURIComponent(id)}`));
    } catch (e) {
      setProblem(errorText(e));
    }
  }, [id]);
  useEffect(() => void read(), [read]);

  const run = async (what: (s: Submission) => Promise<void>) => {
    if (!sent) return;
    setProblem('');
    try {
      await what(sent);
      onBack();
    } catch (e) {
      setProblem(errorText(e));
      if (e instanceof ApiFailure && e.code === 'newer_version') await read();
    }
  };

  const slides = sent?.deck.sections.flatMap((s) => s.slides) ?? [];
  const pending = sent?.status === 'pending';
  return (
    <Dialog
      title={sent ? sent.deckTitle : 'Guest slides'}
      onClose={onBack}
      width={760}
      footer={
        <>
          {pending && (
            <>
              <button
                type="button"
                className="ghost"
                disabled={busy}
                onClick={() => void run(onDismiss)}
                data-review-dismiss
              >
                Dismiss
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void run(onAccept)}
                data-review-accept
              >
                {sent.acceptedPresentationId ? 'Accept update' : 'Accept into My decks'}
              </button>
            </>
          )}
          {!pending && (
            <button type="button" onClick={onBack}>
              Back
            </button>
          )}
        </>
      }
    >
      <div className="col" style={{ gap: 16 }} data-submission-review={sent?.rev}>
        {problem && (
          <div
            className="banner"
            role="alert"
            style={{ position: 'sticky', top: 0, zIndex: 1 }}
            data-review-problem
          >
            {problem}
          </div>
        )}
        {!sent && !problem && <span className="muted">Opening the slides…</span>}
        {sent && (
          <span className="muted small">
            From {sent.guestName} · {slides.length} slide{slides.length === 1 ? '' : 's'} · version {sent.rev}
            {pending && <> · {acceptWords(sent)}</>}
          </span>
        )}
        {sent &&
          slides.map((s, i) => (
            <section
              // biome-ignore lint/suspicious/noArrayIndexKey: a guest's slides may share an id, and one version never changes
              key={`${sent.rev}:${i}`}
              className="col"
              style={{ gap: 6 }}
              data-review-slide={i + 1}
            >
              <Picture slide={s} deck={sent.deck} media={media} urls={urls} n={i + 1} />
              {slideRemarks(sent.deck, s, media).map((r) => (
                <span key={r} className="small" data-review-remark>
                  {r}
                </span>
              ))}
              {s.notes?.trim() && (
                <p className="shared-notes small" style={{ margin: 0 }}>
                  <NoteText notes={s.notes.trim()} />
                </p>
              )}
            </section>
          ))}
      </div>
    </Dialog>
  );
}

function Picture({
  slide,
  deck,
  media,
  urls,
  n,
}: {
  slide: Slide;
  deck: Presentation;
  media: (id: string) => Media | undefined;
  urls: Record<string, string>;
  n: number;
}) {
  const [ref, visible] = useVisible<HTMLDivElement>();
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  // The library's media list is a new one at every change of it: drawn again only when this slide's pictures differ.
  const bg = shownBackground(deck, slide);
  const key = [...drawnMediaIds(slide), ...(bg ? [bg] : [])].map((id) => media(id)?.rev ?? '-').join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the media; a review's slide never changes
  useEffect(() => {
    if (!visible) return;
    let made: string | undefined;
    let alive = true;
    drawSlide(dressedSlide(deck, slide), deck, media, 1280, { urls }).then(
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
  const words = slideWords(slide);
  return (
    <div className="shared-slide" ref={ref}>
      {url && !failed ? (
        <img src={url} alt={[`Slide ${n}`, words].filter(Boolean).join('. ')} />
      ) : (
        <span className="muted small" style={{ padding: 12, whiteSpace: 'pre-wrap' }}>
          {failed ? `This slide could not be drawn. ${words}` : `Slide ${n}`}
        </span>
      )}
    </div>
  );
}
