import { Font, LiveFixes, Media, Plan, Presentation, Theme, withPlanNames } from '@ordo/domain';
import { HeldService } from '@ordo/protocol';
import { sha256Blob } from '@ordo/importers/sha256.ts';
import type { LibraryData } from '../lib/libraryData.ts';
import { isSave, type RecordChange, type SaveChange, type Waiting } from './waiting.ts';

/*
 * A weekend in one file (design/42 step 6): the sessions to come with their files, and what waits for the hub, on a USB
 * stick. A spare laptop opens it and has the same. Every change keeps its id, so the hub takes each once, whoever sends it.
 *
 *   'ORDOWEEK' | u32 length of the header | SHA-256 of the header | header (JSON) | the files, one after the other
 *
 * Each file's name is the SHA-256 of what is in it, and the header is hashed, so a file that was cut short or changed is
 * found before anything of it is used. No screens, addresses, PINs or tokens are in it: a spare has its own.
 */

const MAGIC = 'ORDOWEEK';
/** 2: a playlist is called a plan. A file of version 1 is read as well. */
const VERSION = 2;
const HEAD = MAGIC.length + 4 + 64;
const MAX_HEADER = 256 * 1024 * 1024;

/** What of the library goes along. */
export const WEEKEND_KEYS = ['presentations', 'plans', 'media', 'fonts', 'themes', 'folders'] as const;
export type WeekendLibrary = Pick<LibraryData, (typeof WEEKEND_KEYS)[number]>;

type Header = {
  v: number;
  at: number;
  /** The sessions it can run, by name. */
  sessions: string[];
  library: WeekendLibrary;
  waiting: readonly Waiting[];
  files: { hash: string; bytes: number; mime: string }[];
};
export type Weekend = Omit<Header, 'v' | 'files'> & { files: Map<string, Blob> };

/** The hashes of the files something of the library names. */
export const hashesIn = (x: unknown): string[] => [
  ...new Set(JSON.stringify(x)?.match(/(?<=")[0-9a-f]{64}(?=")/g) ?? []),
];

export async function packWeekend(w: Weekend): Promise<Blob> {
  const header: Header = {
    v: VERSION,
    at: w.at,
    sessions: w.sessions,
    library: Object.fromEntries(WEEKEND_KEYS.map((k) => [k, w.library[k]])) as WeekendLibrary,
    waiting: w.waiting,
    files: [...w.files].map(([hash, b]) => ({ hash, bytes: b.size, mime: b.type })),
  };
  const body = new Blob([JSON.stringify(header)]);
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, body.size, true);
  return new Blob([MAGIC, length.buffer, await sha256Blob(body), body, ...w.files.values()], {
    type: 'application/octet-stream',
  });
}

/** Why a file cannot be opened, in the words people read. */
export class WeekendError extends Error {}

const damaged = () =>
  new WeekendError('The file is damaged or was not copied completely. Copy it again. Nothing was changed.');

/** Reads and checks all of it; throws `WeekendError` before anything of it can be used. */
export async function openWeekend(file: Blob): Promise<Weekend> {
  const head = await file.slice(0, HEAD).text();
  if (!head.startsWith(MAGIC))
    throw new WeekendError('This is not a file that Booth saved. It ends in “.ordo”. Nothing was changed.');
  if (file.size < HEAD) throw damaged();
  const n = new DataView(await file.slice(MAGIC.length, MAGIC.length + 4).arrayBuffer()).getUint32(0, true);
  if (n > MAX_HEADER || file.size < HEAD + n) throw damaged();
  const body = file.slice(HEAD, HEAD + n);
  if ((await sha256Blob(body)) !== (await file.slice(MAGIC.length + 4, HEAD).text())) throw damaged();
  const h = withPlanNames(JSON.parse(await body.text()) as Header);
  if (h.v !== VERSION && h.v !== 1)
    throw new WeekendError(
      'This file is from a newer version of Booth. Update this computer first. Nothing was changed.',
    );
  let library: WeekendLibrary;
  let waiting: Waiting[];
  try {
    const l = h.library;
    library = {
      presentations: l.presentations.map((x) => Presentation.parse(x)),
      plans: l.plans.map((x) => Plan.parse(x)),
      media: l.media.map((x) => Media.parse(x)),
      fonts: l.fonts.map((x) => Font.parse(x)),
      themes: l.themes.map((x) => Theme.parse(x)),
      folders: l.folders.map((x) => parsedFolder(x)),
    } as WeekendLibrary;
    waiting = h.waiting.map(parsedWaiting);
  } catch {
    throw damaged();
  }
  const files = new Map<string, Blob>();
  let at = HEAD + n;
  for (const f of h.files) {
    const b = file.slice(at, at + f.bytes, f.mime);
    at += f.bytes;
    if (at > file.size || (await sha256Blob(b)) !== f.hash) throw damaged();
    files.set(f.hash, b);
  }
  if (at !== file.size) throw damaged();
  return { at: h.at, sessions: h.sessions.map(String), library, waiting, files };
}

const parsedFolder = (f: { id: string; name: string }) => {
  if (typeof f.id !== 'string' || typeof f.name !== 'string') throw new Error('folder');
  return f;
};

const ENTITY = { presentation: Presentation, plan: Plan, media: Media, font: Font };
/** The hub's own schema, which has the copy: one that has been sent here has none any more. */
function parsedRecord(r: RecordChange['record']): RecordChange['record'] {
  if (r.copy) return HeldService.parse(r);
  return HeldService.omit({ copy: true }).parse(r);
}

function parsedWaiting(w: Waiting): Waiting {
  if (typeof w.id !== 'string' || typeof w.at !== 'number' || typeof w.state !== 'string')
    throw new Error('id');
  if (w.kind === 'fixes') return { ...w, fixes: LiveFixes.parse(w.fixes) };
  if (w.kind === 'record') return { ...w, record: parsedRecord(w.record) };
  if (!isSave(w)) {
    if (w.kind !== 'ended') throw new Error('kind');
    return w;
  }
  const schema = ENTITY[w.what];
  return {
    ...w,
    entity: schema.parse(w.entity),
    ...(w.base ? { base: schema.parse(w.base) } : {}),
    ...(w.given ? { given: { id: String(w.given.id), entity: schema.parse(w.given.entity) } } : {}),
  } as SaveChange;
}

/** The library of this computer with what the file has that is newer or missing here, as the writes that make it so. */
export function newerIn(
  mine: LibraryData,
  file: WeekendLibrary,
): { key: (typeof WEEKEND_KEYS)[number]; entity: { id: string } }[] {
  return WEEKEND_KEYS.flatMap((key) => {
    const have = new Map((mine[key] as { id: string; rev?: number }[]).map((x) => [x.id, x.rev ?? 0]));
    return (file[key] as { id: string; rev?: number }[])
      .filter((x) => !have.has(x.id) || have.get(x.id)! < (x.rev ?? 0))
      .map((entity) => ({ key, entity }));
  });
}

/**
 * What waits on this computer together with what waited on the other. The same change is one. Where both changed the same
 * deck, the later one counts, and the other is kept for whoever runs Booth to look at.
 */
export function joinedWaiting(
  mine: readonly Waiting[],
  theirs: readonly Waiting[],
  same: (a: SaveChange, b: SaveChange) => boolean,
): Waiting[] {
  const other = new Map(theirs.map((w) => [w.id, w]));
  let out: Waiting[] = mine.map((w) =>
    w.state === 'waiting' && other.get(w.id)?.state === 'confirmed' ? other.get(w.id)! : w,
  );
  const have = new Set(mine.map((w) => w.id));
  for (const w of theirs) {
    if (have.has(w.id)) continue;
    const clash =
      isSave(w) && w.state === 'waiting'
        ? out.find(
            (x): x is SaveChange =>
              isSave(x) && x.state === 'waiting' && x.what === w.what && x.entity.id === w.entity.id,
          )
        : undefined;
    if (!clash) {
      out.push(w);
      continue;
    }
    const [later, earlier] = clash.at > w.at ? [clash, w as SaveChange] : [w as SaveChange, clash];
    out = out.filter((x) => x !== clash);
    out.push(later);
    // One made from the other holds it already.
    if (later.given?.id === earlier.id || same(later, earlier)) continue;
    out.push({ ...earlier, state: 'left-out', why: 'changed', said: ['Another laptop changed it too.'] });
  }
  return out;
}
