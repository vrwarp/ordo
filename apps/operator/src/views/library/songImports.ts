import { api } from '@ordo/client';
import {
  doubtfulLines,
  mergeSong,
  type ParsedSong,
  parseLyrics,
  type Presentation,
  sameSong,
  songFromParsed,
  type WordClash,
  withChartOf,
} from '@ordo/domain';
import { create } from 'zustand';
import { defaultTheme } from '../../lib/defaultTheme.ts';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { errorText } from '../../state/toasts.ts';

/*
 * Songs from files, many at once, with one list of what became of each (prd/16 IN-3 to IN-5, IN-8, IN-9). They are read here
 * and not by the hub, so that it goes on without one (IN-10).
 */

export type SongImport = {
  key: number;
  file: string;
  text: string;
  /** `ask`: it is in the library already. `left`: somebody said not to take it. */
  state: 'reading' | 'added' | 'ask' | 'joined' | 'left' | 'failed';
  title?: string;
  parsed?: ParsedSong;
  /** The song it became, or the one that is there. */
  song?: string;
  why?: string;
};
export const useSongImports = create<{ list: SongImport[] }>(() => ({ list: [] }));
let last = 0;
const patch = (key: number, x: Partial<SongImport>) =>
  useSongImports.setState((s) => ({ list: s.list.map((i) => (i.key === key ? { ...i, ...x } : i)) }));

/** A text file as people save them: UTF-8, or UTF-16 with its mark, or what an old Windows wrote. */
export async function textOf(f: Blob): Promise<string> {
  const b = new Uint8Array(await f.arrayBuffer());
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

const bare = (name: string) => name.replace(/\.[^.]+$/, '');

export async function saveSong(
  parsed: ParsedSong,
  o: { title?: string; name: string; text: string; folderId?: string },
): Promise<Presentation> {
  const { settings, themes } = useLibrary.getState().data;
  const p = songFromParsed(parsed, {
    title: o.title ?? parsed.title ?? o.name,
    linesPerSlide: settings.general.defaultLinesPerSlide || 2,
    theme: defaultTheme(themes, settings.general),
    source: { kind: 'songselect' },
    original: { name: o.name, text: o.text },
  });
  if (o.folderId) p.folderId = o.folderId;
  const saved = await api<Presentation>('/presentations', { method: 'POST', json: p });
  upsertLocal('presentations', saved);
  return saved;
}

/** The file's chart in the song that is there; its slides, orders and plans stay as they are (IN-4). */
export async function joinSong(
  id: string,
  parsed: ParsedSong,
  file: { name: string; text: string },
  take: readonly WordClash[] = [],
): Promise<Presentation> {
  const now = await api<Presentation>(`/presentations/${id}`);
  const m = mergeSong(now, parsed);
  const right = new Set(
    m.clashes.filter((c) =>
      take.some((t) => t.section === c.section && t.here === c.here && t.file === c.file),
    ),
  );
  const next = withChartOf(now, parsed, m, right);
  if (file.text.length <= 200_000) next.meta = { ...next.meta, original: file };
  const saved = await api<Presentation>(`/presentations/${id}`, { method: 'PUT', json: next });
  upsertLocal('presentations', saved);
  return saved;
}

/** Take in one text; what it became is in the list. */
async function take(key: number, file: string, text: string): Promise<SongImport> {
  const parsed = parseLyrics(text);
  const title = parsed.title ?? bare(file);
  try {
    if (!parsed.sections.length)
      throw new Error(
        text.trim() ? 'There are no words or chords in it that ordo can read.' : 'The file is empty.',
      );
    const same = sameSong(useLibrary.getState().data.presentations, { title, ccli: parsed.ccli });
    if (same) patch(key, { state: 'ask', title, parsed, song: same.id });
    else {
      const p = await saveSong(parsed, { title, name: file, text });
      patch(key, { state: 'added', title: p.title, parsed, song: p.id });
    }
  } catch (e) {
    patch(key, { state: 'failed', title, why: errorText(e) });
  }
  return useSongImports.getState().list.find((i) => i.key === key)!;
}

export async function importSongs(files: readonly { name: string; read: () => Promise<string> }[]) {
  const rows = files.map(
    (f): SongImport => ({ key: ++last, file: f.name, text: '', state: 'reading', title: bare(f.name) }),
  );
  useSongImports.setState((s) => ({ list: [...rows, ...s.list] }));
  const out: SongImport[] = [];
  for (const [i, f] of files.entries()) {
    const key = rows[i]!.key;
    try {
      const text = await f.read();
      patch(key, { text });
      out.push(await take(key, f.name, text));
    } catch (e) {
      patch(key, { state: 'failed', why: errorText(e) });
    }
  }
  return out;
}

export async function answer(i: SongImport, how: 'both' | 'leave' | WordClash[]): Promise<void> {
  try {
    if (how === 'leave') patch(i.key, { state: 'left' });
    else if (how === 'both') {
      const p = await saveSong(i.parsed!, { title: i.title, name: i.file, text: i.text });
      patch(i.key, { state: 'added', song: p.id });
    } else {
      await joinSong(i.song!, i.parsed!, { name: i.file, text: i.text }, how);
      patch(i.key, { state: 'joined' });
    }
  } catch (e) {
    patch(i.key, { state: 'failed', why: errorText(e) });
  }
}

/** What a person should still look at of a song that was taken in. */
export const doubtsOf = (i: SongImport) => (i.state === 'added' ? doubtfulLines(i.text) : []);
export const forget = () => useSongImports.setState({ list: [] });
