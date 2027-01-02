import {
  GeneralSettings,
  Look,
  Output,
  AudioSettings,
  KeyMap,
  SurfaceSettings,
  PhoneSettings,
  MotionSettings,
  MusicPlaylists,
  ServiceParts,
  GuestSettings,
  NewItemSettings,
  newId,
  DEFAULT_AUDIO,
  DEFAULT_KEYMAP,
  DEFAULT_SURFACES,
  DEFAULT_PHONES,
  DEFAULT_SERVICE_PARTS,
  DEFAULT_GUESTS,
} from '@ordo/domain';
import type { SettingsKey, Settings } from '@ordo/protocol';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { type Viewer, mayBooth } from './access.ts';
import type { Library } from './library.ts';

export const SETTINGS_SCHEMAS: Record<SettingsKey, z.ZodType> = {
  general: GeneralSettings,
  looks: z.array(Look),
  outputs: z.array(Output),
  audio: AudioSettings,
  keymap: KeyMap,
  surfaces: SurfaceSettings,
  phones: PhoneSettings,
  motion: MotionSettings,
  music: MusicPlaylists,
  serviceParts: ServiceParts,
  guests: GuestSettings,
  newItems: NewItemSettings,
};
export const SETTINGS_KEYS = Object.keys(SETTINGS_SCHEMAS) as SettingsKey[];

/**
 * Settings invariants (design/25), checked on every write of `key`. Returns the problems, empty when sound.
 * Exactly-one-audio-master is checked by the API (routes-settings.ts) with its own messages.
 */
export function settingsProblems(
  key: SettingsKey,
  next: Settings[SettingsKey],
  current: Pick<Settings, 'looks' | 'outputs'>,
): string[] {
  const out: string[] = [];
  const outputs = key === 'outputs' ? (next as Output[]) : current.outputs;
  const looks = key === 'looks' ? (next as Look[]) : current.looks;
  if (key === 'outputs') {
    const hosts = new Map<number, string>();
    for (const o of outputs) {
      if (o.kind === 'stage') continue;
      const other = hosts.get(o.hostIndex);
      if (other !== undefined) out.push(`"${o.name}" and "${other}" both use out${o.hostIndex}`);
      hosts.set(o.hostIndex, o.name);
    }
  }
  if (key === 'looks') {
    const ids = new Set<string>();
    for (const l of looks) {
      if (ids.has(l.id)) out.push(`look id ${l.id} is used twice`);
      ids.add(l.id);
    }
  }
  if (key === 'outputs' || key === 'looks') {
    const ids = new Set(looks.map((l) => l.id));
    for (const o of outputs)
      if (!ids.has(o.lookId)) out.push(`"${o.name}" uses look ${o.lookId}, which does not exist`);
  }
  return out;
}

/**
 * `settings.phones.enabled`, cached for a process (design/24 "Feature flags are settings"): read once, then
 * followed on the library's own settings change, so nothing reads it from the database per request or job.
 */
export function phonesSwitch(lib: Pick<Library, 'getSetting' | 'onChange'>): {
  enabled(): boolean;
  onChange(fn: (on: boolean) => void): void;
} {
  let on = lib.getSetting('phones')?.enabled === true;
  const listeners: ((on: boolean) => void)[] = [];
  lib.onChange((changes) => {
    if (!changes.some((c) => c.kind === 'settings' && c.id === 'phones')) return;
    const next = lib.getSetting('phones')?.enabled === true;
    if (next === on) return;
    on = next;
    for (const l of listeners) l(on);
  });
  return { enabled: () => on, onChange: (fn) => listeners.push(fn) };
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function defaultOutputs(): Output[] {
  const o = (name: string, hostIndex: number, lookId: string, extra: Partial<Output> = {}): Output => ({
    id: newId(),
    name,
    kind: 'output',
    hostIndex,
    lookId,
    enabled: true,
    audioMaster: false,
    token: newToken(),
    ...extra,
  });
  return [
    o('Audience 1', 1, 'look-main', { audioMaster: true }),
    o('Audience 2', 2, 'look-main'),
    o('Lobby', 3, 'look-lower-third'),
    o('Stream', 4, 'look-stream'),
    o('Stage', 0, 'look-stage', { kind: 'stage' }),
  ];
}

/**
 * The settings a reader gets. Someone who may not open Booth gets what drawing and editing a deck needs (the venue's
 * general settings and looks) and Booth's own settings as they are out of the box: the outputs, the stage's surfaces and
 * the shortcuts say how the booth is set up.
 */
export function settingsFor(s: Settings, v: Viewer): Settings {
  if (mayBooth(v)) return s;
  const out = {} as Record<SettingsKey, unknown>;
  for (const k of SETTINGS_KEYS) out[k] = settingFor(k, s[k], v) ?? BOOTH_SETTINGS[k];
  return { ...out, ...(s.rooms ? { rooms: s.rooms } : {}) } as Settings;
}

/** One of them; undefined: this reader is not told of it. */
export function settingFor(key: SettingsKey, value: unknown, v: Viewer): unknown {
  return mayBooth(v) || !(key in BOOTH_SETTINGS) ? value : undefined;
}

const BOOTH_SETTINGS: Partial<Settings> = {
  outputs: [],
  audio: DEFAULT_AUDIO,
  keymap: DEFAULT_KEYMAP,
  surfaces: DEFAULT_SURFACES,
  phones: DEFAULT_PHONES,
  music: [],
  serviceParts: [...DEFAULT_SERVICE_PARTS],
  guests: DEFAULT_GUESTS,
};

export function stripTokens(s: Settings): Settings {
  return { ...s, outputs: s.outputs.map(({ token: _t, ...o }) => o) };
}
