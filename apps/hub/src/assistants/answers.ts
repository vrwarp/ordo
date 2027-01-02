/** What the three tools answer: short text that reads well, with the ids that the next call needs. Pure. */
import {
  changesSince,
  changeText,
  hasChords,
  type Lack,
  lacksOf,
  orderText,
  parseKey,
  type PlanFinding,
  type Playlist,
  type PlaylistItem,
  planReadiness,
  planSong,
  sameKey,
  type ShownLine,
  songLine,
  toldNow,
} from '@ordo/domain';
import { foundLine, normalize, presentationDoc } from '@ordo/domain/search.ts';
import { dayAt, type Song, type SongBook } from './source.ts';

export type Options = { lyrics: boolean; now: number };
/** What is wrong with a question, said so that the assistant can ask a better one. */
export class Ask extends Error {}

const DAY = /^\d{4}-\d\d-\d\d$/;
const tight = (s: string) => normalize(s).replaceAll(' ', '');

// ---- songs ----

export type SongQuery = {
  queries?: string[];
  keys?: string[];
  tempo_min?: number;
  tempo_max?: number;
  tag?: string;
  not_sung_since?: string;
  has_chords?: boolean;
  limit?: number;
};

/** How well a song fits; undefined: not at all. Smaller is better. */
function fit(s: Song, query: string): number | undefined {
  const q = normalize(query);
  if (!q) return undefined;
  const ccli = /^(?:ccli)?\s*#?\s*(\d{3,})$/i.exec(query.trim())?.[1];
  if (ccli) return s.p.meta.ccli?.replace(/\D/g, '') === ccli ? 0 : undefined;
  const doc = presentationDoc(s.p);
  if (doc.t === q || tight(s.p.title) === tight(query)) return 1;
  const words = q.split(' ');
  if (doc.t.includes(q)) return 2;
  if (words.every((w) => doc.t.includes(w))) return 3;
  const about = normalize([s.p.title, s.p.meta.author ?? '', ...s.p.meta.tags].join(' '));
  if (words.every((w) => about.includes(w))) return 4;
  if (doc.h.includes(q)) return 5;
  return words.every((w) => doc.h.includes(w)) ? 6 : undefined;
}

const bySung = (a: Song, b: Song) =>
  (b.sung?.year ?? 0) - (a.sung?.year ?? 0) || a.p.title.localeCompare(b.p.title);

function songRow(s: Song, lib: SongBook, query: string | undefined, o: Options): string {
  const m = s.p.meta;
  const line = query && o.lyrics ? foundLine(s.p, query) : undefined;
  return [
    `"${s.p.title}"${m.author ? ` by ${m.author}` : ''}`,
    `id ${s.p.id}`,
    m.ccli ? `CCLI ${m.ccli}` : 'no CCLI number',
    m.key ? `key ${m.key}` : 'no key',
    ...(m.tempo ? [`${Math.round(m.tempo)} bpm`] : []),
    ...(m.time ? [m.time] : []),
    s.sung
      ? `last sung ${dayAt(s.sung.last, lib.timeZone)}${s.sung.key && !sameKey(s.sung.key, m.key) ? ` in ${s.sung.key}` : ''}, ${s.sung.year}× in the last year`
      : 'no record of being sung',
    hasChords(s.band) ? 'chord chart' : m.pdfs?.length ? 'PDF only' : 'no chart',
    ...(m.tags.length ? [`tags: ${m.tags.join(', ')}`] : []),
    ...(line ? [`${line.section}: "${line.line.trim()}"`] : []),
  ].join(' | ');
}

export function findSongs(lib: SongBook, q: SongQuery, o: Options): string {
  if (q.not_sung_since && !DAY.test(q.not_sung_since))
    throw new Ask('not_sung_since is a day, like 2026-10-01.');
  for (const k of q.keys ?? [])
    if (!parseKey(k)) throw new Ask(`"${k}" is not a key. Write them like G, Bb, F#m.`);
  const tag = q.tag && normalize(q.tag);
  const from = [...lib.songs.values()].filter((s) => {
    const m = s.p.meta;
    return (
      (!q.keys?.length || q.keys.some((k) => sameKey(k, m.key))) &&
      (q.tempo_min === undefined || (m.tempo ?? 0) >= q.tempo_min) &&
      (q.tempo_max === undefined || (!!m.tempo && m.tempo <= q.tempo_max)) &&
      (!tag || m.tags.some((t) => normalize(t) === tag)) &&
      (!q.not_sung_since || !s.sung || dayAt(s.sung.last, lib.timeZone) < q.not_sung_since) &&
      (q.has_chords === undefined || hasChords(s.band) === q.has_chords)
    );
  });
  const queries = q.queries?.filter((x) => x.trim()) ?? [];
  const most = q.limit ?? (queries.length > 1 ? 3 : 15);
  const list = (songs: Song[], query?: string) => {
    const shown = songs.slice(0, most).map((s) => `- ${songRow(s, lib, query, o)}`);
    if (songs.length > most)
      shown.push(`- and ${songs.length - most} more: narrow the search, or raise limit`);
    return shown;
  };
  if (!queries.length)
    return [
      `${from.length} of ${lib.songs.size} songs, most sung first:`,
      ...list([...from].sort(bySung)),
    ].join('\n');
  return queries
    .flatMap((query) => {
      const hits = from
        .flatMap((s) => {
          const at = fit(s, query);
          return at === undefined ? [] : [{ s, at }];
        })
        .sort((a, b) => a.at - b.at || bySung(a.s, b.s));
      // A title or a number that is exactly right leaves no room for the merely similar.
      const sure = hits.filter((h) => h.at <= 1);
      const songs = (sure.length ? sure : hits).map((h) => h.s);
      if (!songs.length)
        return [`"${query}": not in the library${from.length < lib.songs.size ? ' with these filters' : ''}`];
      const note = sure.length > 1 ? ` (${sure.length} versions: ask which one)` : '';
      return [`"${query}"${note}:`, ...list(songs, query)];
    })
    .join('\n');
}

/** A line with its chords where they are sung: "When [D]peace like a [G]river". */
function chorded(l: ShownLine): string {
  let out = '';
  let at = 0;
  for (const c of [...l.chords].sort((a, b) => a.at - b.at)) {
    const to = Math.min(c.at, l.text.length);
    out += `${l.text.slice(at, to)}[${c.c}]`;
    at = to;
  }
  return out + l.text.slice(at);
}

export function readSongs(lib: SongBook, q: { ids: string[]; chords?: boolean }, o: Options): string {
  return q.ids
    .map((id) => {
      const s = lib.songs.get(id);
      if (!s) return `${id}: there is no such song. ordo_find_songs gives the ids.`;
      const m = s.p.meta;
      const usual = planSong({ id, kind: 'presentation', presentationId: id }, s.band);
      const head = [
        `# ${songRow(s, lib, undefined, o)}`,
        ...(m.copyright ? [m.copyright] : []),
        `Usual order: ${orderText(usual) || 'none'}`,
        ...(m.variants?.length
          ? [`Also sung: ${m.variants.map((v) => `${v.name} in ${v.key}`).join(', ')}`]
          : []),
        ...(m.pdfs?.length
          ? [
              `PDFs (not readable here): ${m.pdfs.map((p) => `${p.name}${p.key ? ` in ${p.key}` : ''}`).join(', ')}`,
            ]
          : []),
      ];
      if (!o.lyrics)
        return [
          ...head,
          `Sections: ${s.band.sections.map((x) => x.label).join(', ')}`,
          'The words are turned off for assistants.',
        ].join('\n');
      const body = s.band.sections.flatMap((x) => [
        '',
        `[${x.label}]${x.band ? ' (band only, never on the screens)' : ''}`,
        ...x.lines.flatMap((l) => [
          ...(l.key ? [`(key ${l.key} from here)`] : []),
          ...(l.note ? [`(${l.note})`] : []),
          ...(l.bars && !q.chords ? [] : [q.chords ? chorded(l) : l.text]),
        ]),
      ]);
      return [...head, ...body].join('\n');
    })
    .join('\n\n');
}

// ---- plans ----

const dateOf = (p: Playlist) => (p.serviceDate && DAY.test(p.serviceDate) ? p.serviceDate : undefined);
const planName = (p: Playlist) =>
  `"${p.name}"${p.serviceDate ? `, ${p.serviceDate}` : ', no date'}${p.serviceTime ? ` ${p.serviceTime}` : ''} (id ${p.id})`;

/** `next`, `last`, a day, or an id. */
export function choosePlans(lib: SongBook, which: string, now: number): Playlist[] {
  const today = dayAt(now, lib.timeZone);
  const byTime = (a: Playlist, b: Playlist) =>
    `${dateOf(a)} ${a.serviceTime ?? ''}`.localeCompare(`${dateOf(b)} ${b.serviceTime ?? ''}`);
  const dated = lib.plans.filter(dateOf).sort(byTime);
  const on = (day: string | undefined) => dated.filter((p) => day && dateOf(p) === day);
  const coming = dated.filter((p) => dateOf(p)! >= today);
  const around = () =>
    coming.length
      ? `Coming up: ${coming.slice(0, 6).map(planName).join('; ')}.`
      : `No plan has a date from today (${today}) on. The latest: ${dated.slice(-3).map(planName).join('; ') || 'none'}.`;
  const found =
    which === 'next'
      ? on(coming[0] && dateOf(coming[0]))
      : which === 'last'
        ? on(dateOf(dated.filter((p) => dateOf(p)! < today).at(-1) ?? ({} as Playlist)))
        : DAY.test(which)
          ? on(which)
          : lib.plans.filter((p) => p.id === which);
  if (!found.length) throw new Ask(`No plan for "${which}". ${around()}`);
  return found;
}

function itemRow(lib: SongBook, it: PlaylistItem): string {
  const named = (id: string) => lib.media(id)?.name ?? 'a file that is gone';
  const deck = (id: string) => lib.presentation(id)?.title ?? 'a deck that Booth does not have';
  switch (it.kind) {
    case 'presentation': {
      const s = lib.bandSongs.get(it.presentationId);
      if (!s) return `Deck "${deck(it.presentationId)}"`;
      const p = planSong(it, s);
      return [
        `Song "${p.title}"`,
        songLine(p) || 'no key',
        `order ${orderText(p) || 'none'}${p.ownOrder ? ' (for this plan only)' : ''}`,
        ...(p.note ? [`note: ${p.note}`] : []),
        `song id ${p.song}`,
      ].join(' | ');
    }
    case 'media':
      return `Video or picture "${named(it.mediaId)}"`;
    case 'header':
      return `== ${it.title} ==${it.note ? ` ${it.note}` : ''}`;
    case 'timer':
      return 'Countdown';
    case 'trigger':
      return `Trigger "${it.title}"`;
    case 'loop':
      return `Loop ${it.title ? `"${it.title}" ` : ''}of ${it.entries.map((e) => `"${e.kind === 'media' ? named(e.mediaId) : deck(e.presentationId)}"`).join(', ') || 'nothing'}`;
  }
}

function findingText(f: PlanFinding, lib: SongBook): string {
  const file = 'mediaId' in f ? `"${lib.media(f.mediaId)?.name ?? f.mediaId}"` : '';
  switch (f.what) {
    case 'deck_missing':
      return 'the deck is gone or not shared with Booth. Its owner shares it with Booth in Decks, or take the item out';
    case 'media_missing':
      return 'a file it uses is gone. Choose another in Booth';
    case 'media_failed':
      return `${file} could not be converted. Add it again in Booth`;
    case 'media_pending':
      return `${file} is still being converted. Look again in a few minutes`;
    case 'loop_empty':
      return 'the loop has nothing in it';
    case 'slides_hidden':
      return `${f.n} ${f.n === 1 ? 'slide is' : 'slides are'} hidden for this service, as somebody chose`;
    case 'no_service_time':
      return 'the plan has no service time, which its countdown needs';
    default:
      return f.what.replaceAll('_', ' ');
  }
}
function lackText(l: Lack): string {
  switch (l.k) {
    case 'chart':
      return 'no chord chart and no PDF. Import the ChordPro file in Booth';
    case 'words':
      return 'words only';
    case 'key':
      return 'no key. Until it has one, its chart cannot be transposed';
    case 'pdfKey':
      return `no PDF in ${l.key}`;
    case 'leavesOut':
      return `this order leaves out ${l.sections.join(', ')}`;
    case 'marks':
      return `the PDF "${l.name}" has no marks, so it is turned by hand`;
    case 'link':
      return `the recording "${l.name}" was reported as not opening`;
    case 'wrong':
      return `marked as wrong ${l.n}×`;
  }
}

export function readPlan(lib: SongBook, which: string, o: Options): string {
  return choosePlans(lib, which, o.now)
    .map((p) => onePlan(lib, p))
    .join('\n\n');
}

function onePlan(lib: SongBook, p: Playlist): string {
  let n = 0;
  const place = new Map<string, string>();
  const rows = p.items.map((it) => {
    if (it.kind === 'header') return itemRow(lib, it);
    place.set(it.id, `${++n}.`);
    return `${n}. ${itemRow(lib, it)}${it.skipped ? ' | SKIPPED' : ''}`;
  });
  const findings = planReadiness(p, { presentation: lib.presentation, media: lib.media });
  const said = (level: PlanFinding['level']) =>
    findings
      .filter((f) => f.level === level)
      .map((f) => `- ${place.get(f.itemId) ?? ''} ${findingText(f, lib)}`);
  const lacks = lacksOf(p, lib.bandSongs).map(
    (l) => `- ${place.get(l.item) ?? ''} ${l.title}: ${lackText(l)}`,
  );
  const told = p.band?.told;
  const changed = told
    ? changesSince(told.songs, toldNow(p, lib.bandSongs)).map((c) => `- ${changeText(c)}`)
    : [];
  const maybe = (p.band?.maybe ?? []).flatMap((id) => lib.songs.get(id)?.p.title ?? []);
  const block = (title: string, lines: string[]) => (lines.length ? ['', title, ...lines] : []);
  return [
    `# Plan ${planName(p)}`,
    p.band?.ready
      ? `Marked "Ready for the band"${p.band.ready.by ? ` by ${p.band.ready.by}` : ''}.`
      : 'Being planned: not yet marked "Ready for the band".',
    ...(rows.length ? rows : ['The plan is empty.']),
    ...(maybe.length ? ['', `Maybe (the band does not see these): ${maybe.join(', ')}`] : []),
    ...block('Must be settled before Go live:', said('stop')),
    ...block('To check:', said('check')),
    ...block('For the band:', lacks),
    ...block('Changed since the band was told:', changed),
    ...block('Good to know:', said('note')),
    '',
    'Not looked at here: fonts, lights, looks and music lists. Booth says whether those are ready.',
  ].join('\n');
}
