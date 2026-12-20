import { GLOW_AROUND_OUTLINE_ON } from '@ordo/domain/fx016.ts';

/*
 * Judge-40 theme B (`GLOW_AROUND_OUTLINE_ON`, default on): whether the glow pass casts the outlined letter (paint.ts
 * `paintEffects`) and the reach estimates hold the glow around the outline (sprite.ts `richTextReach`, scene.ts
 * `objectBounds`). The compile-time constant is the default; tests and the fx-combos harness inject the other value with
 * `setGlowAroundOutline` (never editing the constant), and restore it after.
 */

let on = GLOW_AROUND_OUTLINE_ON;

/** Whether the glow pass casts the outlined letter in this realm. */
export function glowAroundOutline(): boolean {
  return on;
}

/** Inject the switch (tests, the fx-combos harness); returns the restore of the value before. */
export function setGlowAroundOutline(value: boolean): () => void {
  const before = on;
  on = value;
  return () => {
    on = before;
  };
}
