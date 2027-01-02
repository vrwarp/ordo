/**
 * What was stored while a plan was still called a playlist, with the names of today. For everything that is kept: the
 * hub's rows, the copy of a service, what a browser holds, a weekend in a file. Only names change; what people wrote does
 * not. ProPresenter's playlists and music playlists keep the word.
 */
const KEYS: Readonly<Record<string, string>> = {
  playlist: 'plan',
  playlists: 'plans',
  playlistId: 'planId',
  playlistIds: 'planIds',
  playlistName: 'planName',
  playlistFolder: 'planFolder',
  playlistFolders: 'planFolders',
  playlist_id: 'plan_id',
};
/** A key that begins with what it is of, as a draft's does: `playlist:<id>`. */
export const planKey = (k: string): string =>
  Object.hasOwn(KEYS, k) ? KEYS[k]! : k.replace(/^playlist:/, 'plan:');
/** Fields whose value says what something is. */
const SAYS = new Set(['kind', 'what', 'key']);

const isPlain = (v: object): boolean => {
  const p = Object.getPrototypeOf(v) as unknown;
  return p === Object.prototype || p === null;
};

/** The same object where nothing in it has an old name. Never throws. */
export function withPlanNames<T>(v: T): T {
  if (Array.isArray(v)) {
    let out: unknown[] | undefined;
    for (const [i, x] of v.entries()) {
      const y = withPlanNames(x as unknown);
      if (y !== x) (out ??= [...v])[i] = y;
    }
    return (out ?? v) as T;
  }
  if (!v || typeof v !== 'object' || !isPlain(v)) return v;
  let changed = false;
  const entries = Object.entries(v).map(([k, x]): [string, unknown] => {
    const key = planKey(k);
    // The playlists in there are of music.
    const to =
      k === 'music' ? x : SAYS.has(k) && typeof x === 'string' ? planKey(x) : withPlanNames(x as unknown);
    changed ||= key !== k || to !== x;
    return [key, to];
  });
  return changed ? (Object.fromEntries(entries) as T) : v;
}

/** The same for JSON as text; text that is no JSON, or has no old name, is given back as it is. */
export function jsonWithPlanNames(json: string): string {
  if (!json.includes('laylist')) return json;
  try {
    const was: unknown = JSON.parse(json);
    const now = withPlanNames(was);
    return now === was ? json : JSON.stringify(now);
  } catch {
    return json;
  }
}
