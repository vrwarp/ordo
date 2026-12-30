import { visibleCentre } from '../insertPlace.ts';

/** Track I: the centre of the part of the slide in view on the canvas (zoom and scroll aware, §2.5). */
export function visibleInsertAt(): { cx: number; cy: number } {
  const box = typeof document === 'undefined' ? null : document.querySelector('.canvasbox');
  const stage = box?.firstElementChild;
  if (!box || !stage) return { cx: 960, cy: 540 };
  return visibleCentre(stage.getBoundingClientRect(), box.getBoundingClientRect());
}

/**
 * Track I (§2.5, P4): after an insert on a coarse pointer the docked Object panel shows the new object; scroll it
 * to the kind's first section and put the focus on its first tile or button (never a field: no keyboard pops up).
 */
export function focusSectionSoon(section: string, triesLeft = FOCUS_TRIES): void {
  if (typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-ed-section="${section}"]`);
      const f =
        el?.querySelector<HTMLElement>('.preset-tile:not([disabled])') ??
        el?.querySelector<HTMLElement>('button:not([disabled])');
      // ed1: a section drawn by a part that loads on first use (editorParts.tsx), or in a group just opened, has
      // nothing to focus for a few frames: try again (a bounded number of times).
      if (!el || !f) {
        if (triesLeft > 0) focusSectionSoon(section, triesLeft - 1);
        else el?.firstElementChild?.scrollIntoView({ block: 'start' });
        return;
      }
      (el.firstElementChild ?? el).scrollIntoView({ block: 'start' });
      f.focus({ preventScroll: true });
    }),
  );
}
/** How many times (two frames each) the post-insert focus looks for its section's first control: about 2 s. */
const FOCUS_TRIES = 60;
