import { dressedSlide, type Presentation, type Slide } from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { firstText, slideWithNumber } from '@ordo/domain';
import { useMemo, useState } from 'react';
import { useMediaLookup, useResetScroll, useVisible } from '../../hooks.ts';
import { flatSlides } from '../../lib/lookPreviews.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { navigate } from '../../useRoute.ts';
import { LookPreviews } from './LookPreviews.tsx';

function StripSlide(props: { p: Presentation; slide: Slide; index: number; selected: boolean }) {
  const media = useMediaLookup();
  const [ref, visible] = useVisible<HTMLButtonElement>();
  const bgId = shownBackground(props.p, props.slide);
  const url = useThumb(
    dressedSlide(props.p, props.slide),
    {
      isSong: props.p.kind === 'song',
      presentationId: props.p.id,
      media,
      bg: bgId ? stillHash(media(bgId)) : undefined,
      width: 320,
    },
    visible,
  );
  const text = firstText(slideWithNumber(props.p, props.slide));
  return (
    <button
      ref={ref}
      type="button"
      className={`preview-strip-slide${props.selected ? ' sel' : ''}`}
      aria-pressed={props.selected}
      aria-label={`Slide ${props.index + 1}${text ? `: ${text.split('\n')[0]}` : ''}`}
      onClick={() => navigate({ name: 'previews', id: props.p.id, slideId: props.slide.id })}
    >
      {url ? <img src={url} alt="" /> : <span className="ph">{text || props.index + 1}</span>}
      <span className="num">{props.index + 1}</span>
    </button>
  );
}

/**
 * Look previews for a whole presentation (design/15 "iPad editing"): pick a song, step through its slides
 * in the strip, and see each one under every look, as the screens will draw them.
 */
export function PreviewsView({ id, slideId }: { id?: string; slideId?: string }) {
  const presentations = useLibrary((s) => s.data.presentations);
  const themes = useLibrary((s) => s.data.themes);
  const ccliLicense = useLibrary((s) => s.data.settings.general.ccliLicense);
  const unsavedItems = useUnsaved((s) => s.items);
  const [filter, setFilter] = useState('');
  const list = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return presentations
      .filter((p) => !p.archived && (!f || p.title.toLowerCase().includes(f)))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [presentations, filter]);
  const current = presentations.find((p) => p.id === id);
  const slides = current ? flatSlides(current, { themes, ccliLicense }) : [];
  const sel = slides.find((s) => s.id === slideId) ?? slides[0];
  const currentHasUnsaved = Boolean(current && unsavedItems[`pres:${current.id}`]);
  const mainScrollRef = useResetScroll<HTMLDivElement>(`${id ?? ''}:${sel?.id ?? ''}`);
  return (
    <div className="split previews-view">
      <div className="side col" style={{ gap: 4 }}>
        <h4>Previews</h4>
        <input
          placeholder="Find a presentation"
          aria-label="Find a presentation"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          style={{ marginBottom: 8 }}
        />
        {list.map((p) => (
          <a
            key={p.id}
            href={`#/previews/${encodeURIComponent(p.id)}`}
            className={p.id === id ? 'active' : ''}
          >
            <span className="ellipsis grow">{p.title}</span>
            {Boolean(unsavedItems[`pres:${p.id}`]) && (
              <span
                className="unsaved-dot"
                role="img"
                title="Unsaved changes in the editor"
                aria-label="Unsaved changes in the editor"
              />
            )}
          </a>
        ))}
        {!list.length && (
          <span className="muted small">{filter.trim() ? 'Nothing found.' : 'No presentations yet.'}</span>
        )}
      </div>
      <div
        ref={mainScrollRef}
        className="col previews-main"
        style={{ minHeight: 0, overflow: 'auto', padding: 16, gap: 12 }}
      >
        {current ? (
          <>
            {currentHasUnsaved && (
              <div className="banner row" data-unsaved-preview-banner>
                Showing the last saved version.
              </div>
            )}
            <div className="row">
              <h3 style={{ margin: 0 }} className="grow ellipsis">
                {current.title}
              </h3>
              <button
                type="button"
                onClick={() =>
                  navigate({
                    name: 'edit',
                    id: current.id,
                    from: { name: 'previews', id: current.id, slideId: sel?.id },
                  })
                }
              >
                Open in editor
              </button>
            </div>
            <div className="preview-strip" role="toolbar" aria-label="Slides">
              {slides.map((s, i) => (
                <StripSlide key={s.id} p={current} slide={s} index={i} selected={s.id === sel?.id} />
              ))}
            </div>
            <LookPreviews presentation={current} slideId={sel?.id} />
          </>
        ) : (
          <div className="center muted">Choose a presentation to see its slides in every look.</div>
        )}
      </div>
    </div>
  );
}
