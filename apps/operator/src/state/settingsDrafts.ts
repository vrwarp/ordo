import type { Settings } from '@ordo/protocol';
import { create } from 'zustand';
import { same } from '../lib/jsonEqual.ts';
import { journalPut, journalRemove } from './draftJournal.ts';
import { saveSettings, useLibrary } from './library.ts';
import { errorText, toast } from './toasts.ts';
import { removeUnsaved, upsertUnsaved } from './unsaved.ts';

export type SettingsEntry<K extends keyof Settings = keyof Settings> = {
  key: K;
  base: Settings[K];
  draft: Settings[K];
  dirty: boolean;
  saving: boolean;
  page: string;
};

type SettingsDraftState = {
  entries: Partial<{ [K in keyof Settings]: SettingsEntry<K> }>;
};

export const useSettingsDraftStore = create<SettingsDraftState>(() => ({ entries: {} }));

const DEFAULT_PAGE: Record<keyof Settings, string> = {
  outputs: 'outputs',
  looks: 'looks',
  audio: 'audio',
  keymap: 'keys',
  surfaces: 'messages',
  general: 'general',
  phones: 'pins',
  motion: 'general',
};

/** The names the unsaved list uses for the settings pages. */
export const PAGE_LABELS: Record<string, string> = {
  outputs: 'Screens settings',
  looks: 'Looks settings',
  audio: 'Audio settings',
  keys: 'Keyboard settings',
  streamdeck: 'Stream Deck settings',
  midi: 'MIDI settings',
  messages: 'Stage messages settings',
  general: 'General settings',
  pins: 'PINs and phones settings',
};

type WithId = { id: string };

/**
 * The draft on top of what the hub holds now: a field the user changed keeps the change, every other field follows
 * the hub (a mute, a new default theme, a screen placed by Launch), so a later Save does not undo it. The lists of
 * screens and of looks go item by item, by id.
 */
export function rebaseDraft<T>(base: T, draft: T, remote: T): T {
  if (Array.isArray(draft)) {
    const byId = (list: T) => new Map((list as WithId[]).map((x) => [x.id, x]));
    const b = byId(base);
    const d = byId(draft);
    const r = byId(remote);
    const kept = (draft as WithId[]).map((x) => {
      const was = b.get(x.id);
      const now = r.get(x.id);
      return was && now ? rebaseDraft(was, x, now) : x;
    });
    return [...kept, ...(remote as WithId[]).filter((x) => !b.has(x.id) && !d.has(x.id))] as T;
  }
  const was = base as Record<string, unknown>;
  const now = remote as Record<string, unknown>;
  const out = { ...(draft as Record<string, unknown>) };
  for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (!same(was[k], out[k])) continue;
    if (now[k] === undefined) delete out[k];
    else out[k] = now[k];
  }
  return out as T;
}

function labelFor(key: keyof Settings, page: string): string {
  return PAGE_LABELS[page] ?? PAGE_LABELS[DEFAULT_PAGE[key]] ?? `${key} settings`;
}

function syncRegistry<K extends keyof Settings>(entry: SettingsEntry<K> | undefined, key: K): void {
  const regKey = `settings:${key}`;
  if (!entry?.dirty) {
    removeUnsaved(regKey);
    journalRemove(regKey);
    return;
  }
  const page = entry.page || DEFAULT_PAGE[key];
  upsertUnsaved({
    key: regKey,
    kind: 'settings',
    id: key,
    label: labelFor(key, page),
    route: { name: 'settings', page },
    settingsPage: page,
    saving: entry.saving,
    save: () => (key === 'looks' || key === 'outputs' ? saveScreensDraft() : saveSettingsDraft(key)),
    discard: () => revertSettingsDraft(key),
  });
  journalPut(regKey, {
    kind: 'settings',
    key,
    base: entry.base,
    draft: entry.draft,
    page,
    updatedAt: Date.now(),
  });
}

export function setSettingsDraft<K extends keyof Settings>(
  key: K,
  next: Settings[K] | ((prev: Settings[K]) => Settings[K]),
  page?: string,
): void {
  const remote = useLibrary.getState().data.settings[key];
  const prevEntry = useSettingsDraftStore.getState().entries[key] as SettingsEntry<K> | undefined;
  const base = prevEntry?.dirty ? prevEntry.base : remote;
  const currentDraft = prevEntry ? prevEntry.draft : remote;
  const draft = typeof next === 'function' ? (next as (p: Settings[K]) => Settings[K])(currentDraft) : next;
  const dirty = !same(draft, remote);
  const resolvedPage = page ?? prevEntry?.page ?? DEFAULT_PAGE[key];
  if (!dirty) {
    useSettingsDraftStore.setState((s) => {
      if (!(key in s.entries)) return s;
      const entries = { ...s.entries };
      delete entries[key];
      return { entries };
    });
    syncRegistry(undefined, key);
    return;
  }
  const entry: SettingsEntry<K> = {
    key,
    base,
    draft,
    dirty: true,
    saving: prevEntry?.saving ?? false,
    page: resolvedPage,
  };
  useSettingsDraftStore.setState((s) => ({
    entries: { ...s.entries, [key]: entry },
  }));
  syncRegistry(entry, key);
}

export async function saveSettingsDraft<K extends keyof Settings>(key: K, quiet = false): Promise<boolean> {
  const st = useSettingsDraftStore.getState().entries[key] as SettingsEntry<K> | undefined;
  const remote = useLibrary.getState().data.settings[key];
  const value = st?.draft ?? remote;
  const page = st?.page ?? DEFAULT_PAGE[key];
  const savingEntry: SettingsEntry<K> = {
    key,
    base: st?.base ?? remote,
    draft: value,
    dirty: true,
    saving: true,
    page,
  };
  useSettingsDraftStore.setState((s) => ({
    entries: { ...s.entries, [key]: savingEntry },
  }));
  if (st?.dirty) syncRegistry(savingEntry, key);

  try {
    await saveSettings(key, value);
    // Check if further edits happened while the PUT was in flight.
    const cur = useSettingsDraftStore.getState().entries[key] as SettingsEntry<K> | undefined;
    const latestRemote = useLibrary.getState().data.settings[key];
    if (cur && !same(cur.draft, value) && !same(cur.draft, latestRemote)) {
      const kept: SettingsEntry<K> = {
        ...cur,
        base: latestRemote,
        dirty: true,
        saving: false,
      };
      useSettingsDraftStore.setState((s) => ({ entries: { ...s.entries, [key]: kept } }));
      syncRegistry(kept, key);
    } else {
      useSettingsDraftStore.setState((s) => {
        const entries = { ...s.entries };
        delete entries[key];
        return { entries };
      });
      syncRegistry(undefined, key);
    }
    if (!quiet) toast('Saved', 'ok', 2000);
    return true;
  } catch (e) {
    const cur = useSettingsDraftStore.getState().entries[key] as SettingsEntry<K> | undefined;
    if (cur) {
      const failed: SettingsEntry<K> = { ...cur, saving: false };
      useSettingsDraftStore.setState((s) => ({ entries: { ...s.entries, [key]: failed } }));
      if (failed.dirty) syncRegistry(failed, key);
    }
    toast(`Could not save: ${errorText(e)}`, 'error');
    return false;
  }
}

/**
 * Save the looks and the screens. The hub checks the two lists against each other, so a new look goes before the
 * screen that uses it, and a deleted look goes after the screens that stopped using it.
 */
export async function saveScreensDraft(): Promise<boolean> {
  const dirty = (key: 'looks' | 'outputs') => Boolean(useSettingsDraftStore.getState().entries[key]?.dirty);
  if (!dirty('looks') && !dirty('outputs')) return true;
  if (dirty('looks') && dirty('outputs')) {
    const now = useLibrary.getState().data.settings;
    const looks = useSettingsDraftStore.getState().entries.looks!.draft;
    const kept = now.looks.filter(
      (l) => !looks.some((x) => x.id === l.id) && now.outputs.some((o) => o.lookId === l.id),
    );
    try {
      await saveSettings('looks', [...looks, ...kept]);
    } catch (e) {
      toast(`Could not save: ${errorText(e)}`, 'error');
      return false;
    }
  }
  if (dirty('outputs') && !(await saveSettingsDraft('outputs', true))) return false;
  if (dirty('looks') && !(await saveSettingsDraft('looks', true))) return false;
  toast('Saved', 'ok', 2000);
  return true;
}

/**
 * Save a few fields of one settings document at once: a switch outside its page's Save (mute, the MIDI switch, the
 * default theme). They go into an open draft of the document too, whatever it held for them.
 */
export async function saveSettingsFields<K extends keyof Settings>(
  key: K,
  patch: Partial<Settings[K]>,
): Promise<void> {
  await saveSettings(key, { ...useLibrary.getState().data.settings[key], ...patch });
  const entry = useSettingsDraftStore.getState().entries[key] as SettingsEntry<K> | undefined;
  if (entry?.dirty) setSettingsDraft(key, { ...entry.draft, ...patch }, entry.page);
}

export function revertSettingsDraft<K extends keyof Settings>(key: K): void {
  useSettingsDraftStore.setState((s) => {
    if (!(key in s.entries)) return s;
    const entries = { ...s.entries };
    delete entries[key];
    return { entries };
  });
  syncRegistry(undefined, key);
}

export function restoreSettingsDraftFromJournal<K extends keyof Settings>(
  key: K,
  base: Settings[K],
  draft: Settings[K],
  page?: string,
): void {
  const remote = useLibrary.getState().data.settings[key];
  const rebased = base === undefined ? draft : rebaseDraft(base, draft, remote);
  if (same(rebased, remote)) {
    journalRemove(`settings:${key}`);
    return;
  }
  const entry: SettingsEntry<K> = {
    key,
    base: remote,
    draft: rebased,
    dirty: true,
    saving: false,
    page: page ?? DEFAULT_PAGE[key],
  };
  useSettingsDraftStore.setState((s) => ({
    entries: { ...s.entries, [key]: entry },
  }));
  syncRegistry(entry, key);
}

export function resetSettingsDraftsForTests(): void {
  for (const k of Object.keys(useSettingsDraftStore.getState().entries) as (keyof Settings)[]) {
    removeUnsaved(`settings:${k}`);
    journalRemove(`settings:${k}`);
  }
  useSettingsDraftStore.setState({ entries: {} });
}

/**
 * Which Settings pages hold unsaved changes. Stage messages, Stream Deck and MIDI share the `surfaces` document;
 * a look is edited on both Looks and Screens, so both are marked.
 */
export function dirtySettingsPagesSnapshot(
  entries: SettingsDraftState['entries'] = useSettingsDraftStore.getState().entries,
  remote: Settings = useLibrary.getState().data.settings,
): Set<string> {
  const out = new Set<string>();
  for (const key of Object.keys(entries) as (keyof Settings)[]) {
    const e = entries[key];
    if (!e?.dirty) continue;
    if (key === 'surfaces') {
      const d = e.draft as Settings['surfaces'];
      const r = remote.surfaces;
      let matched = false;
      if (!same(d.messagePresets, r.messagePresets)) {
        out.add('messages');
        matched = true;
      }
      if (!same(d.streamDeckPages, r.streamDeckPages)) {
        out.add('streamdeck');
        matched = true;
      }
      const { messagePresets: _dm, streamDeckPages: _ds, ...dRest } = d;
      const { messagePresets: _rm, streamDeckPages: _rs, ...rRest } = r;
      if (!same(dRest, rRest)) {
        out.add('midi');
        matched = true;
      }
      if (!matched) out.add(e.page || 'messages');
    } else if (key === 'looks') {
      out.add('looks');
      out.add('outputs');
    } else {
      out.add(e.page || DEFAULT_PAGE[key]);
    }
  }
  return out;
}

// Open drafts follow what the hub holds: the same document saved elsewhere ends the draft, a change to other fields goes
// into it.
useLibrary.subscribe((st, prev) => {
  if (st.data.settings === prev.data.settings) return;
  const entries = useSettingsDraftStore.getState().entries;
  for (const key of Object.keys(entries) as (keyof Settings)[]) {
    const e = entries[key];
    if (!e?.dirty || e.saving) continue;
    const remote = st.data.settings[key];
    if (same(e.draft, remote)) {
      revertSettingsDraft(key);
      continue;
    }
    if (same(prev.data.settings[key], remote)) continue;
    const next = { ...e, base: remote, draft: rebaseDraft(e.base, e.draft, remote) } as SettingsEntry;
    if (same(next.draft, remote)) {
      revertSettingsDraft(key);
      continue;
    }
    useSettingsDraftStore.setState((s) => ({ entries: { ...s.entries, [key]: next } }));
    syncRegistry(next, key);
  }
});
