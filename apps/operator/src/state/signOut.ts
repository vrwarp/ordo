import { demoWithoutHub } from '@ordo/client';
import { choiceDialog } from '../components/Confirm.tsx';
import { journalClearAll, journalLeftBehind, markBypassBeforeUnload, ownKey } from './draftJournal.ts';
import { useLive } from './live.ts';
import { currentRole, logout, scopeNow, signOutForgets, thisApp } from './session.ts';
import { toast } from './toasts.ts';
import { flushDebouncedItems, type UnsavedItem, visibleUnsavedItems } from './unsaved.ts';

/** This computer shows the service without the hub: signed out, the page cannot be opened before the hub is back. */
const RUNS_ALONE =
  'This computer runs the service without the hub now. Sign out when the service has ended, or when the hub is back.';

/**
 * Guard explicit Sign out when unsaved drafts exist: prompts "Save all & Sign out" / "Discard & Sign out" / "Cancel",
 * clearing the IndexedDB draft journal on Discard & Sign out so a shared device starts clean for the next volunteer.
 * Both apps sign out through it (`logout` alone asks nothing).
 */
export async function guardedLogout(): Promise<void> {
  const { authority, state } = useLive.getState();
  if (thisApp() === 'booth' && authority === 'fallback' && state.mode === 'live' && !demoWithoutHub()) {
    toast(RUNS_ALONE, 'warn', 8000);
    return;
  }
  await flushDebouncedItems();
  const items = visibleUnsavedItems();
  const tabs = await otherTabs();
  // What an earlier visit left goes with the rest of it, and nobody may have seen it.
  const left = items.length || tabs.labels.length || signOutForgets() ? await leftEarlier() : undefined;
  const labels = [
    ...items.map((it) => it.label),
    ...tabs.labels.map((l) => `${l} (in another tab)`),
    ...(left?.labels ?? []).map((l) => `${l} (from an earlier visit)`),
  ];
  if (labels.length > 0) {
    const choice = await choiceDialog<'save' | 'discard' | 'cancel'>({
      title: 'Unsaved changes',
      text: `You have unsaved changes:\n${labels.map((l) => `• ${l}`).join('\n')}\n\nSave them before signing out?`,
      cancelValue: 'cancel',
      choices: [
        { value: 'cancel', label: 'Cancel' },
        { value: 'discard', label: 'Discard & Sign out', tone: 'danger' },
        { value: 'save', label: 'Save all & Sign out', tone: 'primary', autoFocus: true },
      ],
    });
    if (choice === 'cancel') return tabs.done();
    if (choice === 'save') {
      // Restored first, so that it is saved with the rest.
      const failed = (await left?.restore()) ?? (await saveAll(visibleUnsavedItems())) ?? (await tabs.save());
      if (failed !== undefined) {
        if (thisApp() === 'decks')
          toast(
            `“${failed}” is not saved yet, so you are still signed in. Your changes are kept on this computer.`,
            'warn',
            10_000,
          );
        return tabs.done();
      }
      await journalClearAll();
    } else {
      for (const it of items) {
        await it.discard();
      }
      await journalClearAll();
    }
  }
  tabs.done();
  markBypassBeforeUnload(true);
  await logout();
}

/** Drafts of earlier visits that this page has not brought back (state/draftRecovery.ts, loaded when there are any). */
async function leftEarlier(): Promise<
  { labels: string[]; restore: () => Promise<string | undefined> } | undefined
> {
  try {
    if (!(await journalLeftBehind()).some((d) => !ownKey(d))) return undefined;
    const m = await import('./draftRecovery.ts');
    const { drafts, unsure } = await m.draftsLeft(currentRole() === 'operate' ? 'operate' : 'edit');
    const all = [...drafts, ...unsure];
    return all.length
      ? { labels: all.map((d) => m.describeEntry(d.entry)), restore: () => m.restoreDrafts(all) }
      : undefined;
  } catch {
    // Signing out must not hang on it.
    return undefined;
  }
}

/** The label of the first one that could not be saved. */
async function saveAll(items: readonly UnsavedItem[]): Promise<string | undefined> {
  for (const it of items) if (!(await (it.keep ?? it.save)())) return it.label;
  return undefined;
}

// ---- the other tabs ----

/**
 * Signing out of Decks takes the person's other tabs with it (state/session.ts `watchOtherTabs`), with what is typed
 * there. So they are asked too: what is not saved, and to save it. A tab that sleeps does not answer, and is not waited for.
 */
const CHANNEL = 'ordo-sign-out';
/** This page: it does not answer itself. */
const TAB = Math.random().toString(36).slice(2);
const ANSWER_MS = 250;
const SAVE_MS = 8000;
type Msg =
  | { t: 'unsaved?' | 'save'; scope: string; from?: string }
  | { t: 'unsaved'; tab: string; labels: string[] }
  | { t: 'saved'; tab: string; failed?: string };
type OtherTabs = { labels: string[]; save: () => Promise<string | undefined>; done: () => void };

const isChannel = (): boolean => thisApp() === 'decks' && typeof BroadcastChannel !== 'undefined';

async function otherTabs(): Promise<OtherTabs> {
  if (!isChannel()) return { labels: [], save: async () => undefined, done: () => undefined };
  const ch = new BroadcastChannel(CHANNEL);
  const scope = scopeNow();
  const unsaved = new Map<string, string[]>();
  const saved = new Map<string, string | undefined>();
  let heard = () => {};
  ch.onmessage = (e: MessageEvent<Msg>) => {
    const m = e.data;
    if (m.t === 'unsaved' && m.labels.length) unsaved.set(m.tab, m.labels);
    if (m.t === 'saved') saved.set(m.tab, m.failed);
    heard();
  };
  ch.postMessage({ t: 'unsaved?', scope, from: TAB } satisfies Msg);
  await new Promise((r) => setTimeout(r, ANSWER_MS));
  return {
    labels: [...unsaved.values()].flat(),
    save: async () => {
      if (!unsaved.size) return undefined;
      ch.postMessage({ t: 'save', scope, from: TAB } satisfies Msg);
      const all = new Promise<void>((r) => {
        heard = () => {
          if ([...unsaved.keys()].every((k) => saved.has(k))) r();
        };
      });
      await Promise.race([all, new Promise((r) => setTimeout(r, SAVE_MS))]);
      for (const [tab, labels] of unsaved) {
        const failed = saved.has(tab) ? saved.get(tab) : labels[0];
        if (failed !== undefined) return failed;
      }
      return undefined;
    },
    done: () => ch.close(),
  };
}

/** Answers another tab of the same person that signs out. Returns the end of it. */
export function saveForOthers(): () => void {
  if (!isChannel()) return () => undefined;
  const ch = new BroadcastChannel(CHANNEL);
  ch.onmessage = async (e: MessageEvent<Msg>) => {
    const m = e.data;
    if ((m.t !== 'unsaved?' && m.t !== 'save') || m.scope !== scopeNow() || m.from === TAB) return;
    if (m.t === 'save') {
      const failed = await saveAll(visibleUnsavedItems()).catch(() => 'A deck');
      ch.postMessage({ t: 'saved', tab: TAB, ...(failed === undefined ? {} : { failed }) } satisfies Msg);
      return;
    }
    await flushDebouncedItems().catch(() => false);
    const labels = visibleUnsavedItems().map((it) => it.label);
    ch.postMessage({ t: 'unsaved', tab: TAB, labels } satisfies Msg);
  };
  return () => ch.close();
}
