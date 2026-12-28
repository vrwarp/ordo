import { api } from '@ordo/client';
import { ROUTES, type Settings, type SettingsKey } from '@ordo/protocol';
import { create } from 'zustand';
import type { CoreToMain, LibKey, LibOp } from '../core/protocol.ts';
import { applyLibOp, applyLibPatch, emptyLibrary, withDefaults } from '../core/libraryStore.ts';
import type { LibraryData } from '../lib/libraryData.ts';
import { keepComputer, onThisComputer, settingsHere } from './computer.ts';

/**
 * The main thread's read model of the library (design/25). The core worker owns the library: the hub
 * snapshot, `library.delta` updates, the IndexedDB copy and the search index. It posts the whole library
 * once and then only changed entities; local writes after a successful API call are applied here at once
 * and forwarded to the core.
 */
type LibraryState = {
  data: LibraryData;
  /** Something to show: the cache or the hub answered. */
  loaded: boolean;
  /** The core tried (cache and hub), whatever the outcome: the UI can stop waiting. */
  attempted: boolean;
  source: 'none' | 'cache' | 'hub';
  error?: string;
  /** Revision of the core's library this read model reflects. */
  rev: number;
  /** Incremented on every local write (`upsertLocal`/`removeLocal`) so search views refresh without waiting for a hub delta. */
  localRev: number;
};

export const useLibrary = create<LibraryState>(() => ({
  data: emptyLibrary(),
  loaded: false,
  attempted: false,
  source: 'none',
  rev: -1,
  localRev: 0,
}));

let sink: ((op: LibOp) => void) | undefined;
let reload: (() => void) | undefined;

/** Wire local writes and reloads to the core (set by the controller). */
export function connectLibrary(opts: { op: (op: LibOp) => void; reload: () => void } | undefined): void {
  sink = opts?.op;
  reload = opts?.reload;
}

/** Apply a library message from the core worker. */
export function applyCoreLibrary(m: Extract<CoreToMain, { t: 'lib' }>): void {
  if (m.full) {
    const { data, source } = m.full;
    useLibrary.setState({
      data: { ...data, settings: settingsHere(withDefaults(data.settings)) },
      loaded: source !== 'none' || useLibrary.getState().loaded,
      attempted: true,
      source,
      error: m.error,
      rev: m.rev,
    });
    return;
  }
  if (m.patch) {
    const st = useLibrary.getState();
    const data = applyLibPatch(
      st.data,
      m.patch.settings ? { ...m.patch, settings: settingsHere(m.patch.settings) } : m.patch,
    );
    useLibrary.setState({
      data,
      rev: m.rev,
      error: m.error,
      loaded: true,
      attempted: true,
      source: st.source === 'none' ? 'hub' : st.source,
    });
    return;
  }
  useLibrary.setState({ error: m.error, attempted: true, rev: m.rev });
}

/** Ask the core to fetch the hub snapshot again. */
export function loadLibrary(): void {
  reload?.();
}

function local(op: LibOp): void {
  sink?.(op);
  const here =
    op.k === 'settings' ? { ...op, value: onThisComputer(op.key, op.value as Settings[SettingsKey]) } : op;
  useLibrary.setState((s) => ({ data: applyLibOp(s.data, here), localRev: s.localRev + 1 }));
}

export function upsertLocal<K extends LibKey>(key: K, entity: LibraryData[K][number]): void {
  local({ k: 'upsert', key, entity });
}

export function removeLocal(key: LibKey, id: string): void {
  local({ k: 'remove', key, id });
}

export function settings(): Settings {
  return useLibrary.getState().data.settings;
}

/** A settings document as the hub has just answered it. */
export function takeSettings<K extends SettingsKey>(key: K, value: Settings[K]): void {
  local({ k: 'settings', key, value });
}

/**
 * Save the change from `base` to `value` of one settings document, and update the local copy (and the core's). The hub
 * puts the change into what it holds now, so what somebody else saved meanwhile stays (`mergeById`). What belongs to this
 * computer is kept by it (state/computer.ts).
 */
export async function saveSettings<K extends SettingsKey>(
  key: K,
  value: Settings[K],
  base: Settings[K] = settings()[key],
): Promise<void> {
  const save = keepComputer(key, value, base);
  if (!save) {
    // All of it was this computer's own: the hub hears nothing.
    useLibrary.setState((s) => ({
      data: {
        ...s.data,
        settings: { ...s.data.settings, [key]: onThisComputer(key, s.data.settings[key]) },
      },
      localRev: s.localRev + 1,
    }));
    return;
  }
  const res = await api<Settings[K] | undefined>(`${ROUTES.settings}/${key}`, {
    method: 'PATCH',
    json: save,
  });
  local({ k: 'settings', key, value: settingsResult(key, save.value, res) });
}

/** The hub may answer a settings PUT with the document, the whole settings, or nothing. */
function settingsResult<K extends SettingsKey>(key: K, sent: Settings[K], res: unknown): Settings[K] {
  if (!res || typeof res !== 'object' || res instanceof Blob) return sent;
  const r = res as Record<string, unknown>;
  if (!Array.isArray(res) && 'looks' in r && 'outputs' in r && key in r) return r[key] as Settings[K];
  if (Array.isArray(sent) !== Array.isArray(res)) return sent;
  return res as Settings[K];
}
