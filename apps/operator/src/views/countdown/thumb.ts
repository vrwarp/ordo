import { ALL_COUNTDOWNS } from '@ordo/renderer/countdown/list.ts';
import sheet from '../../assets/countdown-timers.webp';
import { cell } from '../../lib/sheetCell.ts';

/** The style of a box that shows countdown `id` (`pnpm --filter @ordo/renderer thumbs:countdown`). */
export function countdownThumb(id: string) {
  const at = ALL_COUNTDOWNS.findIndex((c) => c.id === id);
  return at < 0
    ? { background: '#000' }
    : cell({ url: sheet, perRow: 5, width: 256, height: 144, count: ALL_COUNTDOWNS.length }, at);
}
