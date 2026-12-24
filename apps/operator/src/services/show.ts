import { showWindowUrl } from '@ordo/client';
import { newId } from '@ordo/domain';
import { windowFeatures } from '../lib/screens.ts';
import type { Controller } from './controller.ts';

/**
 * A show's page side (design/31): the audience window. It is not one of the venue's outputs: it has an id of its
 * own, no token and no hub socket, so opening it anywhere never closes a screen at the venue. The core hands it
 * the deck, every GO and the files over the port outputs already use (packages/client fallback.ts).
 */
let audience: { id: string; win: Window } | undefined;

/** Present a deck, from `slideId` or its start. Must run in a click: it opens a window. False: blocked. */
export function present(ctl: Controller, presentationId: string, slideId?: string): boolean {
  if (ctl.role !== 'edit') return false;
  closeAudience(ctl);
  const id = `show-${newId()}`;
  const url = showWindowUrl(id);
  const s = window.screen as Screen & { availLeft?: number; availTop?: number };
  const win = window.open(
    url,
    `ordo-out-${id}`,
    windowFeatures({
      label: 'This screen',
      left: s.availLeft ?? 0,
      top: s.availTop ?? 0,
      width: s.width,
      height: s.height,
      isPrimary: true,
    }),
  );
  if (!win) return false;
  audience = { id, win };
  ctl.core.attachWindow(id, win, new URL(url).origin);
  ctl.startShow(presentationId, slideId);
  return true;
}

/** End the show and close its window. */
export function endShow(ctl: Controller): void {
  ctl.endShow();
  closeAudience(ctl);
}

function closeAudience(ctl: Controller): void {
  if (!audience) return;
  ctl.core.detachWindow(audience.id);
  audience.win.close();
  audience = undefined;
}
