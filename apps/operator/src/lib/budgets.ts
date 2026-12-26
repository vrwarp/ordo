import type { BudgetLimit, BudgetRow } from '@ordo/client';

/**
 * Error budgets of the operator (design/25): a failure counted in a sliding window; once a budget is
 * exceeded the subsystem stops retrying where it can and the top bar turns red with exactly one action.
 * The printed checklist lists the same states and actions (lib/checklist.ts).
 */
export type BudgetKind = 'socket' | 'rejected' | 'workerRestart' | 'fallback' | 'cacheFill' | 'surface';

/** Counted in the core worker. */
export const CORE_BUDGETS: Record<string, BudgetLimit> = {
  socket: { max: 3, windowMs: 60_000 },
  rejected: { max: 5, windowMs: 60_000 },
  fallback: { max: 2, windowMs: 10 * 60_000 },
  cacheFill: { max: 2, windowMs: 10 * 60_000 },
};

/** Counted on the main thread (the core worker cannot count its own deaths; HID and MIDI live on main). */
export const MAIN_BUDGETS: Record<string, BudgetLimit> = {
  workerRestart: { max: 2, windowMs: 60_000 },
  surface: { max: 5, windowMs: 60_000 },
};

export type BudgetAction =
  | 'reconnectHub'
  | 'resync'
  | 'reload'
  | 'diagnostics'
  | 'retryCache'
  | 'reconnectDeck';

export type BudgetInfo = {
  /** What the volunteer sees in the top bar. */
  label: string;
  /** The one button. */
  actionLabel: string;
  action: BudgetAction;
  /** The checklist line: what it means and what to do. */
  checklist: string;
};

export const BUDGET_INFO: Record<BudgetKind, BudgetInfo> = {
  socket: {
    label: 'Hub connection keeps dropping',
    actionLabel: 'Reconnect',
    action: 'reconnectHub',
    checklist:
      'Red “Hub connection keeps dropping”: press Reconnect. If it comes back, check the network cables on this computer and the hub after the service.',
  },
  rejected: {
    label: 'The hub did not accept several actions',
    actionLabel: 'Reload from the hub',
    action: 'resync',
    checklist:
      'Red “The hub did not accept several actions”: press Reload from the hub. This page syncs with what’s live on the hub and continues.',
  },
  workerRestart: {
    label: 'This page restarted itself several times',
    actionLabel: 'Reload page',
    action: 'reload',
    checklist:
      'Red “This page restarted itself several times”: press Reload page. The screens keep showing the current slide while it reloads.',
  },
  fallback: {
    label: 'The hub was lost several times',
    actionLabel: 'Diagnostics',
    action: 'diagnostics',
    checklist:
      'Red “The hub was lost several times”: keep going (this computer runs the service). Press Diagnostics and download the log for the tech team.',
  },
  cacheFill: {
    label: 'Some files for this service didn’t download to this computer',
    actionLabel: 'Try again',
    action: 'retryCache',
    checklist:
      'Red “Some files for this service didn’t download to this computer”: press Try again. Without them, this computer can’t play those files if the hub disconnects.',
  },
  surface: {
    label: 'Stream Deck or MIDI errors',
    actionLabel: 'Reconnect Stream Deck',
    action: 'reconnectDeck',
    checklist:
      'Red “Stream Deck or MIDI errors”: press Reconnect Stream Deck (unplug and reconnect the USB cable first if it stays dark). The keyboard keeps working.',
  },
};

/** Red state when the core worker could not be restarted within its budget. */
export const CORE_GAVE_UP: BudgetInfo = {
  label: 'This page stopped working',
  actionLabel: 'Reload page',
  action: 'reload',
  checklist:
    'Red “This page stopped working”: press Reload page. If it happens again, use the Stream Deck and tell the tech team.',
};

/** The first red state to show in the top bar, if any. */
export function firstRed(rows: BudgetRow[]): { kind: BudgetKind; info: BudgetInfo; row: BudgetRow } | null {
  for (const r of rows) {
    if (!r.exceeded) continue;
    const info = BUDGET_INFO[r.kind as BudgetKind];
    if (info) return { kind: r.kind as BudgetKind, info, row: r };
  }
  return null;
}
