import type { Slide } from '@ordo/domain';

/**
 * 0.16.0 SO-3: a slide's kept ProPresenter label and hot key in the editor's slide panel, read only (they come from
 * the import; the live grid shows the label, the hot key acts during a service with `HOTKEYS_ON`). Nothing for a slide
 * with neither, which is every slide without `PRO7_KEEP_ON`.
 */
export function SlideLabelField({ slide }: { slide: Pick<Slide, 'label' | 'hotKey'> }) {
  if (slide.label === undefined && slide.hotKey === undefined) return null;
  return (
    <div className="col" style={{ gap: 4 }}>
      {slide.label !== undefined && (
        <label className="field">
          <span>Label (from ProPresenter)</span>
          <input type="text" value={slide.label} readOnly data-slide-label />
        </label>
      )}
      {slide.hotKey !== undefined && (
        <span className="muted small" data-slide-hotkey>
          Hot key: <kbd>{slide.hotKey}</kbd>
        </span>
      )}
    </div>
  );
}
