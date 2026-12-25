import type { Box } from '@ordo/domain';

/**
 * The places on the slide that a text box jumps to, on the 1920 × 1080 slide: one list for the Object panel, the
 * slide canvas's menu, the theme editor and its canvas's menu.
 */
export const PLACEMENTS: readonly { id: string; label: string; desc: string; box: Box }[] = [
  {
    id: 'center',
    label: 'Center',
    desc: 'Main screen',
    box: { x: 120, y: 140, w: 1680, h: 800, rotation: 0 },
  },
  {
    id: 'lower-third',
    label: 'Lower third',
    desc: '2 lines',
    box: { x: 120, y: 720, w: 1680, h: 280, rotation: 0 },
  },
  {
    id: 'bottom',
    label: 'Tall lower third',
    desc: '3 lines',
    box: { x: 120, y: 640, w: 1680, h: 380, rotation: 0 },
  },
  {
    id: 'top',
    label: 'Top',
    desc: '2 lines',
    box: { x: 120, y: 80, w: 1680, h: 280, rotation: 0 },
  },
];

/** Whether the block `b` is (about) at `preset` (the active placement card). */
export function nearBox(b: Box | undefined, preset: Box): boolean {
  return (
    !!b &&
    Math.abs(b.x - preset.x) < 20 &&
    Math.abs(b.y - preset.y) < 20 &&
    Math.abs(b.w - preset.w) < 30 &&
    Math.abs(b.h - preset.h) < 30
  );
}
