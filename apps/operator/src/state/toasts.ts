import { NO_ANSWER } from '@ordo/client';
import { create } from 'zustand';

export type Toast = {
  id: number;
  kind: 'info' | 'warn' | 'error' | 'ok';
  text: string;
  sticky?: boolean;
  act?: ToastAct;
};
/** One button in the message, such as Undo: the message goes when it is pressed. */
export type ToastAct = { label: string; run: () => void };

export const useToasts = create<{ list: Toast[]; place?: HTMLElement }>(() => ({ list: [] }));

/** A page's own place for the notices (a ref of it): the Live page keeps them off what is pressed in a service. */
export function toastPlace(el: HTMLElement | null): void {
  useToasts.setState({ place: el ?? undefined });
}

let n = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', ms = 5000, act?: ToastAct): number {
  const id = ++n;
  useToasts.setState((s) => ({
    // One way back at a time, the last: messages that stay longer would pile up.
    list: [
      ...s.list.filter((t) => !act || !t.act).slice(-4),
      { id, kind, text, sticky: ms <= 0, ...(act ? { act } : {}) },
    ],
  }));
  if (ms > 0) setTimeout(() => dismissToast(id), ms);
  return id;
}

export function dismissToast(id: number): void {
  useToasts.setState((s) => ({ list: s.list.filter((t) => t.id !== id) }));
}

export function errorText(e: unknown): string {
  // What `fetch` throws when nothing answered, as Chrome, Safari and Firefox word it.
  if (e instanceof TypeError && /^(Failed to fetch|Load failed|NetworkError)/.test(e.message))
    return NO_ANSWER;
  if (e instanceof Error) return e.message;
  return String(e);
}

/** The same, where a request that never reached the hub would be told in the browser's own words ("Failed to fetch"). */
export function whyNot(e: unknown): string {
  return e instanceof TypeError ? 'The hub does not answer. Try again in a moment.' : errorText(e);
}
