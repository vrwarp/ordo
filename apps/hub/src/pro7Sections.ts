import {
  decksOf,
  type HeaderPart,
  type ItemAction,
  type PartField,
  partDoes,
  type Playlist,
  type PlaylistItem,
  SERVICE_PART_KINDS,
  type ServicePart,
  type ServicePartKind,
  type SectionsIn,
  type SectionsOffer,
  TRIGGER_ACTIONS_MAX,
  type TriggerAction,
} from '@ordo/domain';

/*
 * The headings of imported playlists as sections (design/47 §8). ProPresenter hangs what a section does on slides: on empty
 * ones after its heading, and on the first slide of what comes next. Which macro belongs to a heading is what is found
 * under it most often, because a song has its macro with it in whatever set it is sung.
 */

/** What one macro of a slide does, or what the slide does without one. */
export type Pro7Unit = { id: string; name: string; actions: TriggerAction[]; unknown?: true };
export type Pro7Deck = {
  /** Those of its first slide; of a trigger deck, those of the slide that has some. */
  units: Pro7Unit[];
  /** A stage timer that a later slide starts. */
  timer?: Extract<TriggerAction, { do: 'stageTimer' }>;
  song: boolean;
  /** Nothing on it: it is there for what it does. */
  trigger: boolean;
};

/** `Map.groupBy`, which this TypeScript target has not. */
export function groupBy<T>(of: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of of) {
    const has = out.get(key(x));
    if (has) has.push(x);
    else out.set(key(x), [x]);
  }
  return out;
}

/** The presentation an item shows; '' for one that shows none. */
export const deckIdOf = (it: PlaylistItem | undefined): string =>
  (it && decksOf(it)[0]?.presentationId) ?? '';

export const doesAny = (units: readonly Pro7Unit[], what: TriggerAction['do']): boolean =>
  units.some((u) => u.actions.some((a) => a.do === what));
/** What the slide does by itself (`Slide.clearBackground`), wherever it is. */
export const ofSlide = (a: TriggerAction): boolean => a.do === 'clear' && a.what === 'background';

/** One of each but the lights, which can be several: the first counts, and starting music goes before fading it. */
function together(units: readonly Pro7Unit[]): TriggerAction[] {
  const all = units.flatMap((u) => u.actions);
  const plays = all.some((a) => a.do === 'music' && a.play);
  const seen = new Set<string>();
  return all.filter((a) => {
    if (a.do === 'music' && plays && !a.play) return false;
    const key = a.do === 'lights' ? `lights ${a.presetId}` : a.do === 'clear' ? `clear ${a.what}` : a.do;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export const rowActions = (units: readonly Pro7Unit[]): TriggerAction[] =>
  together(units).slice(0, TRIGGER_ACTIONS_MAX);
/** The timer and the countdown of an item have fields of their own, and its slide clears the background. */
export const itemActions = (units: readonly Pro7Unit[]): ItemAction[] =>
  together(units)
    .filter(
      (a): a is ItemAction =>
        a.do === 'lights' ||
        a.do === 'stageLook' ||
        a.do === 'music' ||
        (a.do === 'clear' && a.what === 'messages'),
    )
    .slice(0, TRIGGER_ACTIONS_MAX);

/** A heading without its time and what is in brackets: "Worship-9:30a" is "Worship". */
export function headingName(title: string): string {
  return title
    .replace(/[([{].*?[)\]}]/g, ' ')
    .replace(/\b\d{1,2}([:.]\d{2})?\s*([ap]\.?m?\.?)(?![\p{L}\d])/giu, ' ')
    .replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:|,@/]+|[\s\-–—:|,@/]+$/g, '');
}
const keyOf = (title: string) => headingName(title).toLowerCase();

/** What a heading is by its name; the later ones hold words of the earlier ones ("Post-service worship" is after). */
const NAMES: readonly [ServicePartKind, RegExp][] = [
  ['after', /\b(post|after|end of|closing|dismissal|exit)\b/i],
  ['before', /\b(pre|before|countdown|walk[- ]?in|gathering)\b/i],
  ['announcements', /\b(announcements?|news|notices)\b/i],
  ['sermon', /\b(sermon|message|teaching|preaching|homily|word)\b/i],
  ['worship', /\b(worship|praise|songs?|singing|music)\b/i],
];
export const kindOfHeading = (name: string): ServicePartKind | undefined =>
  NAMES.find(([, words]) => words.test(name))?.[0];

type Fields = Partial<Pick<ServicePart, PartField>>;
function fieldsOf(units: readonly Pro7Unit[], kind: ServicePartKind): Fields {
  const out: Fields = {};
  for (const a of together(units)) {
    if (a.do === 'lights') out.presetId ??= a.presetId;
    if (a.do === 'stageLook') out.stageLookId ??= a.lookId;
    if (a.do === 'stageTimer') out.minutes ??= Math.min(600, Math.max(1, Math.round(a.lengthMs / 60_000)));
    if (a.do === 'music' && a.play) out.musicId ??= a.play;
  }
  const { fields } = SERVICE_PART_KINDS[kind];
  return Object.fromEntries(Object.entries(out).filter(([f]) => fields.includes(f as PartField)));
}
const countdownOf = (units: readonly Pro7Unit[]): string | undefined => {
  for (const a of units.flatMap((u) => u.actions))
    if (a.do === 'countdown' && a.timer.kind === 'countdownTo') return a.timer.timeOfDay;
  return undefined;
};

/** The set of units found most often; of several, the one found first. */
function mostOften(of: readonly Pro7Unit[][]): Pro7Unit[] {
  const n = new Map<string, { units: Pro7Unit[]; n: number }>();
  for (const units of of) {
    if (!units.length) continue;
    const key = units.map((u) => u.id).join(' ');
    const has = n.get(key);
    if (has) has.n++;
    else n.set(key, { units, n: 1 });
  }
  return [...n.values()].reduce<{ units: Pro7Unit[]; n: number }>((a, b) => (b.n > a.n ? b : a), {
    units: [],
    n: 0,
  }).units;
}

/** One heading in one playlist, and what was found under it. */
type Heading = {
  playlist: Playlist;
  id: string;
  name: string;
  /** The trigger decks right after it, by their rows. */
  rows: { id: string; units: Pro7Unit[] }[];
  /** What the first slide of the item after them does. */
  next: Pro7Unit[];
  song: boolean;
};

/**
 * What to offer: a section for each heading that ordo knows or that has something to do. `ask` is false when all of it was
 * agreed to before. Undefined: nothing under any heading does anything. `playlists` have their trigger rows already.
 */
export function headingSections(
  playlists: readonly Playlist[],
  decks: ReadonlyMap<string, Pro7Deck>,
  parts: readonly ServicePart[],
  rowUnits: ReadonlyMap<string, Pro7Unit[]>,
): { offer: Omit<SectionsOffer, 'steps'>; ask: boolean } | undefined {
  const known = (units: readonly Pro7Unit[]) => units.filter((u) => !u.unknown);
  const headings: Heading[] = [];
  for (const playlist of playlists)
    playlist.items.forEach((it, i) => {
      if (it.kind !== 'header') return;
      const h: Heading = {
        playlist,
        id: it.id,
        name: headingName(it.title),
        rows: [],
        next: [],
        song: false,
      };
      let j = i + 1;
      for (; playlist.items[j]?.kind === 'trigger'; j++) {
        const { id } = playlist.items[j]!;
        const units = known(rowUnits.get(id) ?? []);
        if (units.length) h.rows.push({ id, units });
      }
      const deck = decks.get(deckIdOf(playlist.items[j]));
      if (deck) {
        h.next = known(deck.units);
        h.song = deck.song;
      }
      if (h.name) headings.push(h);
    });

  const offered: ServicePart[] = [];
  const at = new Map<string, SectionsIn>();
  /** The macros that a section does now, wherever they are. */
  const done = new Set<string>();
  const kinds = new Map<string, ServicePartKind>();
  let ask = false;
  let any = false;
  for (const [key, of] of groupBy(headings, (h) => keyOf(h.name))) {
    const stored = parts.find((p) => p.name.trim().toLowerCase() === key);
    const rows = mostOften(of.map((h) => h.rows.flatMap((r) => r.units)));
    const found = rows.length > 0 || of.some((h) => h.next.length > 0);
    const kind = stored?.kind ?? kindOfHeading(of[0]!.name) ?? (found ? 'other' : undefined);
    if (!kind) continue;
    any ||= found;
    const before = new Set(stored?.imported);
    const agreed = [...before].filter((x) => x.startsWith(`${key}=`)).map((x) => x.slice(key.length + 1));
    // Once agreed, what a song brings along does not count any more.
    const usual = agreed.length ? [] : [...rows, ...mostOften(of.map((h) => h.next))];
    const proposed = fieldsOf(usual, kind);
    const free = () =>
      parts.find(
        (p) =>
          p.kind === kind &&
          !p.imported &&
          !(p.presetId || p.stageLookId || p.minutes || p.musicId) &&
          !offered.some((o) => o.id === p.id) &&
          !headings.some((h) => keyOf(h.name) === p.name.trim().toLowerCase()),
      );
    const place = stored ?? free();
    let id = place?.id ?? `pro7-part-${key.replace(/[^a-z0-9]+/g, '-').slice(0, 60)}`;
    while (!place && (parts.some((p) => p.id === id) || offered.some((p) => p.id === id))) id += '-2';
    // What somebody set in ordo stays.
    const part: ServicePart = { ...proposed, ...stored, id, kind, name: stored?.name ?? of[0]!.name };
    const says = new Set(before);
    const usualIds = new Set(agreed.length ? agreed : usual.map((u) => u.id));
    for (const u of usualIds) says.add(`${key}=${u}`);
    if (!usualIds.size) says.add(`${key}=`);
    for (const h of of) {
      const own = [...h.rows.flatMap((r) => r.units), ...(h.song ? [] : h.next)];
      const other = own.filter((u) => !usualIds.has(u.id));
      const here: HeaderPart = { typeId: id };
      if (other.length) {
        // A row that is not there does what it does in the other playlists.
        const all = h.rows.length ? own : [...(agreed.length ? [] : rows), ...own];
        for (const [f, v] of Object.entries(fieldsOf(agreed.length ? other : all, kind)))
          if (part[f as PartField] !== v) Object.assign(here, { [f]: v });
        for (const u of other) says.add(`${key}~${u.id}`);
      }
      for (const u of [...own, ...usual]) done.add(u.id);
      const inIt: SectionsIn = at.get(h.playlist.id) ?? {
        playlistId: h.playlist.id,
        headers: [],
        rows: [],
        items: [],
      };
      at.set(h.playlist.id, inIt);
      inIt.headers.push({ id: h.id, part: here });
      for (const r of h.rows) {
        const keep = rowActions(r.units).filter((a) => !partDoes(kind, a));
        inIt.rows.push({ id: r.id, ...(keep.length ? { keep } : {}) });
      }
      const to = kind === 'before' ? (countdownOf(own) ?? countdownOf(usual)) : undefined;
      if (to && !inIt.serviceTime) inIt.serviceTime = to;
      kinds.set(h.id, kind);
    }
    for (const u of agreed) done.add(u);
    if (says.size > before.size) {
      ask = true;
      part.imported = [...says].slice(0, 200);
    }
    offered.push(part);
  }
  if (!any) return undefined;

  for (const playlist of playlists) {
    const to = at.get(playlist.id);
    if (!to) continue;
    let kind: ServicePartKind | undefined;
    const time = playlist.serviceTime ?? to.serviceTime;
    for (const it of playlist.items) {
      if (it.kind === 'header') kind = kinds.get(it.id);
      if (it.kind !== 'presentation') continue;
      const deck = decks.get(it.presentationId);
      const units = deck?.units ?? [];
      const gone = units.filter((u) => done.has(u.id));
      const countdown =
        kind === 'before' &&
        it.countdownTimer?.kind === 'countdownTo' &&
        it.countdownTimer.timeOfDay === time;
      if (!gone.length && !countdown) continue;
      const left = units.filter((u) => !done.has(u.id));
      const timer = !kind || SERVICE_PART_KINDS[kind].fields.includes('minutes');
      const keep = itemActions([
        ...left,
        ...(kind ? gone.map((u) => ({ ...u, actions: u.actions.filter((a) => !partDoes(kind!, a)) })) : []),
      ]);
      to.items.push({
        id: it.id,
        ...(keep.length ? { keep } : {}),
        ...((timer && doesAny(gone, 'stageTimer') && !doesAny(left, 'stageTimer')) || countdown
          ? { timer: true as const }
          : {}),
        ...(countdown ? { countdown: true as const } : {}),
      });
    }
  }
  return { offer: { parts: offered, playlists: [...at.values()] }, ask };
}
