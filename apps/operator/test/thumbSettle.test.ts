/**
 * §4.10 (d2-UX): the editor slide list does not ask the thumbnail worker for a new picture every frame of an edit
 * (a slider dragged, a chart grid typed in). With a thumbnail shown, `useThumb` waits `settleMs` after the slide's
 * last change (each change restarts the wait); the first thumbnail is drawn at once; other lists (no `settleMs`)
 * draw at once as before.
 */
import { describe, expect, it } from 'vitest';
import { thumbDelay } from '../src/services/thumbs.ts';
import { SLIDE_THUMB_SETTLE_MS } from '../src/views/editor/SlidesPanel.tsx';

describe('thumbnail redraw after an edit rests', () => {
  it('waits settleMs only while a thumbnail is shown', () => {
    expect(thumbDelay(true, SLIDE_THUMB_SETTLE_MS)).toBe(SLIDE_THUMB_SETTLE_MS);
    expect(thumbDelay(false, SLIDE_THUMB_SETTLE_MS)).toBe(0);
    expect(thumbDelay(true, undefined)).toBe(0);
    expect(thumbDelay(true, Number.NaN)).toBe(0);
    expect(thumbDelay(true, -5)).toBe(0);
  });
  it('the slide list waits a fraction of a second', () => {
    expect(SLIDE_THUMB_SETTLE_MS).toBeGreaterThanOrEqual(100);
    expect(SLIDE_THUMB_SETTLE_MS).toBeLessThanOrEqual(500);
  });
});
