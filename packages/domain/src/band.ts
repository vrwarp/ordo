import { keyAt, keyName, parseKey, stepsBetween } from './chords.ts';
import { arrangementFor } from './cues.ts';
import { isTitleSectionId, parseSectionLabel } from './lyrics.ts';
import type {
  ItemBand,
  Playlist,
  PlaylistItem,
  Presentation,
  Section,
  SongLink,
  SongPdf,
  SongVariant,
  ToldSong,
} from './schemas.ts';
import { sha256Text } from './sha256.ts';
import { hasWords, lyricLines, type ShownLine, sectionChart } from './songChart.ts';

/**
 * What the band reads (prd/16, design/44): a song without its slides, and a plan without what is not theirs. The hub makes
 * them for the band's page, the page makes them of a running service it hears from Booth, and Booth uses the same to say
 * what is missing; so they are pure, and small enough for the words of a whole library to lie on an iPad (SET-5).
 */

export type BandSection = {
  id: string;
  label: string;
  short: string;
  lines: ShownLine[];
  /** Only the band has it (SONG-4). */
  band?: true;
};
export type BandSong = {
  id: string;
  rev: number;
  title: string;
  author?: string;
  ccli?: string;
  copyright?: string;
  key?: string;
  tempo?: number;
  time?: string;
  capo?: number;
  seconds?: number;
  sections: BandSection[];
  /** Its own orders, the first one the usual. */
  orders: { id: string; name: string; sections: string[] }[];
  pdfs?: SongPdf[];
  /** It has PDFs, and a guest does not get them (GUEST-2). */
  held?: true;
  links?: SongLink[];
  variants?: SongVariant[];
  /** `wordsPrint` now, where it has a PDF to be compared with. */
  words?: string;
};

/** The words of a song in one short name: another one after any change of a word (PDF-5). */
export const wordsPrint = (sections: readonly Pick<Section, 'id' | 'slides'>[]): string =>
  sha256Text(
    JSON.stringify(sections.filter((s) => !isTitleSectionId(s.id)).map((s) => lyricLines(s).join('\n'))),
  ).slice(0, 16);

const blank = (s: BandSection) =>
  !s.band && !s.lines.some((l) => l.text.trim() || l.chords.length || l.note || l.key);

export function bandSong(p: Presentation): BandSong {
  const m = p.meta;
  const sections = p.sections
    .filter((s) => !isTitleSectionId(s.id))
    .map((s): BandSection => {
      const band = !s.slides.length && !!s.chart?.length;
      return {
        id: s.id,
        label: s.label,
        short: s.short,
        lines: chordedLines(sectionChart(s), m.chordLine),
        ...(band ? { band } : {}),
      };
    })
    .filter((s) => !blank(s));
  const known = new Set(sections.map((s) => s.id));
  const orders = (p.arrangements.length ? p.arrangements : [arrangementFor(p)]).map((a) => ({
    id: a.id,
    name: a.name,
    sections: a.sectionIds.filter((id) => known.has(id)),
  }));
  return {
    id: p.id,
    rev: p.rev,
    title: p.title,
    ...(m.author ? { author: m.author } : {}),
    ...(m.ccli ? { ccli: m.ccli } : {}),
    ...(m.copyright ? { copyright: m.copyright } : {}),
    ...(m.key ? { key: m.key } : {}),
    ...(m.tempo ? { tempo: m.tempo } : {}),
    ...(m.time ? { time: m.time } : {}),
    ...(m.capo ? { capo: m.capo } : {}),
    ...(m.seconds ? { seconds: m.seconds } : {}),
    sections,
    orders,
    ...(m.pdfs?.length ? { pdfs: m.pdfs, words: wordsPrint(p.sections) } : {}),
    ...(m.links?.length ? { links: m.links } : {}),
    ...(m.variants?.length ? { variants: m.variants } : {}),
  };
}

const HAN = /\p{Script=Han}/u;
/** The other line's place for a chord: as far along it as it stood on this one, at a word or character. */
function across(at: number, from: string, to: string): number {
  if (!from.length || !to.length) return 0;
  if (at >= from.length) return to.length;
  const want = (at / from.length) * to.length;
  let best = 0;
  for (let i = 0; i < to.length; i++) {
    const starts = i === 0 || HAN.test(to[i]!) || (/\s/.test(to[i - 1]!) && !/\s/.test(to[i]!));
    if (starts && Math.abs(i - want) < Math.abs(best - want)) best = i;
  }
  return best;
}
const script = (s: string) => (HAN.test(s) ? 'han' : /\p{L}/u.test(s) ? 'other' : undefined);
/** Two lines that say one thing in two languages: one after the other, in two scripts. */
const paired = (a: ShownLine | undefined, b: ShownLine | undefined) =>
  !!a && !!b && hasWords(a) && hasWords(b) && script(a.text) !== script(b.text);

/** Lines in two languages with the chords over the one that carries them (SONG-6). */
export function chordedLines(lines: readonly ShownLine[], which?: 1 | 2): ShownLine[] {
  if (!which) return [...lines];
  const out: ShownLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i]!;
    const b = lines[i + 1];
    if (!paired(a, b)) {
      out.push(a);
      continue;
    }
    const [from, to] = which === 1 ? [b!, a] : [a, b!];
    const moved = from.chords.length && !to.chords.length;
    const got = moved
      ? { ...to, chords: from.chords.map((c) => ({ ...c, at: across(c.at, from.text, to.text) })) }
      : to;
    const left = moved ? { ...from, chords: [] } : from;
    out.push(...(which === 1 ? [got, left] : [left, got]));
    i++;
  }
  return out;
}
/** Only one of its two languages; the chords of a line that is hidden move to the one that stays. */
export function oneLanguage(lines: readonly ShownLine[], keep: 'han' | 'other'): ShownLine[] {
  const out: ShownLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i]!;
    const b = lines[i + 1];
    if (!paired(a, b)) {
      out.push(a);
      continue;
    }
    out.push(chordedLines([a, b!], script(a.text) === keep ? 1 : 2)[script(a.text) === keep ? 0 : 1]!);
    i++;
  }
  return out;
}
export const twoLanguages = (s: BandSong): boolean =>
  s.sections.some((x) => x.lines.some((l, i) => paired(l, x.lines[i + 1])));

export type SongItem = Extract<PlaylistItem, { kind: 'presentation' }>;
/** One place of the order of a song. */
export type Step = {
  section: string;
  /** The how-manieth time the section comes, of how many. */
  nth: number;
  of: number;
  /** Half steps above the song's key. */
  up: number;
};
/** A song as a plan has it: its key, its order, its sections. */
export type PlannedSong = {
  item: string;
  song: string;
  rev: number;
  title: string;
  author?: string;
  /** The key it is played in, and the song's own where that is another. */
  key?: string;
  usual?: string;
  tempo?: number;
  usualTempo?: number;
  time?: string;
  leader?: string;
  note?: string;
  capo?: number;
  sections: BandSection[];
  steps: Step[];
  /** This plan's order is not the song's usual one. */
  ownOrder: boolean;
  skipped?: boolean;
  from?: string;
};

export function stepsOf(ids: readonly string[], rises: ItemBand['rises'] = []): Step[] {
  const of = new Map<string, number>();
  for (const id of ids) of.set(id, (of.get(id) ?? 0) + 1);
  const seen = new Map<string, number>();
  return ids.map((section, i) => {
    const nth = (seen.get(section) ?? 0) + 1;
    seen.set(section, nth);
    const up = rises.reduce((n, r) => (r.at <= i ? n + r.by : n), 0);
    return { section, nth, of: of.get(section)!, up };
  });
}

/** The sections of a song as a plan has them: with what the plan changed, and what only it has. */
export function plannedSections(song: BandSong, band: ItemBand | undefined): BandSection[] {
  const charts = band?.charts;
  const own = charts
    ? song.sections.map((s) => (charts[s.id] ? { ...s, lines: charts[s.id]! } : s))
    : song.sections;
  if (!band?.extra?.length) return own;
  return [
    ...own,
    ...band.extra.map((x) => ({
      id: x.id,
      label: x.label,
      short: x.short,
      lines: x.chart,
      band: true as const,
    })),
  ];
}
/** The ids of a song's order in a plan, those that are not there left out. */
export function orderIds(
  song: BandSong,
  item: Pick<SongItem, 'arrangementId' | 'sections' | 'band'>,
): string[] {
  const has = new Set(plannedSections(song, item.band).map((s) => s.id));
  const named = item.arrangementId && song.orders.find((o) => o.id === item.arrangementId);
  const ids = item.sections ?? (named || song.orders[0])?.sections ?? song.sections.map((s) => s.id);
  return ids.filter((id) => has.has(id));
}

export function planSong(item: SongItem, song: BandSong): PlannedSong {
  const b = item.band ?? {};
  const ids = orderIds(song, item);
  const key = b.key ?? song.key;
  const tempo = b.tempo ?? song.tempo;
  return {
    item: item.id,
    song: song.id,
    rev: song.rev,
    title: song.title,
    ...(song.author ? { author: song.author } : {}),
    ...(key ? { key } : {}),
    ...(song.key && key !== song.key ? { usual: song.key } : {}),
    ...(tempo ? { tempo } : {}),
    ...(song.tempo && tempo !== song.tempo ? { usualTempo: song.tempo } : {}),
    ...(song.time ? { time: song.time } : {}),
    ...(b.leader ? { leader: b.leader } : {}),
    ...(b.note ? { note: b.note } : {}),
    ...(song.capo ? { capo: song.capo } : {}),
    sections: plannedSections(song, b),
    steps: stepsOf(ids, b.rises),
    ownOrder: ids.join() !== (song.orders[0]?.sections ?? []).join() || !!b.rises?.length,
    ...(item.skipped ? { skipped: true } : {}),
    ...(b.from ? { from: b.from } : {}),
  };
}

/** The songs of a plan, in its order. */
export const songsIn = (p: Pick<Playlist, 'items'>, songs: ReadonlyMap<string, BandSong>): PlannedSong[] =>
  p.items.flatMap((it) => {
    const s = it.kind === 'presentation' ? songs.get(it.presentationId) : undefined;
    return s ? [planSong(it as SongItem, s)] : [];
  });

/** A song by itself, in its own key and order. */
export const loneSong = (song: BandSong, key?: string): PlannedSong =>
  planSong(
    { id: song.id, kind: 'presentation', presentationId: song.id, ...(key ? { band: { key } } : {}) },
    song,
  );

/** "V1 C V2 C C+2 B": the order as a band writes it. */
export function orderText(p: Pick<PlannedSong, 'sections' | 'steps'>): string {
  const short = new Map(p.sections.map((s) => [s.id, s.short || s.label]));
  let up = 0;
  return p.steps
    .map((s) => {
      const by = s.up - up;
      up = s.up;
      return `${short.get(s.section) ?? '?'}${by ? (by > 0 ? `+${by}` : by) : ''}`;
    })
    .join(' ');
}

/**
 * The order a band writes, read back: names of sections, and `+2` or `-1` behind one that goes up or down from there on.
 * `unknown`: what is no section of this song.
 */
export function readOrder(
  text: string,
  sections: readonly Pick<BandSection, 'id' | 'label' | 'short'>[],
): { sections: string[]; rises: NonNullable<ItemBand['rises']>; unknown: string[] } {
  const plain = (s: string) => s.toLowerCase().replace(/\s+/g, '');
  const find = (t: string) =>
    sections.find((s) => plain(s.short) === t) ??
    sections.find((s) => plain(s.label) === t) ??
    // "V" of a song with one verse, and "V1" of a song that has only "V".
    sections.find((s) => plain(s.short) === `${t}1` || `${plain(s.short)}1` === t);
  const out = {
    sections: [] as string[],
    rises: [] as { at: number; by: number }[],
    unknown: [] as string[],
  };
  for (const word of text.split(/[\s,]+/).filter(Boolean)) {
    const whole = find(plain(word));
    const m = whole ? null : /^(.+?)([+-]\d{1,2})$/.exec(word);
    const s = whole ?? (m ? find(plain(m[1]!)) : undefined);
    if (!s) {
      out.unknown.push(word);
      continue;
    }
    const by = m ? Number(m[2]) : 0;
    if (by && Math.abs(by) <= 11) out.rises.push({ at: out.sections.length, by });
    out.sections.push(s.id);
  }
  return out;
}

/** Where a song goes up once its order is another one: at the same section, the same time it comes. */
export function movedRises(
  was: readonly string[],
  now: readonly string[],
  rises: ItemBand['rises'],
): ItemBand['rises'] {
  const nth = (ids: readonly string[], at: number) =>
    ids.slice(0, at + 1).filter((x) => x === ids[at]).length;
  const out = (rises ?? []).flatMap((r) => {
    const id = was[r.at];
    if (id === undefined) return [];
    const at = now.findIndex((x, i) => x === id && nth(now, i) === nth(was, r.at));
    return at < 0 ? [] : [{ at, by: r.by }];
  });
  return out.length ? out.sort((a, b) => a.at - b.at) : undefined;
}

/** "B (usually D) · 72 · 6/8 · Jo leads": a song in a plan, in one line. */
export const songLine = (s: PlannedSong): string =>
  [
    s.key ? (s.usual ? `${s.key} (usually ${s.usual})` : s.key) : '',
    s.tempo ? String(Math.round(s.tempo)) : '',
    s.time ?? '',
    s.leader ? `${s.leader} leads` : '',
  ]
    .filter(Boolean)
    .join(' · ');

/** The key a place of the order is in. */
export function keyOfStep(key: string | undefined, up: number): string | undefined {
  const k = parseKey(key);
  return k ? (up ? keyName(keyAt(k, up)) : key) : key;
}
/** The key `by` half steps from this one, by its usual name. */
export const keyBy = (key: string, by: number): string => {
  const k = parseKey(key);
  return k ? keyName(keyAt(k, by)) : key;
};

// ---- PDFs ----

export const sameKey = (a: string | undefined, b: string | undefined): boolean => {
  const x = parseKey(a);
  const y = parseKey(b);
  return !!x && !!y && x.minor === y.minor && stepsBetween(x, y) === 0;
};
/** Where a place of the order is on a PDF (MARK-3); undefined: it is not marked. */
export function placeOnPdf(
  pdf: Pick<SongPdf, 'marks'>,
  steps: readonly Step[],
  at: number,
): { page: number; y: number } | undefined {
  const s = steps[at];
  if (!s) return undefined;
  const marks = pdf.marks?.filter((m) => m.section === s.section);
  if (!marks?.length) return undefined;
  const m = marks.find((x) => x.nth === s.nth) ?? marks.find((x) => !x.nth) ?? marks[0]!;
  return { page: m.page, y: m.y };
}
/** The sections of an order that a PDF has no place for, each once. */
export const unmarked = (pdf: Pick<SongPdf, 'marks'>, steps: readonly Step[]): string[] => [
  ...new Set(steps.map((s) => s.section).filter((id) => !pdf.marks?.some((m) => m.section === id))),
];
/** The marks a PDF's own headings propose: a heading that reads as a section's name. */
export function proposedMarks(
  pdf: Pick<SongPdf, 'found'>,
  sections: readonly BandSection[],
): SongPdf['marks'] {
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const out: NonNullable<SongPdf['marks']> = [];
  for (const f of pdf.found ?? []) {
    const is = plain(f.text);
    const s =
      sections.find((x) => plain(x.label) === is) ??
      sections.find((x) => x.label === parseSectionLabel(f.text)?.label) ??
      sections.find((x) => plain(x.label) === `${is}1` || `${plain(x.label)}1` === is);
    if (s && !out.some((m) => m.section === s.id)) out.push({ section: s.id, page: f.page, y: f.y });
  }
  return out;
}

// ---- what is missing, what changed ----

export type Lack =
  | { k: 'chart' | 'words'; item: string; title: string }
  | { k: 'pdfKey'; item: string; title: string; key: string }
  | { k: 'leavesOut'; item: string; title: string; sections: string[] }
  | { k: 'key'; item: string; title: string }
  | { k: 'marks'; item: string; title: string; name: string }
  | { k: 'link'; item: string; title: string; name: string }
  | { k: 'wrong'; item: string; title: string; n: number };

export const hasChords = (s: Pick<BandSong, 'sections'>): boolean =>
  s.sections.some((x) => x.lines.some((l) => l.chords.length));

/** What a plan still lacks for the band (PLAN-7, NEWS-1). `wrong`: how often somebody touched "Wrong here", by song. */
export function lacksOf(
  p: Pick<Playlist, 'items'>,
  songs: ReadonlyMap<string, BandSong>,
  wrong: ReadonlyMap<string, number> = new Map(),
): Lack[] {
  const out: Lack[] = [];
  for (const s of songsIn(p, songs)) {
    const song = songs.get(s.song)!;
    const at = { item: s.item, title: s.title };
    const pdfs = song.pdfs ?? [];
    if (!hasChords(song) && !pdfs.length) out.push({ k: 'chart', ...at });
    else if (!s.key) out.push({ k: 'key', ...at });
    if (pdfs.length && s.key && !hasChords(song) && !pdfs.some((x) => sameKey(x.key, s.key)))
      out.push({ k: 'pdfKey', ...at, key: s.key });
    for (const x of pdfs)
      if (sameKey(x.key, s.key) && !x.marks?.length) out.push({ k: 'marks', ...at, name: x.name });
    if (s.ownOrder) {
      const used = new Set(s.steps.map((x) => x.section));
      const usual = new Set(song.orders[0]?.sections);
      const left = song.sections.filter((x) => usual.has(x.id) && !used.has(x.id)).map((x) => x.label);
      if (left.length) out.push({ k: 'leavesOut', ...at, sections: left });
    }
    for (const l of song.links ?? []) if (l.dead) out.push({ k: 'link', ...at, name: l.name });
    const n = wrong.get(s.song);
    if (n) out.push({ k: 'wrong', ...at, n });
  }
  return out;
}

/** What the band is told of a plan now, to be compared with later. */
export const toldNow = (p: Pick<Playlist, 'items'>, songs: ReadonlyMap<string, BandSong>): ToldSong[] =>
  songsIn(p, songs)
    .filter((s) => !s.skipped)
    .map((s) => ({
      item: s.item,
      title: s.title,
      ...(s.key ? { key: s.key } : {}),
      order: orderText(s),
      ...(s.note ? { note: s.note } : {}),
      rev: s.rev,
    }));

export type SetChange =
  | { k: 'new' | 'gone' | 'moved' | 'chart'; item: string; title: string }
  | { k: 'key' | 'order' | 'note'; item: string; title: string; was?: string; now?: string };

/** What is different between two times (NEWS-3, NEWS-4), in the order of the set as it is now, what is gone last. */
export function changesSince(was: readonly ToldSong[], now: readonly ToldSong[]): SetChange[] {
  const old = new Map(was.map((s) => [s.item, s]));
  const has = new Set(now.map((s) => s.item));
  const out: SetChange[] = [];
  const stayed = was.filter((s) => has.has(s.item)).map((s) => s.item);
  const nowStayed = now.filter((s) => old.has(s.item)).map((s) => s.item);
  const still = longestInOrder(nowStayed.map((id) => stayed.indexOf(id)));
  let i = 0;
  for (const s of now) {
    const o = old.get(s.item);
    const at = { item: s.item, title: s.title };
    if (!o) {
      out.push({ k: 'new', ...at });
      continue;
    }
    if (o.key !== s.key) out.push({ k: 'key', ...at, was: o.key, now: s.key });
    if (o.order !== undefined && o.order !== s.order)
      out.push({ k: 'order', ...at, was: o.order, now: s.order });
    if (o.note !== s.note) out.push({ k: 'note', ...at, was: o.note, now: s.note });
    if (o.rev !== undefined && s.rev !== undefined && o.rev !== s.rev && o.order === s.order)
      out.push({ k: 'chart', ...at });
    if (!still.has(i++)) out.push({ k: 'moved', ...at });
  }
  for (const s of was) if (!has.has(s.item)) out.push({ k: 'gone', item: s.item, title: s.title });
  return out;
}
/** Which places of a list hold its longest rising run: the songs that did not move. */
function longestInOrder(xs: readonly number[]): Set<number> {
  const best: number[][] = [];
  let top: number[] = [];
  xs.forEach((x, i) => {
    let run: number[] = [];
    for (let j = 0; j < i; j++) if (xs[j]! < x && best[j]!.length > run.length) run = best[j]!;
    best[i] = [...run, i];
    if (best[i]!.length > top.length) top = best[i]!;
  });
  return new Set(top);
}

/** One change as a person says it. */
export function changeText(c: SetChange): string {
  const key = (k: string | undefined) => k ?? 'no key';
  switch (c.k) {
    case 'new':
      return `${c.title}: new`;
    case 'gone':
      return `${c.title}: taken out`;
    case 'moved':
      return `${c.title}: at another place`;
    case 'chart':
      return `${c.title}: the chart was corrected`;
    case 'key':
      return `${c.title}: now in ${key(c.now)} (was ${key(c.was)})`;
    case 'order':
      return `${c.title}: new order ${c.now ?? ''}`.trim();
    case 'note':
      return c.now ? `${c.title}: ${c.now}` : `${c.title}: the note is gone`;
  }
}

/** The message for the band's own chat (NEWS-2). With `changes`: what is new since it was told last. */
export function chatMessage(o: {
  name: string;
  /** The day, as it is said. */
  day?: string;
  link: string;
  songs: readonly ToldSong[];
  changes?: readonly SetChange[];
}): string {
  const head = o.day && !o.name.includes(o.day) ? `${o.name}, ${o.day}` : o.name;
  const body = o.changes
    ? [`${head}: something has changed`, ...o.changes.map((c) => `• ${changeText(c)}`)]
    : [`${head} is ready`, ...o.songs.map((s, i) => `${i + 1}. ${s.title}${s.key ? ` (${s.key})` : ''}`)];
  return [...body, o.link].join('\n');
}

// ---- a chart that scrolls by itself (PRAC-5) ----

const beats = (time: string | undefined) => Number(/^(\d{1,2})\s*\/\s*\d/.exec(time ?? '')?.[1]) || 4;
/** The bars of a section, where its chart says them. */
export function barsOf(s: Pick<BandSection, 'lines'>): number | undefined {
  const bars = s.lines.filter((l) => l.bars);
  if (!bars.length || s.lines.some((l) => !l.bars && hasWords(l))) return undefined;
  return bars.reduce((n, l) => n + Math.max(1, l.text.split('|').filter((x) => x.trim()).length), 0);
}
/** How long each place of the order takes, seconds: by its bars where they are known, else its share of the song. */
export function stepSeconds(
  p: Pick<PlannedSong, 'sections' | 'steps' | 'tempo' | 'time'>,
  seconds?: number,
): number[] {
  const byId = new Map(p.sections.map((s) => [s.id, s]));
  const beat = 60 / (p.tempo || 80);
  const known = p.steps.map((s) => {
    const n = barsOf(byId.get(s.section)!);
    return n === undefined ? undefined : n * beats(p.time) * beat;
  });
  const lines = p.steps.map((s) => Math.max(1, byId.get(s.section)!.lines.filter(hasWords).length));
  const open = lines.reduce((n, l, i) => (known[i] === undefined ? n + l : n), 0);
  const given = known.reduce<number>((n, k) => n + (k ?? 0), 0);
  // A line of words is about two bars, when nobody said how long the song is.
  const each = seconds && seconds > given && open ? (seconds - given) / open : 2 * beats(p.time) * beat;
  return known.map((k, i) => k ?? lines[i]! * each);
}

// ---- a chart for everybody who has none of their own yet ----

/** The songs that nobody has a chart for, those used most first (IN-6). */
export const withoutChart = (songs: readonly BandSong[], used: (id: string) => number): BandSong[] =>
  songs
    .filter((s) => !hasChords(s) && !s.pdfs?.length)
    .sort((a, b) => used(b.id) - used(a.id) || a.title.localeCompare(b.title));
