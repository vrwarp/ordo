import type { Settings, SettingsKey } from '@ordo/protocol';
import { useCallback } from 'react';
import { useLibrary } from '../../state/library.ts';
import {
  dirtySettingsPagesSnapshot,
  revertSettingsDraft,
  type SettingsEntry,
  saveScreensDraft,
  saveSettingsDraft,
  setSettingsDraft,
  useSettingsDraftStore,
} from '../../state/settingsDrafts.ts';
import { screensProblem } from './lookParts.ts';
import { SettingsHistory } from './SettingsHistory.tsx';

/**
 * Draft of one settings document with explicit Save / Revert, backed by `settingsDrafts` so switching
 * between Settings sub-tabs or top-nav routes preserves pending edits. Follows remote changes when clean.
 */
export function useSettingsDraft<K extends keyof Settings>(key: K, page?: string) {
  const remote = useLibrary((s) => s.data.settings[key]);
  const entry = useSettingsDraftStore((s) => s.entries[key] as SettingsEntry<K> | undefined);
  const draft = entry?.dirty ? entry.draft : remote;
  const dirty = Boolean(entry?.dirty);
  const saving = Boolean(entry?.saving);
  const setDraft = useCallback(
    (v: Settings[K] | ((prev: Settings[K]) => Settings[K])) => setSettingsDraft(key, v, page),
    [key, page],
  );
  const save = useCallback(() => saveSettingsDraft(key), [key]);
  const revert = useCallback(() => revertSettingsDraft(key), [key]);
  return { draft, setDraft, save, revert, saving, dirty };
}

/**
 * The screens and their looks, for the Screens and Looks pages: the hub checks the two against each other, so one
 * Save and one Revert act on both.
 */
export function useScreensDraft(page: 'outputs' | 'looks') {
  const outputs = useSettingsDraft('outputs', page);
  const looks = useSettingsDraft('looks', page);
  const revert = () => {
    outputs.revert();
    looks.revert();
  };
  return {
    outputs,
    looks,
    bar: {
      dirty: looks.dirty || (page === 'outputs' && outputs.dirty),
      saving: outputs.saving || looks.saving,
      also:
        page === 'looks' ? (outputs.dirty ? ['Screens'] : undefined) : looks.dirty ? ['Looks'] : undefined,
      problem: screensProblem(outputs.draft, looks.draft),
      onSave: () => void saveScreensDraft(),
      onRevert: revert,
    },
  };
}

/** The other pages of the `surfaces` document with unsaved edits: Save and Revert on one page act on all three. */
export function useOtherSurfacePages(page: 'messages' | 'streamdeck' | 'midi'): string[] {
  const entries = useSettingsDraftStore((s) => s.entries);
  const remote = useLibrary((s) => s.data.settings);
  const dirty = dirtySettingsPagesSnapshot(entries, remote);
  return (
    [
      ['messages', 'Stage messages'],
      ['streamdeck', 'Stream Deck'],
      ['midi', 'MIDI'],
    ] as const
  )
    .filter(([k]) => k !== page && dirty.has(k))
    .map(([, label]) => label);
}

/** Save and Revert at the foot of a settings page; always there, and pressable once something changed. */
export function SaveBar(props: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onRevert: () => void;
  /** Other pages these two buttons also act on. */
  also?: string[];
  /** Why the page cannot be saved as it stands. */
  problem?: string;
  /** The document this page shows. */
  of: SettingsKey;
}) {
  const { dirty, saving, problem } = props;
  const also = dirty && props.also?.length ? ` (also on ${props.also.join(' and ')})` : '';
  return (
    <div className="studio-savebar">
      <span className="row" style={{ gap: 6, fontSize: 12.5, color: 'var(--fg2)' }} role="status">
        {dirty && <span className="dot sm amber" aria-hidden="true" />}
        {dirty ? (problem ?? `Unsaved changes${also}`) : 'No changes'}
      </span>
      <span className="spacer" />
      <SettingsHistory of={props.of} />
      <button type="button" className="small ghost" disabled={!dirty || saving} onClick={props.onRevert}>
        Revert
      </button>
      <button
        type="button"
        className="primary small"
        style={{ minWidth: 72 }}
        disabled={!dirty || saving || !!problem}
        title={problem}
        onClick={props.onSave}
      >
        {saving ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}
