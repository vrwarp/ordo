import type { Page } from '@playwright/test';

/**
 * The touch-target audit (design/15 "Touch": every control is a 44 px target), shared by the iPad's editor
 * audit (e2e/ipad/touch-targets.spec.ts) and the compact layout's layout checks (e2e/phone/phonehelpers.ts
 * `layoutChecks`, design/28 §8 "Layout"). A control passes when its box is at least 44 px tall and 44 px
 * wide; a field inside a boxed label is reached by a tap anywhere on its label, so the label is measured.
 */
export type Miss = { where: string; what: string; w: number; h: number };

/** The controls the iPad audit measures. */
export const TARGET_SELECTOR =
  'button, select, a.btn, [role="tab"], [role="menuitem"], input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]):not([type="hidden"])';

/** The compact layout's controls: the iPad's, every link, every `role="button"` and every checkbox label. */
export const COMPACT_SELECTOR = `${TARGET_SELECTOR}, a[href], [role="button"], label.check`;

/**
 * The iPad audits' allowed exceptions, by CSS selector, with why (as e2e/ipad/touch-targets.spec.ts names them):
 * the picker's 32 px swatch grid, the gradient ramp's stop pins (drag handles; the stop bar is the touch way)
 * and a colour pill's 32 px chip (its hex field or summary is full-size).
 */
export const TABLET_EXCEPTIONS: readonly [selector: string, why: string][] = [
  ['.color-swatch-btn', 'colour swatch grid (32 px quick picks beside full-size fields)'],
  ['.grad-ramp-pin', 'gradient stop pins (drag handles; the stop bar is the touch way)'],
  [
    '.color-pill-chip',
    "a colour pill's chip (the owner's 32 px touch size; its hex field or summary is full-size)",
  ],
];

/**
 * The table's tools in the Object panel (design/15 "Table editing": a table's cell text, format, Cell fill and
 * Rows & columns, `TableTools.tsx`), the surface the iPad's table audit measures with every other control of
 * the editor (e2e/ipad/table-targets.spec.ts).
 */
export const TABLE_TOOLS = 'fieldset[aria-label="Table"]';

/**
 * Every visible control under `root` (a CSS selector; each match is a scope) smaller than 44x44, apart from
 * the `exceptions` (CSS selectors, each with its reason where the caller lists them).
 */
export async function auditTargets(
  page: Page,
  where: string,
  root: string,
  exceptions: readonly string[] = [],
  selector: string = TARGET_SELECTOR,
): Promise<Miss[]> {
  return page.evaluate(
    ({ where, root, except, sel }) => {
      const out: { where: string; what: string; w: number; h: number }[] = [];
      for (const scope of document.querySelectorAll(root))
        for (const el of scope.querySelectorAll<HTMLElement>(sel)) {
          if (except.some((x) => el.matches(x))) continue;
          if (el.id === 'ordo-text-editor') continue; // the canvas's text field, not a target
          // A field in a boxed label is reached by a tap anywhere on its label: the label is the target.
          const r = (el.tagName === 'INPUT' ? (el.closest('label') ?? el) : el).getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) continue;
          if (Math.round(r.height) >= 44 && Math.round(r.width) >= 44) continue;
          const what = `${el.tagName.toLowerCase()}.${String(el.className).split(' ').filter(Boolean).join('.')} "${(
            el.getAttribute('aria-label') ??
            el.textContent ??
            ''
          )
            .trim()
            .slice(0, 24)}"`;
          out.push({ where, what, w: Math.round(r.width), h: Math.round(r.height) });
        }
      return out;
    },
    { where, root, except: [...exceptions], sel: selector },
  );
}

/** Two targets closer than the minimum gap (design-editor-tools P6: 8 px between 44 px targets on a coarse pointer). */
export type GapMiss = { where: string; a: string; b: string; gap: number };

/** A target's box and name, as `targetBoxes` reads it. */
export type TargetBox = { what: string; x: number; y: number; w: number; h: number };

/**
 * The gap between two boxes: the empty space between their nearest edges, 0 when they touch or overlap. Boxes side
 * by side (overlapping rows) are as far apart as their horizontal gap, stacked ones (overlapping columns) as their
 * vertical gap, and diagonal neighbours as the larger of the two (a finger landing between them has that much room).
 */
export function boxGap(a: Omit<TargetBox, 'what'>, b: Omit<TargetBox, 'what'>): number {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
  return Math.max(dx, dy);
}

/**
 * Review finding ux-8: every pair of adjacent targets closer than `min` px (rounded to whole px). Adjacent means the
 * nearest neighbours a finger can miss into: pairs at most `reach` px apart (two 44 px targets 60 px apart are not
 * adjacent). Pure, for the iPad audits (`auditGaps`) and their unit test.
 */
export function gapMisses(where: string, boxes: readonly TargetBox[], min = 8, reach = 44): GapMiss[] {
  const out: GapMiss[] = [];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const gap = Math.round(boxGap(boxes[i]!, boxes[j]!) * 10) / 10;
      if (gap > reach) continue;
      if (Math.round(gap) < min) out.push({ where, a: boxes[i]!.what, b: boxes[j]!.what, gap });
    }
  return out;
}

/**
 * The visible targets under `root` as boxes (a field inside a boxed label is its label, as `auditTargets` measures),
 * leaving out the `exceptions`, targets inside another target and repeats of one box.
 */
export async function targetBoxes(
  page: Page,
  root: string,
  exceptions: readonly string[] = [],
  selector: string = TARGET_SELECTOR,
): Promise<TargetBox[]> {
  return page.evaluate(
    ({ root, except, sel }) => {
      const seen = new Set<Element>();
      const out: { what: string; x: number; y: number; w: number; h: number }[] = [];
      for (const scope of document.querySelectorAll(root))
        for (const el of scope.querySelectorAll<HTMLElement>(sel)) {
          if (except.some((x) => el.matches(x))) continue;
          const target = el.tagName === 'INPUT' ? (el.closest('label') ?? el) : el;
          if (seen.has(target)) continue;
          seen.add(target);
          const outer = target.parentElement?.closest(sel);
          if (outer && scope.contains(outer)) continue;
          const r = target.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) continue;
          const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24);
          out.push({
            what: `${el.tagName.toLowerCase()} "${name}"`,
            x: r.x,
            y: r.y,
            w: r.width,
            h: r.height,
          });
        }
      return out;
    },
    { root, except: [...exceptions], sel: selector },
  );
}

/** Every pair of adjacent targets under `root` closer than 8 px (P6), on the page as it is now. */
export async function auditGaps(
  page: Page,
  where: string,
  root: string,
  exceptions: readonly string[] = [],
  selector: string = TARGET_SELECTOR,
): Promise<GapMiss[]> {
  return gapMisses(where, await targetBoxes(page, root, exceptions, selector));
}
