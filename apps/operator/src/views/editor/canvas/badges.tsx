/** The play and padlock badges. */
import { unlockBackground, unlockObject } from '../actions.ts';
import type { LockBadge } from '../ops/userLock.ts';

/** The ▶ badge of an object that plays a video in its box (design/27 §7.4), in its bottom-left corner. */
export function drawPlayBadge(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = Math.max(8, Math.min(40, Math.min(w, h) * 0.12));
  const cx = Math.min(r * 1.4, w / 2);
  const cy = Math.max(h - r * 1.4, h / 2);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.35, cy - r * 0.5);
  ctx.lineTo(cx + r * 0.55, cy);
  ctx.lineTo(cx - r * 0.35, cy + r * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * The lock badge of a locked object (PowerPoint art, SmartArt, table grids: move, resize, delete and z-order
 * only; design/27 §7.4, §11), in its top-right corner, `size` slide px (a constant size on screen).
 */
export function drawLockBadge(ctx: CanvasRenderingContext2D, w: number, size: number): void {
  const s = size;
  const x = w - s * 1.15;
  const y = s * 0.15;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
  ctx.fillRect(x, y, s, s);
  // The padlock: a shackle over a body.
  ctx.strokeStyle = '#fcd34d';
  ctx.fillStyle = '#fcd34d';
  ctx.lineWidth = s * 0.1;
  ctx.beginPath();
  ctx.arc(x + s / 2, y + s * 0.42, s * 0.18, Math.PI, 0);
  ctx.stroke();
  ctx.fillRect(x + s * 0.24, y + s * 0.42, s * 0.52, s * 0.38);
  ctx.restore();
}

/** The padlock badge's size on screen (px), and its hit target's under a coarse pointer. */
export const USER_LOCK_BADGE_PX = 20;
export const USER_LOCK_BADGE_TOUCH_PX = 44;

/**
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): the padlock badge of a user-locked object, drawn on the handles (never
 * in the object's cache, unlike the amber `drawLockBadge` of imported art): a closed padlock for Lock, with a small
 * move-arrows mark for Lock position only. 20 screen px at the node's origin (the object's top-left corner).
 */
export function drawUserLockBadge(
  ctx: CanvasRenderingContext2D,
  b: Pick<LockBadge, 'lock'>,
  scale: number,
): void {
  const s = USER_LOCK_BADGE_PX / scale;
  ctx.save();
  ctx.fillStyle = 'rgba(17, 24, 39, 0.85)';
  ctx.beginPath();
  ctx.roundRect(0, 0, s, s, s * 0.25);
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = s * 0.09;
  // The shackle and the body.
  ctx.beginPath();
  ctx.arc(s * 0.5, s * 0.42, s * 0.17, Math.PI, 0);
  ctx.stroke();
  ctx.fillRect(s * 0.28, s * 0.42, s * 0.44, s * 0.36);
  if (b.lock === 'position') {
    // Move arrows: a small cross in the body.
    ctx.strokeStyle = 'rgba(17, 24, 39, 0.95)';
    ctx.lineWidth = s * 0.06;
    ctx.beginPath();
    ctx.moveTo(s * 0.34, s * 0.6);
    ctx.lineTo(s * 0.66, s * 0.6);
    ctx.moveTo(s * 0.5, s * 0.46);
    ctx.lineTo(s * 0.5, s * 0.74);
    ctx.stroke();
  }
  ctx.restore();
}

/** The accessible name of a badge's button. */
export function userLockBadgeName(b: Pick<LockBadge, 'lock' | 'background'>): string {
  if (b.background) return 'Unlock background';
  return b.lock === 'position' ? 'Unlock position' : 'Unlock';
}

/** A badge's hit target over the stage: a click or a tap unlocks the object (one undo step) and selects it. */
export function UserLockBadgeButton({
  b,
  scale,
  coarse,
  disabled,
  stage,
}: {
  b: LockBadge;
  scale: number;
  coarse: boolean;
  disabled: boolean;
  stage: { w: number; h: number };
}) {
  const hit = coarse ? USER_LOCK_BADGE_TOUCH_PX : USER_LOCK_BADGE_PX;
  const pad = (hit - USER_LOCK_BADGE_PX) / 2;
  const left = Math.max(0, Math.min(stage.w - hit, b.x * scale - pad));
  const top = Math.max(0, Math.min(stage.h - hit, b.y * scale - pad));
  return (
    <button
      type="button"
      className="ed-user-lock-badge"
      data-user-lock-badge={b.lock}
      aria-label={userLockBadgeName(b)}
      title="Locked: click to unlock"
      disabled={disabled}
      style={{
        position: 'absolute',
        left,
        top,
        width: hit,
        height: hit,
        padding: 0,
        border: 0,
        background: 'transparent',
        cursor: 'pointer',
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (b.background) unlockBackground();
        else unlockObject(b.id);
      }}
    />
  );
}
