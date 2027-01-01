import {
  arrangedSections,
  decksOf,
  findDeck,
  type Presentation,
  readableText,
  type Section,
  type Slide,
  withSongTitleSlide,
  hasSongChart,
  isBandOnly,
} from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NoteText } from '../../components/NoteText.tsx';
import { SongChart } from '../../components/SongChart.tsx';
import { useMediaLookup } from '../../hooks.ts';
import { t } from '../../i18n/index.ts';
import { accessTo, mayEdit } from '../../lib/access.ts';
import { routeHash } from '../../lib/route.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { looksOnly, useSession } from '../../state/session.ts';
import { useWaiting } from './waiting.ts';

type Mode = 'words' | 'chords' | 'slides' | 'presenter';
type Step = { key: string; section: Section };

const LARGE_TEXT_KEY = 'ordo.compact.largeText';
const KEEP_AWAKE_KEY = 'ordo.compact.keepAwake';
/** Remember the reader's chosen tab per presentation across Back from slide previews or the editor. */
const chosenModeByPres = new Map<string, Mode>();

function readBoolPref(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeBoolPref(key: string, val: boolean): void {
  try {
    localStorage.setItem(key, val ? '1' : '0');
  } catch {
    /* ignore */
  }
}

/** The words of a slide as people read them, a paragraph at a time. */
const paragraphs = (s: Slide): string[] =>
  s.objects
    .flatMap((o) => (o.type === 'text' ? readableText(o).split('\n') : []))
    .filter((line) => line.trim());

/**
 * A presentation on a phone (design/28 §2.5):
 * - Songs open in Words mode with Aa font scaling, optional inline notes, section jump chips, and Edit words.
 * - Non-song decks with speaker notes open in Presenter mode (16:9 slide visual + speaker notes directly below),
 *   or Slides mode for graphic-only decks (hiding the empty Words tab), with Edit deck for zero-canvas text/notes fixes.
 * - When opened from a plan, a bottom Prev/Next bar steps cleanly through the service without bouncing back.
 */
export function ViewPage({ id, planId, itemId }: { id: string; planId?: string; itemId?: string }) {
  const p = useLibrary((s) => s.data.presentations.find((x) => x.id === id));
  const plan = useLibrary((s) => (planId ? s.data.playlists.find((x) => x.id === planId) : undefined));
  const presentations = useLibrary((s) => s.data.presentations);
  const item = useMemo(
    () => (plan && itemId ? findDeck(plan.items, itemId)?.deck : undefined),
    [plan, itemId],
  );
  const editable = useLibrary((s) => mayEdit(accessTo(s.data, 'presentations', id)));
  const capped = useSession(looksOnly);
  const waiting = useWaiting();
  const [chosen, setChosenState] = useState<Mode | undefined>(() => chosenModeByPres.get(id));
  const setChosen = (m: Mode) => {
    chosenModeByPres.set(id, m);
    setChosenState(m);
  };
  const [largeText, setLargeText] = useState(() => readBoolPref(LARGE_TEXT_KEY));
  const [showNotes, setShowNotes] = useState(true);

  // Optional screen Wake Lock during rehearsal when enabled in More preferences.
  useEffect(() => {
    if (!readBoolPref(KEEP_AWAKE_KEY)) return;
    const wl = (
      navigator as Navigator & {
        wakeLock?: { request: (k: 'screen') => Promise<{ release: () => Promise<void> }> };
      }
    ).wakeLock;
    if (!wl) return;
    let sentinel: { release: () => Promise<void> } | undefined;
    let cancelled = false;
    void wl.request('screen').then(
      (s) => {
        if (cancelled) void s.release();
        else sentinel = s;
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
      void sentinel?.release();
    };
  }, []);

  // Keep each presentation's chosen mode separate when stepping between presentations in a plan.
  useEffect(() => {
    setChosenState(chosenModeByPres.get(id));
  }, [id]);

  const steps = useMemo((): Step[] => {
    if (!p) return [];
    const seen = new Map<string, number>();
    return arrangedSections(withSongTitleSlide(p), item?.arrangementId, item?.sections).map((section) => {
      const n = (seen.get(section.id) ?? 0) + 1;
      seen.set(section.id, n);
      return { key: `${section.id}-${n}`, section };
    });
  }, [p, item]);

  const allSlides = useMemo(() => steps.flatMap((s) => s.section.slides), [steps]);
  const hasNotes = useMemo(() => allSlides.some((s) => !!s.notes?.trim()), [allSlides]);
  const hasText = useMemo(() => allSlides.some((s) => paragraphs(s).length > 0), [allSlides]);

  // Flatten presentation items in the current plan for Prev/Next rehearsal stepping.
  const planNav = useMemo(() => {
    if (!plan || !itemId) return undefined;
    const flat: { itemId: string; presId: string; title: string }[] = [];
    const byId = new Map(presentations.map((x) => [x.id, x]));
    for (const it of plan.items) {
      for (const d of decksOf(it)) {
        const pr = byId.get(d.presentationId);
        if (pr) flat.push({ itemId: d.id, presId: pr.id, title: pr.title });
      }
    }
    const idx = flat.findIndex((x) => x.itemId === itemId);
    if (idx < 0 || flat.length < 2) return undefined;
    return {
      index: idx,
      total: flat.length,
      prev: flat[idx - 1],
      next: flat[idx + 1],
    };
  }, [plan, itemId, presentations]);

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
  const defaultMode: Mode = song ? 'words' : hasNotes ? 'presenter' : 'slides';
  // Chords chosen on one song are not there on the next.
  const mode = chosen && (chosen !== 'chords' || chords) ? chosen : defaultMode;
  const about = [
    p.meta.author,
    p.meta.key && t('view.key', { key: p.meta.key }),
    p.meta.tempo && t('view.tempo', { n: p.meta.tempo }),
  ].filter(Boolean);
  const canEdit = editable && !capped;
  const editHref = `#/edit/${encodeURIComponent(id)}`;
  const firstSlideId = allSlides[0]?.id;
  const previewHref = firstSlideId
    ? `#/previews/${encodeURIComponent(p.id)}/${encodeURIComponent(firstSlideId)}`
    : undefined;
  const jump = (key: string) =>
    body.current?.querySelector(`[data-step="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'start' });

  const toggleLarge = () => {
    const next = !largeText;
    setLargeText(next);
    writeBoolPref(LARGE_TEXT_KEY, next);
  };

  // Graphic-only non-song decks (no text and no notes) skip the mode switcher cleanly.
  const modeTabs: Mode[] = song
    ? chords
      ? ['words', 'chords', 'slides']
      : ['words', 'slides']
    : hasNotes
      ? ['presenter', 'slides']
      : hasText
        ? ['words', 'slides']
        : [];

  return (
    <div className="compact-body" data-compact-view={mode} ref={body}>
      <div className="compact-view-top">
        {modeTabs.length > 0 && (
          <div className="compact-seg" role="group" aria-label={t('view.show')}>
            {modeTabs.map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => setChosen(m)}>
                {t(`view.${m}`)}
              </button>
            ))}
          </div>
        )}
        <div className="compact-view-actions">
          {(mode === 'words' || mode === 'presenter') && (
            <button
              type="button"
              aria-pressed={largeText}
              aria-label={t('view.textSize')}
              data-text-size-toggle
              onClick={toggleLarge}
            >
              Aa
            </button>
          )}
          {song && hasNotes && mode === 'words' && (
            <button type="button" aria-pressed={showNotes} onClick={() => setShowNotes((v) => !v)}>
              {t('view.notesToggle')}
            </button>
          )}
          {previewHref && !song && (
            <a className="btn" href={previewHref} data-view-preview>
              {t('view.preview')}
            </a>
          )}
          {canEdit && (
            <a
              className="btn compact-view-edit"
              href={editHref}
              data-edit-words={song || undefined}
              data-edit-deck={!song || undefined}
            >
              {t(song ? 'view.edit' : 'view.editDeck')}
            </a>
          )}
        </div>
      </div>
      {canEdit && waiting(id) && (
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
      {!allSlides.length && !steps.some((s) => isBandOnly(s.section)) ? (
        <p className="compact-empty">{t('preview.noSlides')}</p>
      ) : mode === 'presenter' ? (
        <Presenter p={p} steps={steps} hidden={hidden} large={largeText} />
      ) : mode === 'words' ? (
        <Words steps={steps} hidden={hidden} large={largeText} showNotes={showNotes} />
      ) : mode === 'chords' ? (
        <SongChart p={p} steps={steps} />
      ) : (
        <Slides p={p} steps={steps} hidden={hidden} />
      )}
      {planNav && planId && (
        <div className="compact-thumbbar" data-plan-nav>
          {planNav.prev ? (
            <a
              className="btn compact-thumbbar-btn"
              href={routeHash({ name: 'view', id: planNav.prev.presId, planId, itemId: planNav.prev.itemId })}
              data-plan-prev
            >
              ‹ {planNav.prev.title}
            </a>
          ) : (
            <span className="compact-thumbbar-btn" />
          )}
          <span className="compact-thumbbar-label">
            {t('view.planPos', { n: planNav.index + 1, total: planNav.total })}
          </span>
          {planNav.next ? (
            <a
              className="btn compact-thumbbar-btn"
              href={routeHash({ name: 'view', id: planNav.next.presId, planId, itemId: planNav.next.itemId })}
              data-plan-next
            >
              {planNav.next.title} ›
            </a>
          ) : (
            <span className="compact-thumbbar-btn" />
          )}
        </div>
      )}
    </div>
  );
}

function HiddenTag({ slide, hidden }: { slide: Slide; hidden: ReadonlySet<string> }) {
  if (!slide.hidden && !hidden.has(slide.id)) return null;
  return <span className="tag">{t(slide.hidden ? 'view.hidden' : 'view.hiddenHere')}</span>;
}

function Words({
  steps,
  hidden,
  large,
  showNotes,
}: {
  steps: readonly Step[];
  hidden: ReadonlySet<string>;
  large: boolean;
  showNotes: boolean;
}) {
  return (
    <div className={`compact-words${large ? ' is-large' : ''}`}>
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
                {notes && showNotes && (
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

/** Sermon / teaching presenter mode: pairs each 16:9 slide visual directly with its speaker notes below. */
function Presenter({
  p,
  steps,
  hidden,
  large,
}: {
  p: Presentation;
  steps: readonly Step[];
  hidden: ReadonlySet<string>;
  large: boolean;
}) {
  let n = 0;
  return (
    <div className={`compact-presenter${large ? ' is-large' : ''}`} data-presenter-view>
      {steps.flatMap(({ section }) =>
        section.slides.map((s) => {
          const num = ++n;
          const isHidden = !!s.hidden || hidden.has(s.id);
          const notes = s.notes?.trim();
          return (
            <article key={s.id} className={`compact-presenter-card${isHidden ? ' is-hidden' : ''}`}>
              <Tile p={p} slide={s} n={num} section={section.label} hidden={hidden} />
              {notes && (
                <div className="compact-presenter-notes" dir="auto">
                  <NoteText notes={notes} highlights />
                </div>
              )}
            </article>
          );
        }),
      )}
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
  const bg = shownBackground(p, slide);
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
