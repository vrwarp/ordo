import { type Look, MAIN_ROOM, type Output, same, settingId } from '@ordo/domain';
import type { RevisionInfo, Settings, SettingsKey } from '@ordo/protocol';
import { type DB, nowIso } from './db.ts';
import { gone } from './errors.ts';

/** Versions kept of each settings document, the newest ones. */
const NEWEST = 100;

type Doc = Record<string, unknown>;
type Row = { rev: number; json: string; saved_by: string | null; saved_at: string };

/**
 * What a version leaves out, and bringing one back leaves as it is: keys (an old link must not work again), what belongs
 * to a computer rather than to a choice somebody made (monitors, sound devices, MIDI ports), and the volume, which is
 * turned all through a service.
 */
const LEFT_OUT: Partial<Record<SettingsKey, readonly string[]>> = {
  outputs: ['token', 'screen'],
  audio: ['masterDb', 'houseDeviceId', 'houseDeviceLabel', 'previewDeviceId', 'previewDeviceLabel'],
  surfaces: ['midiEnabled', 'midiDefaultOutput'],
};

/** What the list says was changed, by field. */
const FIELDS: Partial<Record<SettingsKey, Readonly<Record<string, string>>>> = {
  general: {
    venueName: 'Venue name',
    timeZone: 'Time zone',
    clock24h: '24-hour clock',
    logoMediaId: 'Logo',
    defaultThemeId: 'Default theme',
    defaultLinesPerSlide: 'Lines per slide',
    defaultPreRollMs: 'Wait before each change',
    ccliLicense: 'CCLI license number',
    defaultTitleSlide: 'Title slide',
    clientVideoTranscode: 'Prepare videos before uploading',
  },
  audio: { pairs: 'Stereo pairs', defaultPairId: 'Default pair' },
  surfaces: {
    streamDeckPages: 'Stream Deck',
    midi: 'MIDI controls',
    midiPresets: 'Lighting presets',
    messagePresets: 'Stage messages',
  },
};

const without = (key: SettingsKey, x: Doc): Doc => {
  const out = { ...x };
  for (const f of LEFT_OUT[key] ?? []) delete out[f];
  return out;
};
const kept = (key: SettingsKey, v: unknown): unknown =>
  Array.isArray(v) ? v.map((x) => without(key, x as Doc)) : without(key, v as Doc);
/** `x` with what versions leave out as `now` has it. */
const filled = (key: SettingsKey, x: Doc, now: Doc | undefined): Doc => {
  const out = without(key, x);
  for (const f of LEFT_OUT[key] ?? []) if (now?.[f] !== undefined) out[f] = now[f];
  return out;
};

function whatChanged(key: SettingsKey, was: unknown, is: unknown): string {
  if (Array.isArray(was) && Array.isArray(is)) {
    const [a, b] = [was, is].map((l) => new Map((l as (Look | Output)[]).map((x) => [x.id, x])));
    const said = [
      ...[...b!.values()].flatMap((x) => {
        const old = a!.get(x.id);
        return !old ? [`${x.name} (new)`] : same(old, x) ? [] : [x.name];
      }),
      ...[...a!.values()].flatMap((x) => (b!.has(x.id) ? [] : [`${x.name} (deleted)`])),
    ];
    return said.length ? said.join(', ') : 'Order';
  }
  const [a, b] = [was as Doc, is as Doc];
  const names = FIELDS[key];
  if (!names) return '';
  return Object.keys({ ...a, ...b })
    .filter((f) => !same(a[f], b[f]))
    .map((f) => names[f] ?? f)
    .join(', ');
}

/** The versions of the settings documents (design/39 step 0), written in the transaction of the save itself. */
export class SettingsHistory {
  private db: DB;
  constructor(db: DB) {
    this.db = db;
  }

  /** `was`: the document before this save, and its rev. */
  saved(
    key: SettingsKey,
    was: { rev: number; value: unknown },
    rev: number,
    value: unknown,
    by?: string,
    room = MAIN_ROOM,
  ): void {
    const id = settingId(key, room);
    const now = kept(key, value);
    const before = kept(key, was.value);
    if (same(before, now)) return;
    // Saved before there was a history, or never: what was there is the first version.
    if (!this.db.prepare(`SELECT 1 FROM settings_revisions WHERE key = ? LIMIT 1`).get(id))
      this.write(id, was.rev, before);
    this.write(id, rev, now, by);
    this.db
      .prepare(
        `DELETE FROM settings_revisions WHERE key = @key AND rev NOT IN
           (SELECT rev FROM settings_revisions WHERE key = @key ORDER BY rev DESC LIMIT ${NEWEST})`,
      )
      .run({ key: id });
  }

  private write(id: string, rev: number, v: unknown, by?: string): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO settings_revisions (key, rev, json, saved_by, saved_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, rev, JSON.stringify(v), by ?? null, nowIso());
  }

  /** The versions, newest first; `title` says what each changed. */
  list(key: SettingsKey, room = MAIN_ROOM): RevisionInfo[] {
    const rows = this.db
      .prepare(`SELECT rev, json, saved_by, saved_at FROM settings_revisions WHERE key = ? ORDER BY rev DESC`)
      .all(settingId(key, room)) as Row[];
    const docs = rows.map((r) => JSON.parse(r.json) as unknown);
    return rows.map((r, i) => ({
      rev: r.rev,
      savedAt: r.saved_at,
      savedBy: r.saved_by ?? undefined,
      title: i + 1 < rows.length ? whatChanged(key, docs[i + 1], docs[i]) : '',
    }));
  }

  /** The document as version `rev` had it, with what versions leave out as it is `now`. */
  revision<K extends SettingsKey>(key: K, rev: number, now: Settings[K], room = MAIN_ROOM): Settings[K] {
    const r = this.db
      .prepare(`SELECT json FROM settings_revisions WHERE key = ? AND rev = ?`)
      .get(settingId(key, room), rev) as { json: string } | undefined;
    if (!r) throw gone('version');
    const old = JSON.parse(r.json) as unknown;
    if (!Array.isArray(old)) return filled(key, old as Doc, now as Doc) as Settings[K];
    const cur = new Map((now as unknown as (Doc & { id: string })[]).map((x) => [x.id, x]));
    return old.map((x: Doc & { id: string }) => filled(key, x, cur.get(x.id))) as unknown as Settings[K];
  }
}
