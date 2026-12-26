import type { Box } from '@ordo/domain';

/**
 * Where the transformer's rotate handle goes: `angle` in degrees around the box (0 = above, Konva's
 * rotateAnchorAngle) and `offset` in screen px past the box's edge (Konva's rotateAnchorOffset; negative is
 * inside the box). The canvas (`areaW` x `areaH`, in `box`'s units: the slide and the work area around it) clips
 * what lies outside it, so a handle that would fall off it above the
 * box goes below, else to the right, else left; when no side has room (a box that fills it) it goes
 * inside the box, at the bottom first (the floating bar docks at the top).
 */
export function rotaterSpot(
  box: Box,
  scale: number,
  offset: number,
  areaW = 1920,
  areaH = 1080,
): { angle: number; offset: number } {
  // The handle lies on a ray from the box's centre, turned with the box: `d` px along it on screen.
  const margin = 16;
  const right = areaW * scale - margin;
  const bottom = areaH * scale - margin;
  const cx = (box.x + box.w / 2) * scale;
  const cy = (box.y + box.h / 2) * scale;
  const side = (angle: number) => {
    const rad = ((angle + (box.rotation ?? 0)) * Math.PI) / 180;
    return {
      ux: Math.sin(rad),
      uy: -Math.cos(rad),
      edge: ((angle % 180 === 0 ? box.h : box.w) / 2) * scale,
    };
  };
  const inArea = (x: number, y: number) =>
    x >= margin - 0.01 && x <= right + 0.01 && y >= margin - 0.01 && y <= bottom + 0.01;
  for (const angle of [0, 180, 90, 270]) {
    const { ux, uy, edge } = side(angle);
    const d = edge + offset;
    if (inArea(cx + ux * d, cy + uy * d)) return { angle, offset };
  }
  for (const angle of [180, 0, 90, 270]) {
    const { ux, uy, edge } = side(angle);
    // `offset` inside the box's edge, or inside the canvas's where the box runs past it: clear of the resize
    // anchor, which `shiftsIntoView` puts there.
    const leavesX = Math.abs(ux) < 1e-9 ? Infinity : ((ux > 0 ? areaW * scale : 0) - cx) / ux;
    const leavesY = Math.abs(uy) < 1e-9 ? Infinity : ((uy > 0 ? areaH * scale : 0) - cy) / uy;
    const d = Math.min(edge, leavesX, leavesY) - offset;
    // Too near the centre it could not turn the box steadily.
    if (d >= 24 && inArea(cx + ux * d, cy + uy * d)) return { angle, offset: d - edge };
  }
  return { angle: 0, offset };
}

/**
 * How far to draw each resize handle from its own point so that it lies whole on the canvas (`area`: the
 * slide and the work area around it; all in the same unit), which clips anything outside it: a handle past its
 * edge could not be seen or grabbed. Such a handle slides to `inset` from the edge. Where two would meet
 * within `gap` (a box mostly off the canvas), the one nearest its own point is moved and the other stays put.
 */
export function shiftsIntoView(
  points: readonly { x: number; y: number }[],
  area: { w: number; h: number },
  inset: number,
  gap: number,
): { x: number; y: number }[] {
  const shifts = points.map((p) => ({
    x: Math.min(Math.max(p.x, inset), area.w - inset) - p.x,
    y: Math.min(Math.max(p.y, inset), area.h - inset) - p.y,
  }));
  const far = (i: number) => Math.hypot(shifts[i]!.x, shifts[i]!.y);
  const placed: { x: number; y: number }[] = [];
  for (const i of points.map((_, k) => k).sort((a, b) => far(a) - far(b))) {
    const at = { x: points[i]!.x + shifts[i]!.x, y: points[i]!.y + shifts[i]!.y };
    if (far(i) > 0 && placed.some((q) => Math.hypot(q.x - at.x, q.y - at.y) < gap)) {
      shifts[i] = { x: 0, y: 0 };
    } else placed.push(at);
  }
  return shifts;
}

/**
 * Where the floating object tools go on a touch screen (top-left, in the canvas pane's px): just above or
 * just below the selected box (its rotated bounds, the transformer's anchors and the rotate handle kept
 * clear), centred on it and kept inside the pane; when neither fits (a box filling the slide), at the
 * pane's top or bottom edge, whichever is farther from the box's centre.
 */
export function objectToolsSpot(
  box: Box,
  scale: number,
  stage: { x: number; y: number },
  pane: { w: number; h: number },
  bar: { w: number; h: number },
  rotater: { angle: number; reach: number },
  gap = 10,
): { x: number; y: number } {
  const rad = ((box.rotation ?? 0) * Math.PI) / 180;
  const hh = (Math.abs(box.w * Math.sin(rad)) + Math.abs(box.h * Math.cos(rad))) / 2;
  const cx = stage.x + (box.x + box.w / 2) * scale;
  const cy = stage.y + (box.y + box.h / 2) * scale;
  let top = cy - hh * scale - 24;
  let bottom = cy + hh * scale + 24;
  // The rotate handle sits `reach` px out on one side (angle 0 above, 180 below: `rotaterSpot`; 0 when it is inside the box).
  if (rotater.angle === 0) top -= rotater.reach;
  if (rotater.angle === 180) bottom += rotater.reach;
  const x = Math.round(Math.min(Math.max(4, cx - bar.w / 2), Math.max(4, pane.w - bar.w - 4)));
  const above = top - gap - bar.h;
  if (above >= 4) return { x, y: Math.round(above) };
  const below = bottom + gap;
  if (below + bar.h <= pane.h - 4) return { x, y: Math.round(below) };
  return { x, y: cy > pane.h / 2 ? 4 : Math.round(Math.max(4, pane.h - bar.h - 4)) };
}

/**
 * Where the desktop/canvas-first contextual formatting bar goes (top-left, in `.canvasbox` px):
 * 1. Preferred: tethered directly above the selected box (and its Konva rotate handle when rotatable),
 *    horizontally centered on the box and clamped cleanly inside the stage/pane.
 * 2. Near-top compact/upper object (`above < 4` and rotated bottom <= 72% of slide height): tethered
 *    cleanly below the selected box (`8px` past its bottom resize anchors).
 * 3. Tall / full-slide frame (`above < 4` and spanning into the lower slide): docked cleanly inside the
 *    top edge of the frame (`max(8, boxTop + 14)`) so resize/rotate handles stay clear and the bar never
 *    floats disconnected at the bottom of the viewport (or `6px` in the top bezel during inline text edit).
 * `around`: px taken outside the box above and below it (a table's rails), which the bar keeps clear of.
 * `clearOf` (the selected cell of a table, in slide px) is never under a bar docked at the top: it goes to the
 * pane's bottom edge instead.
 */
export function floatingBarSpot(
  box: Box,
  scale: number,
  stage: { x: number; y: number; w?: number; h?: number },
  pane: { w: number; h: number },
  bar: { w: number; h: number },
  opts?: {
    hasRotateHandle?: boolean;
    /** Where the rotate handle is (`rotaterSpot`): 50 px above the box when left out. */
    rotater?: { angle: number; offset: number };
    avoidInsideTop?: boolean;
    clearOf?: Box;
    avoidTopRight?: { w: number; h: number };
    around?: { top: number; bottom: number };
  },
): { x: number; y: number } {
  const stageW = stage.w ?? 1920 * scale;
  const stageH = stage.h ?? 1080 * scale;
  const hasRotate = opts?.hasRotateHandle ?? true;
  const rotater = opts?.rotater ?? { angle: 0, offset: 50 };

  const rad = ((box.rotation ?? 0) * Math.PI) / 180;
  const hh = (Math.abs(box.w * Math.sin(rad)) + Math.abs(box.h * Math.cos(rad))) / 2;
  const cx = stage.x + (box.x + box.w / 2) * scale;
  const cy = stage.y + (box.y + box.h / 2) * scale;
  const boxTop = cy - hh * scale;
  const boxBottom = cy + hh * scale;

  // Desktop Konva resize anchors are 10x10 (5px overhang); the rotate handle sits where `rotater` says.
  const handleEdge = ((rotater.angle % 180 === 0 ? box.h : box.w) / 2) * scale;
  const handleY = cy - (handleEdge + rotater.offset) * Math.cos(rad + (rotater.angle * Math.PI) / 180);
  const edgeTop = boxTop - (opts?.around?.top ?? 6);
  const edgeBottom = boxBottom + (opts?.around?.bottom ?? 6);
  const anchorTop = hasRotate ? Math.min(edgeTop, handleY - 6) : edgeTop;
  const anchorBottom = hasRotate ? Math.max(edgeBottom, handleY + 6) : edgeBottom;

  // Determine vertical tier first so horizontal clamping can respect any open top-right floating panel.
  let y: number;
  const above = anchorTop - 6 - bar.h;
  const below = anchorBottom + 8;
  const relBottom = stageH > 0 ? (boxBottom - stage.y) / stageH : 1;
  if (above >= 2) {
    // 1. Tethered cleanly above the object & its rotate handle.
    y = Math.round(above);
  } else if (relBottom <= 0.72 && below + bar.h <= pane.h - 6) {
    // 2. Near-top compact/upper object: tether right below the object.
    y = Math.round(below);
  } else if (opts?.avoidInsideTop) {
    // 3a. Inline-editing a full-height text box: keep in the top bezel.
    y = 6;
    if (opts.clearOf) {
      const cellTop = stage.y + opts.clearOf.y * scale;
      const cellBottom = cellTop + opts.clearOf.h * scale;
      const low = pane.h - bar.h - 6;
      if (cellTop < y + bar.h + 4 && cellBottom <= low - 4) y = low;
    }
  } else {
    // 3b. Tall / full-slide frame: dock cleanly inside the top edge, clear of resize & rotate handles.
    // A box that runs past the pane has its top handles at the pane's edge (`shiftsIntoView`).
    let dockY = Math.round(Math.max(boxTop, 0) + 14);
    if (hasRotate && handleY >= dockY - 6 && handleY <= dockY + bar.h + 6) {
      dockY = Math.round(handleY + 10);
    }
    y = Math.min(dockY, Math.max(8, pane.h - bar.h - 8));
  }

  // Horizontal position: centered on the object, clamped inside stage/pane and clear of any top-right dialog.
  const minX = stageW >= bar.w + 16 ? Math.max(8, stage.x + 8) : 8;
  let maxX =
    stageW >= bar.w + 16
      ? Math.max(minX, Math.min(pane.w - bar.w - 8, stage.x + stageW - bar.w - 8))
      : Math.max(8, pane.w - bar.w - 8);
  if (opts?.avoidTopRight && y < opts.avoidTopRight.h) {
    maxX = Math.max(minX, Math.min(maxX, pane.w - opts.avoidTopRight.w - bar.w - 12));
  }
  const x = Math.round(Math.min(Math.max(minX, cx - bar.w / 2), maxX));
  // Whatever the tier, the bar stays in the pane (an object dragged partly off the slide, a pane shorter
  // than the bar's rows): `bar` is its measured size, which styles.css caps at the pane's width less 16 px.
  y = Math.round(Math.min(Math.max(2, y), Math.max(2, pane.h - bar.h - 2)));

  return { x, y };
}
