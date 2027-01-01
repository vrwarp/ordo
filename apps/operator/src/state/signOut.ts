import { DEMO, demoWithoutHub } from '@ordo/client';
import { choiceDialog, confirmDialog } from '../components/Confirm.tsx';
import { deviceProfile } from '../lib/capabilities.ts';
import { thisIsPhone } from '../lib/layout.ts';
import { showsRunning } from './copies.ts';
import {
  journalClearAll,
  journalLeftBehind,
  journalOfSilentTabs,
  markBypassBeforeUnload,
  ownKey,
  pageNow,
  type StoredDraft,
} from './draftJournal.ts';
import { useLive } from './live.ts';
import { currentRole, hasAccounts, logout, runsShow, scopeNow, signOutForgets, thisApp } from './session.ts';
import { toast } from './toasts.ts';
import { flushDebouncedItems, type UnsavedItem, useUnsaved, visibleUnsavedItems } from './unsaved.ts';

/** This computer shows the service without the hub: signed out, the page cannot be opened before the hub is back. */
const RUNS_ALONE =
  'This computer is currently running the service without the hub. Sign out after the service ends, or once the hub is back.';
const PRESENTING = 'You are presenting. Signing out ends your show.';
/** What is asked while this page runs a service: the screens keep their slide, and nobody here can change it. */
const serviceText = (name: string | undefined): string =>
  `${name ? `“${name}”` : 'The service'} is live. The screens stay as they are, but nobody can change the slide from here until someone signs in again.`;
/** Whether this page runs the service that is live, as for a tab that closes (lib/leaveGuard.ts). */
const runsService = (): boolean =>
  thisApp() === 'booth' &&
  !DEMO &&
  useLive.getState().state.mode === 'live' &&
  currentRole() === 'operate' &&
  deviceProfile('operate') === 'full' &&
  !thisIsPhone();
/** In Booth whatever saves says why it could not, but not while it still waits. */
const SILENT = 'The hub does not answer, so you are still signed in. Your changes are kept on this computer.';
/** How long a hub that says nothing is waited for before the questions: what it did not take is asked about as unsaved. */
const HUB_MS = 3000;
const within = <T>(p: Promise<T>, ms: number): Promise<T | undefined> =>
  hasAccounts() ? Promise.race([p, new Promise<undefined>((r) => setTimeout(r, ms))]) : p;
/** What is not saved, once the autosaves that wait are done, or have had that long. */
async function unsavedAfter(ms: number): Promise<UnsavedItem[]> {
  const done = await within(flushDebouncedItems(), ms);
  const items = done === undefined ? Object.values(useUnsaved.getState().items) : visibleUnsavedItems();
  const kept = await Promise.all(items.map((it) => (it.waits ? within(it.waits(), ms) : false)));
  return items.filter((_, i) => !kept[i]);
}

/**
 * Guard explicit Sign out while this page runs a service, when a person's show runs, in whatever tab, and when unsaved
 * drafts exist: prompts "Save all & Sign out" / "Discard & Sign out" / "Cancel", clearing the IndexedDB draft journal on
 * Discard & Sign out so a shared device starts clean for the next volunteer. Both apps sign out through it (`logout`
 * alone asks nothing). `told`: the page has said what is lost already (views/auth/SignIn.tsx), and lies over every
 * question asked here.
 */
export async function guardedLogout(told = false): Promise<void> {
  const { authority, state } = useLive.getState();
  if (thisApp() === 'booth' && authority === 'fallback' && state.mode === 'live' && !demoWithoutHub()) {
    toast(RUNS_ALONE, 'warn', 8000);
    return;
  }
  if (told) return leave();
  if (
    runsService() &&
    !(await confirmDialog(
      'Sign out during the service?',
      serviceText(state.resolved?.playlist.name),
      'Sign out',
      true,
    ))
  )
    return;
  const items = await unsavedAfter(HUB_MS);
  const tabs = await otherTabs();
  // A show that a PIN began goes on without its sign-in, as ever.
  if (
    scopeNow() &&
    (runsShow() || tabs.show) &&
    !(await confirmDialog('Sign out', PRESENTING, 'Sign out', true))
  )
    return tabs.done();
  // What an earlier visit left goes with the rest of it, and nobody may have seen it.
  const left =
    items.length || tabs.labels.length || tabs.silent.length || signOutForgets()
      ? await leftEarlier(tabs.silent)
      : undefined;
  const labels = [
    ...items.map((it) => it.label),
    ...tabs.labels.map((l) => `${l} (in another tab)`),
    ...(left?.labels ?? []),
  ];
  if (labels.length > 0) {
    const choice = await choiceDialog<'save' | 'discard' | 'cancel'>({
      title: 'Unsaved changes',
      text: `You have unsaved changes:\n${labels.map((l) => `• ${l}`).join('\n')}\n\nSave them before signing out?`,
      cancelValue: 'cancel',
      choices: [
        { value: 'cancel', label: 'Cancel' },
        { value: 'discard', label: 'Discard and sign out', tone: 'danger' },
        { value: 'save', label: 'Save all and sign out', tone: 'primary', autoFocus: true },
      ],
    });
    if (choice === 'cancel') return tabs.done();
    if (choice === 'save') {
      // What is open here first: an older draft of the same deck may not fit into it before that.
      const here = await saveAll();
      const older = here === undefined ? await restored(left) : undefined;
      const failed = here ?? older ?? (await saveAll()) ?? (await tabs.save());
      if (failed !== undefined) {
        if (thisApp() === 'decks' || older !== undefined)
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
        // It is gone at once; what the hub has instead is of no use to a page that leaves.
        await within(Promise.resolve(it.discard()), DISCARD_MS);
      }
      await journalClearAll();
    }
  }
  tabs.done();
  await leave();
}
async function leave(): Promise<void> {
  markBypassBeforeUnload(true);
  await logout();
}

/** Drafts of earlier visits that this page has not brought back (state/draftRecovery.ts, loaded when there are any). */
type Left = { labels: string[]; restore: () => Promise<string | undefined> };
async function leftEarlier(silent: readonly StoredDraft[]): Promise<Left | undefined> {
  try {
    const stored = [...(await journalLeftBehind()).filter((d) => !ownKey(d)), ...silent];
    if (!stored.length) return undefined;
    const m = await import('./draftRecovery.ts');
    const looked = await within(
      m.draftsLeft(currentRole() === 'operate' ? 'operate' : 'edit', silent),
      HUB_MS,
    );
    const all = looked ? [...looked.drafts, ...looked.unsure] : stored;
    const from = (d: StoredDraft) =>
      silent.some((x) => x.entry.page === d.entry.page) ? 'in another tab' : 'from an earlier visit';
    return all.length
      ? {
          labels: all.map((d) => `${m.describeEntry(d.entry)} (${from(d)})`),
          restore: () => m.restoreDrafts(all),
        }
      : undefined;
  } catch {
    // Signing out must not hang on it.
    return undefined;
  }
}

/** Puts older drafts back here, to be saved with the rest; answers the label of the first that could not be. */
async function restored(left: Left | undefined): Promise<string | undefined> {
  if (!left) return undefined;
  const r = await within(
    left.restore().then((failed) => ({ failed })),
    SAVE_MS,
  );
  return r ? r.failed : left.labels[0];
}

/** Saves all that is unsaved here now; answers the label of the first that could not be. */
async function saveAll(): Promise<string | undefined> {
  for (const it of await unsavedAfter(HUB_MS)) {
    const saved = await within((it.keep ?? it.save)(), SAVE_MS);
    if (saved === undefined && thisApp() === 'booth') toast(SILENT, 'warn', 10_000);
    if (!saved) return it.label;
  }
  return undefined;
}

// ---- the other tabs ----

/**
 * Signing out takes the person's other tabs with it (state/session.ts `watchOtherTabs`), with what is typed there and the
 * show one of them runs. So they are asked too: what is not saved, to save it, and whether they present. A tab that sleeps
 * does not answer, and is not waited for. Under one address the other app is not asked.
 */
const channel = () => `ordo-sign-out${thisApp() === 'booth' ? '-booth' : ''}`;
/** This page: it does not answer itself. */
const TAB = Math.random().toString(36).slice(2);
const ANSWER_MS = 250;
const SAVE_MS = 8000;
const DISCARD_MS = 500;
type Msg =
  | { t: 'unsaved?' | 'save'; scope: string; from?: string }
  | { t: 'unsaved'; tab: string; page?: string; labels: string[]; show?: boolean }
  | { t: 'saved'; tab: string; failed?: string };
type OtherTabs = {
  labels: string[];
  /** What the journal has of tabs that did not answer in time. */
  silent: StoredDraft[];
  show: boolean;
  save: () => Promise<string | undefined>;
  done: () => void;
};

/** Booth's tabs stay as they are, under the sign-in, where its copies stay: on the booth computer, with a service. */
const tabsLeave = (): boolean =>
  thisApp() === 'decks' || (signOutForgets() && useLive.getState().state.mode !== 'live');

async function otherTabs(): Promise<OtherTabs> {
  if (!tabsLeave() || typeof BroadcastChannel === 'undefined')
    return { labels: [], silent: [], show: false, save: async () => undefined, done: () => undefined };
  const ch = new BroadcastChannel(channel());
  const scope = scopeNow();
  const unsaved = new Map<string, string[]>();
  const saved = new Map<string, string | undefined>();
  const answered = new Set<string>();
  let show = false;
  let heard = () => {};
  ch.onmessage = (e: MessageEvent<Msg>) => {
    const m = e.data;
    if (m.t === 'unsaved' && m.labels.length) unsaved.set(m.tab, m.labels);
    if (m.t === 'unsaved' && m.show) show = true;
    if (m.t === 'unsaved' && m.page) answered.add(m.page);
    if (m.t === 'saved') saved.set(m.tab, m.failed);
    heard();
  };
  ch.postMessage({ t: 'unsaved?', scope, from: TAB } satisfies Msg);
  await new Promise((r) => setTimeout(r, ANSWER_MS));
  return {
    labels: [...unsaved.values()].flat(),
    silent: await journalOfSilentTabs(answered).catch(() => []),
    // A tab too busy to answer in time still holds its show.
    show: show || (await showsRunning()).has(scope),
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
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const ch = new BroadcastChannel(channel());
  ch.onmessage = async (e: MessageEvent<Msg>) => {
    const m = e.data;
    if ((m.t !== 'unsaved?' && m.t !== 'save') || m.scope !== scopeNow() || m.from === TAB) return;
    if (m.t === 'save') {
      const failed = await saveAll().catch(() => 'A deck');
      ch.postMessage({ t: 'saved', tab: TAB, ...(failed === undefined ? {} : { failed }) } satisfies Msg);
      return;
    }
    // Before the tab that asks stops listening.
    const labels = (await unsavedAfter(ANSWER_MS / 2)).map((it) => it.label);
    ch.postMessage({ t: 'unsaved', tab: TAB, page: pageNow(), labels, show: runsShow() } satisfies Msg);
  };
  return () => ch.close();
}
