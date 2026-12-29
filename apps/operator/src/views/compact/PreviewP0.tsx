import { type TouchEvent, useMemo, useRef } from 'react';
import { NoteText } from '../../components/NoteText.tsx';
import { t } from '../../i18n/index.ts';
import { flatSlides } from '../../lib/lookPreviews.ts';
import { useLibrary } from '../../state/library.ts';
import { navigate } from '../../useRoute.ts';
import { LookPreviews } from '../editor/LookPreviews.tsx';
import { Icon } from './icons.tsx';

/**
 * A presentation's slides on every screen, one slide at a time (design/28 §2.2):
 * Previous and Next live in the bottom thumb zone (plus horizontal swipe gestures) so
 * single-handed stepping works comfortably while all screen looks stay stacked cleanly above.
 */
export function PreviewP0({ id, slideId }: { id?: string; slideId?: string }) {
  const presentation = useLibrary((s) => s.data.presentations.find((p) => p.id === id));
  const slides = useMemo(() => (presentation ? flatSlides(presentation) : []), [presentation]);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  if (!presentation)
    return (
      <div className="compact-body">
        <p className="compact-empty">{t('preview.missing')}</p>
      </div>
    );
  if (!slides.length)
    return (
      <div className="compact-body">
        <p className="compact-empty">{t('preview.noSlides')}</p>
      </div>
    );
  const found = slides.findIndex((s) => s.id === slideId);
  const index = Math.max(found, 0);
  const activeSlide = slides[index]!;
  const speakerNotes = activeSlide.notes?.trim() ?? '';
  const step = (d: number) => {
    const next = slides[index + d];
    if (next) navigate({ name: 'previews', id: presentation.id, slideId: next.id }, { replace: true });
  };
  const onTouchStart = (e: TouchEvent) => {
    const pt = e.touches[0];
    if (pt) touchStart.current = { x: pt.clientX, y: pt.clientY };
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = touchStart.current;
    touchStart.current = null;
    const pt = e.changedTouches[0];
    if (!start || !pt) return;
    const dx = pt.clientX - start.x;
    const dy = pt.clientY - start.y;
    if (Math.abs(dx) >= 56 && Math.abs(dy) < 48) {
      step(dx < 0 ? 1 : -1);
    }
  };
  return (
    <div
      className="compact-body compact-preview"
      data-compact-preview
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {speakerNotes && (
        <section className="compact-notes-card" data-compact-notes aria-label={t('preview.notes')}>
          <div className="compact-notes-head">{t('preview.notes')}</div>
          <div className="compact-notes-body" dir="auto">
            <NoteText notes={speakerNotes} highlights />
          </div>
        </section>
      )}
      <LookPreviews presentation={presentation} slideId={activeSlide.id} />
      <div className="compact-thumbbar compact-stepper" data-preview-thumbbar>
        <button type="button" className="compact-step" onClick={() => step(-1)} disabled={index === 0}>
          <Icon name="previous" />
          <span>{t('preview.previous')}</span>
        </button>
        <span className="compact-position" aria-live="polite" data-slide-position>
          {t('preview.position', { n: index + 1, total: slides.length })}
        </span>
        <button
          type="button"
          className="compact-step"
          onClick={() => step(1)}
          disabled={index === slides.length - 1}
        >
          <span>{t('preview.next')}</span>
          <Icon name="next" />
        </button>
      </div>
    </div>
  );
}
