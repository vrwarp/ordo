/**
 * What belongs to a computer and not to the church or a room (design/39 §5): on which monitor each screen opens, MIDI with its
 * ports and map, and the preview speakers. Kept in this browser, over the hub's settings. A computer that has said nothing
 * uses what the hub has from before; what it changes, only it has.
 */
import type { AudioSettings, Output, ScreenRef, SurfaceSettings } from '@ordo/domain';
import type { Settings, SettingsKey } from '@ordo/protocol';

const KEY = 'ordo.computer';
const AUDIO = ['previewDeviceId', 'previewDeviceLabel'] as const satisfies (keyof AudioSettings)[];
const SURFACES = ['midiEnabled', 'midiDefaultOutput', 'midi'] as const satisfies (keyof SurfaceSettings)[];

type Own = {
  /** By screen; null: no monitor chosen, so "Automatic". */
  monitors?: Record<string, ScreenRef | null>;
  /** A field that is null here is one this computer has without a value. */
  audio?: { [K in (typeof AUDIO)[number]]?: AudioSettings[K] | null };
  surfaces?: { [K in (typeof SURFACES)[number]]?: SurfaceSettings[K] | null };
};

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
let own: Own | undefined;
function mine(): Own {
  if (own) return own;
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    own = {};
    if (obj(v))
      for (const k of ['monitors', 'audio', 'surfaces'] as const) if (obj(v[k])) own[k] = v[k] as never;
    if (own.surfaces && !Array.isArray(own.surfaces.midi)) delete own.surfaces.midi;
  } catch {
    own = {};
  }
  return own;
}
function keep(next: Own): void {
  own = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* no storage: until the page closes */
  }
}
/** Read it again from the browser (tests). */
export const forgetComputer = (): void => {
  own = undefined;
};

/** The hub's document behind one that this computer's settings were put over. */
const raws = new WeakMap<object, object>();
const rawOf = <T extends object>(doc: T): T => (raws.get(doc) as T | undefined) ?? doc;

function over<T extends object>(raw: T, fields: object | undefined): T {
  if (!fields || !Object.keys(fields).length) return raw;
  const out = { ...raw } as Record<string, unknown>;
  for (const [k, v] of Object.entries(fields))
    if (v === null) delete out[k];
    else out[k] = v;
  raws.set(out, raw);
  return out as T;
}

/** One of the hub's settings documents as it is on this computer. */
export function onThisComputer<K extends SettingsKey>(key: K, given: Settings[K]): Settings[K];
export function onThisComputer(key: SettingsKey, given: unknown): unknown {
  const { monitors, audio, surfaces } = mine();
  if (key === 'audio' && given) return over(rawOf(given as AudioSettings), audio);
  if (key === 'surfaces' && given) return over(rawOf(given as SurfaceSettings), surfaces);
  if (key === 'outputs' && Array.isArray(given) && monitors) {
    const raw = rawOf(given as Output[]);
    if (!raw.some((o) => Object.hasOwn(monitors, o.id))) return raw;
    const out = raw.map((o) =>
      Object.hasOwn(monitors, o.id) ? { ...o, screen: monitors[o.id] ?? undefined } : o,
    );
    raws.set(out, raw);
    return out;
  }
  return given;
}

/** All of them. */
export function settingsHere(s: Settings): Settings {
  const out = { ...s };
  for (const k of ['outputs', 'audio', 'surfaces'] as const) out[k] = onThisComputer(k, s[k]) as never;
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A document that is about to be saved: this computer keeps its part of what changed. Gives back what goes to the hub, with the
 * hub's own values where the computer's were, and undefined when nothing is left to say.
 */
export function keepComputer<K extends SettingsKey>(
  key: K,
  value: Settings[K],
  base: Settings[K],
): { value: Settings[K]; base: Settings[K] } | undefined;
export function keepComputer(key: SettingsKey, value: unknown, base: unknown): unknown {
  let v = value;
  if (key === 'audio' || key === 'surfaces') {
    const fields: readonly string[] = key === 'audio' ? AUDIO : SURFACES;
    const next = value as Record<string, unknown>;
    const had = base as Record<string, unknown>;
    const changed: Record<string, unknown> = {};
    const out = { ...next };
    for (const f of fields) {
      if (same(next[f], had[f])) continue;
      changed[f] = next[f] ?? null;
      if (had[f] === undefined) delete out[f];
      else out[f] = had[f];
    }
    if (Object.keys(changed).length) {
      keep({ ...mine(), [key]: { ...mine()[key], ...changed } });
      v = out;
    }
  }
  if (key === 'outputs') {
    const had = new Map((base as Output[]).map((o) => [o.id, o.screen]));
    const now = { ...mine().monitors };
    const list = (value as Output[]).map((o) => {
      if (same(o.screen, had.get(o.id))) return o;
      const { screen, ...rest } = o;
      now[o.id] = screen ?? null;
      const was = had.get(o.id);
      return was ? { ...rest, screen: was } : rest;
    });
    if (!same(now, mine().monitors ?? {})) keep({ ...mine(), monitors: now });
    v = list;
  }
  return same(v, base) ? undefined : { value: v, base };
}
