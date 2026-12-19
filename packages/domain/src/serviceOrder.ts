/**
 * 0.16.0 service order (roadmap 0.20, track SO): the switches of the service-order items, each a compile-time
 * constant read wherever its behaviour forks, never re-derived. All false = 0.15.0 exactly.
 */

/** SO-1: playlist header / divider items (add, rename, colour, move; never a cue). */
export const PLAYLIST_HEADERS_ON = false;

/** SO-2: per-item "show media" on looks whose media layer is hidden (prd/04 "Lower third: per-item option"). */
export const ITEM_MEDIA_ON = false;

/** SO-3: a ProPresenter import keeps slide labels, hot keys and group colours (and headers with PLAYLIST_HEADERS_ON). */
export const PRO7_KEEP_ON = false;

/** SO-3: hot keys of the live item's sections and slides act during a service (after the operator keymap). */
export const HOTKEYS_ON = false;

/** SO-4: stage screens draw a paragraph marked right-to-left (`paras[i].rtl`) as rtl instead of auto. */
export const STAGE_RTL_ON = false;

/** SO-5: look previews also draw the look's props layer (clock, countdown, logo, ...) at a sample instant. */
export const LOOK_PROPS_ON = false;

/**
 * SO-2: whether a look's media layer shows this cue's media full-frame: the layer is visible, or (with the switch)
 * the look allows an item's own choice (`layers.media.itemMedia`) and the item made it (`Cue.showMedia`).
 */
export function mediaShown(
  look: { layers: { media: { visible: boolean; itemMedia?: boolean } } },
  cue: { showMedia?: boolean } | undefined,
  on: boolean = ITEM_MEDIA_ON,
): boolean {
  return look.layers.media.visible || (on && look.layers.media.itemMedia === true && cue?.showMedia === true);
}
