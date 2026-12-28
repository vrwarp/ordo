import {
  arrangedSections,
  type Presentation,
  type PlaylistItem,
  readableText,
  type Section,
  type Slide,
  withSongTitleSlide,
  findDeck,
  hasSongChart,
  isBandOnly,
} from '@ordo/domain';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NoteText } from '../../components/NoteText.tsx';
import { SongChart } from '../../components/SongChart.tsx';
import { useMediaLookup } from '../../hooks.ts';
import { t } from '../../i18n/index.ts';
import { accessTo, mayEdit } from '../../lib/access.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { looksOnly, useSession } from '../../state/session.ts';
import { useWaiting } from './waiting.ts';

type Mode = 'words' | 'chords' | 'slides';
type PresentationItem = Extract<PlaylistItem, { kind: 'presentation' }>;
type Step = { key: string; section: Section };

/** The words of a slide as people read them, a paragraph at a time. */
const paragraphs = (s: Slide): string[] =>
  s.objects
    .flatMap((o) => (o.type === 'text' ? readableText(o).split('\n') : []))
    .filter((line) => line.trim());

/**
 * A presentation on a phone (design/28 §2.5): its words, which cost no drawing, or its slides, in the order of the plan it
 * was opened from, else its own. A song's words can be edited from here.
 */
export function ViewPage({ id, planId, itemId }: { id: string; planId?: string; itemId?: string }) {
  const p = useLibrary((s) => s.data.presentations.find((x) => x.id === id));
  // By the item's id, or for a deck in a loop its entry's.
  const item = useLibrary(
    (s) => findDeck(s.data.playlists.find((x) => x.id === planId)?.items ?? [], itemId ?? '')?.deck,
  );
  const editable = useLibrary((s) => mayEdit(accessTo(s.data, 'presentations', id)));
  const capped = useSession(looksOnly);
  const waiting = useWaiting();
  const [chosen, setChosen] = useState<Mode>();
  const steps = useMemo((): Step[] => {
    if (!p) return [];
    const seen = new Map<string, number>();
    return arrangedSections(withSongTitleSlide(p), item?.arrangementId, item?.sections).map((section) => {
      const n = (seen.get(section.id) ?? 0) + 1;
      seen.set(section.id, n);
      return { key: `${section.id}-${n}`, section };
    });
  }, [p, item]);
  const hidden = useMemo(() => new Set(item?.hiddenSlides), [item]);
  const body = useRef<HTMLDivElement>(null);
  if (!p)
    return (
      <div className="compact-body">
        <p className="compact-empty">{t('preview.missing')}</p>
      </div>
    );
  const song = p.kind === 'song';
  const chords = song && hasSongChart(p);
  const modes: Mode[] = chords ? ['words', 'chords', 'slides'] : ['words', 'slides'];
  const mode = chosen && modes.includes(chosen) ? chosen : song ? 'words' : 'slides';
  const about = [
    p.meta.author,
    p.meta.key && t('view.key', { key: p.meta.key }),
    p.meta.tempo && t('view.tempo', { n: p.meta.tempo }),
  ].filter(Boolean);
  const edit = song && editable && !capped;
  const editHref = `#/edit/${encodeURIComponent(id)}`;
  const jump = (key: string) =>
    body.current?.querySelector(`[data-step="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'start' });
  return (
    <div className="compact-body" data-compact-view={mode} ref={body}>
      <div className="compact-view-top">
        <div className="compact-seg" role="group" aria-label={t('view.show')}>
          {modes.map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setChosen(m)}>
              {t(`view.${m}`)}
            </button>
          ))}
        </div>
        {edit && (
          <a className="btn compact-view-edit" href={editHref} data-edit-words>
            {t('view.edit')}
          </a>
        )}
      </div>
      {edit && waiting(id) && (
        <p className="compact-view-waits" role="status" data-view-waits>
          <span>{t('view.waits')}</span>
          <a className="btn" href={editHref}>
            {t('view.goOn')}
          </a>
        </p>
      )}
      {about.length > 0 && (
        <p className="compact-note" dir="auto">
          {about.join(' · ')}
        </p>
      )}
      {song && steps.length > 1 && (
        <div className="compact-chips" role="group" aria-label={t('view.order')} data-view-order>
          {steps.map((s) => (
            <button key={s.key} type="button" onClick={() => jump(s.key)}>
              {s.section.short || s.section.label}
            </button>
          ))}
        </div>
      )}
      {!steps.some((s) => s.section.slides.length || isBandOnly(s.section)) ? (
        <p className="compact-empty">{t('preview.noSlides')}</p>
      ) : mode === 'words' ? (
        <Words steps={steps} hidden={hidden} />
      ) : mode === 'chords' ? (
        <SongChart p={p} steps={steps} />
      ) : (
        <Slides p={p} steps={steps} hidden={hidden} />
      )}
    </div>
  );
}

function HiddenTag({ slide, hidden }: { slide: Slide; hidden: ReadonlySet<string> }) {
  if (!slide.hidden && !hidden.has(slide.id)) return null;
  return <span className="tag">{t(slide.hidden ? 'view.hidden' : 'view.hiddenHere')}</span>;
}

function Words({ steps, hidden }: { steps: readonly Step[]; hidden: ReadonlySet<string> }) {
  return (
    <div className="compact-words">
      {steps.map(({ key, section }) => (
        <section key={key} data-step={key}>
          {section.label && <h2 dir="auto">{section.label}</h2>}
          {isBandOnly(section) && <p className="muted">{t('view.bandOnly')}</p>}
          {section.slides.map((s) => {
            const lines = paragraphs(s);
            const notes = s.notes?.trim();
            return (
              <div key={s.id} className="compact-words-slide" data-words-slide={s.id}>
                <HiddenTag slide={s} hidden={hidden} />
                {lines.map((line, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: lines have no name, and may repeat
                  <p key={i} dir="auto">
                    {line}
                  </p>
                ))}
                {!lines.length && <p className="muted">{t('view.blank')}</p>}
                {notes && (
                  <div className="compact-words-notes" dir="auto">
                    <NoteText notes={notes} highlights />
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

function Slides({
  p,
  steps,
  hidden,
}: {
  p: Presentation;
  steps: readonly Step[];
  hidden: ReadonlySet<string>;
}) {
  let n = 0;
  return (
    <div className="compact-slides">
      {steps.map(({ key, section }) => (
        <section key={key} data-step={key}>
          {section.label && <h2 dir="auto">{section.label}</h2>}
          <div className="compact-slide-grid">
            {section.slides.map((s) => (
              <Tile key={s.id} p={p} slide={s} n={++n} section={section.label} hidden={hidden} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** A slide as it is drawn, once it is near the screen; it opens the slide on every screen. */
function Tile(props: {
  p: Presentation;
  slide: Slide;
  n: number;
  section: string;
  hidden: ReadonlySet<string>;
}) {
  const { p, slide, n } = props;
  const media = useMediaLookup();
  const box = useRef<HTMLAnchorElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), {
      rootMargin: '300px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  const bg = slide.backgroundMediaId ?? p.backgroundMediaId;
  const url = useThumb(
    slide,
    {
      isSong: p.kind === 'song',
      presentationId: p.id,
      media,
      bg: bg ? stillHash(media(bg)) : undefined,
      width: 480,
    },
    near,
  );
  return (
    <a
      ref={box}
      className="compact-slide"
      href={`#/previews/${encodeURIComponent(p.id)}/${encodeURIComponent(slide.id)}`}
      aria-label={t('view.slide', { n, section: props.section })}
      data-view-slide={slide.id}
    >
      {url ? <img src={url} alt="" draggable={false} /> : <span className="compact-slide-empty" />}
      <span className="compact-slide-meta">
        {n} <HiddenTag slide={slide} hidden={props.hidden} />
      </span>
    </a>
  );
}
