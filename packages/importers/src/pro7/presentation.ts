import {
  type Arrangement,
  newId,
  parseSectionLabel,
  type Presentation,
  type Section,
  type Slide,
} from '@ordo/domain';
import { FontUsage, type Pro7FontUse } from '../font-usage.ts';
import type { Pro7MacroUse, Pro7MidiUse, Pro7TimerUse } from '../pro7-config.ts';
import type { Pro7MusicUse } from '../pro7-music.ts';
import type { Msg } from '../proto.ts';
import { type Ctx, type ImportLogEntry, note, skip } from '../pro7-context.ts';
import type { MediaResolver } from './media.ts';
import { PRO7_KEEP_ON } from '@ordo/domain/serviceOrder.ts';
import { uuidOf } from './ids.ts';
import { keptHotKey, slideFromCue } from './slide.ts';
import { colorOf } from '../pro7-paint.ts';
import { basename, pro7UrlPath, stripExt } from './paths.ts';
import { cutNote } from '../pro7-overflow.ts';
import { sanitizePresentation } from '../sanitize.ts';

/*
 * A `.pro` document as a presentation: its groups, arrangements and slides.
 */

/**
 * A short form for a group name ordo does not know: initials of a multi-word name, else the first two
 * letters (`COPYRIGHT` → `CO`, `BLANK` → `BL`), never the single letter a known label uses (`C`, `B`).
 */
function initials(label: string): string {
  const words = label.split(/[\s\-_/]+/).filter(Boolean);
  const num = /(\d+)$/.exec(label)?.[1] ?? '';
  const alpha = words.filter((w) => !/^\d+$/.test(w));
  let letters =
    alpha.length >= 2
      ? alpha
          .map((w) => w[0]!.toUpperCase())
          .join('')
          .slice(0, 3)
      : (alpha[0] ?? label)
          .replace(/[^\p{L}\p{N}]/gu, '')
          .slice(0, 2)
          .toUpperCase();
  if (!letters) letters = 'X';
  return letters + num;
}

/** Section label and short form for a ProPresenter group name; unknown labels are kept as typed. */
export function sectionLabelFor(name: string | undefined): { label: string; short: string; known: boolean } {
  const raw = (name ?? '').trim();
  if (!raw) return { label: 'Slides', short: 'S', known: false };
  const p = parseSectionLabel(raw);
  if (p) return { ...p, known: true };
  return { label: raw, short: initials(raw), known: false };
}

/**
 * What was skipped although people would have seen or heard it, or the operator reads it: a warning, which the
 * import card shows. The rest (macros, looks, stage layouts, transitions) is only in the log. A new `skip` of
 * content belongs here: pictures, playlist headers and playlist slots were each lost for months behind an 'info'.
 */
const LOST = new Set([
  'audio cues',
  'live video cues',
  'live video, web and audio elements',
  'additional media actions on one slide',
  'additional videos on one slide (shown still)',
  'media without a file',
  'props',
  'prop slides',
  'messages',
  'external presentations',
  'presentation document actions',
  'shapes',
  'presentation notes',
  'unknown actions',
  'links to an element that is not on the slide (the text is as last saved)',
]);

export type Pro7PresentationResult = {
  presentation: Presentation;
  /** ProPresenter UUID of the document (for playlists). */
  pro7Uuid?: string;
  /** Document name and cue count as stored, for telling a copy from a second reference to one document. */
  name: string;
  cueCount: number;
  /** ProPresenter arrangement UUID to ordo arrangement id. */
  arrangementIds: Map<string, string>;
  arrangementNames: Map<string, string>;
  /** The font families of its text. */
  fonts: Pro7FontUse[];
  macroUses: Pro7MacroUse[];
  musicUses: Pro7MusicUse[];
  timerUses: Pro7TimerUse[];
  midiUses: Pro7MidiUse[];
};

/** Map a decoded rv.data.Presentation to an ordo presentation. */
export function mapPresentation(
  doc: Msg,
  opts: {
    item: string;
    log: ImportLogEntry[];
    media: MediaResolver;
    fileName?: string;
    id?: string;
    exportCompat?: boolean;
    /** 0.16.0 SO-3; absent: `PRO7_KEEP_ON`. */
    keep?: boolean;
  },
): Pro7PresentationResult {
  const ctx: Ctx = {
    keep: opts.keep ?? PRO7_KEEP_ON,
    item: opts.item,
    log: opts.log,
    media: opts.media,
    skipped: new Map(),
    approximated: new Map(),
    fonts: new FontUsage(),
    cut: new Set(),
    byProPresenter: (doc.applicationInfo as Msg | undefined)?.application === 'APPLICATION_PROPRESENTER',
    clearsBackground: new WeakSet(),
    macros: [],
    music: [],
    timers: [],
    midi: [],
  };
  const cuesById = new Map<string, Msg>();
  for (const c of (doc.cues ?? []) as Msg[]) {
    const id = uuidOf(c.uuid);
    if (id) cuesById.set(id, c);
  }
  const used = new Set<string>();
  const sections: Section[] = [];
  const sectionByGroup = new Map<string, string>();
  let knownLabels = 0;
  for (const cg of (doc.cueGroups ?? []) as Msg[]) {
    const group = (cg.group ?? {}) as Msg;
    const lbl = sectionLabelFor(group.name);
    if (lbl.known) knownLabels++;
    const slides: Slide[] = [];
    for (const cid of (cg.cueIdentifiers ?? []) as Msg[]) {
      const id = uuidOf(cid);
      if (!id) continue;
      const cue = cuesById.get(id);
      if (!cue) {
        note(ctx, 'warn', `group "${lbl.label}" references a missing cue ${id}`);
        continue;
      }
      // A cue listed twice (in one group or across groups) is one slide, at its first place.
      if (used.has(id)) continue;
      used.add(id);
      const s = slideFromCue(cue, ctx, doc.background as Msg | undefined);
      if (s) slides.push(s);
    }
    const section: Section = { id: newId(), label: lbl.label, short: lbl.short, slides };
    if (ctx.keep) {
      const c = colorOf(group.color as Msg | undefined);
      if (c) section.color = c;
      const hk = keptHotKey(ctx, group.hotKey as Msg | undefined, lbl.label);
      if (hk) section.hotKey = hk;
    }
    sections.push(section);
    const gid = uuidOf(group.uuid);
    if (gid) sectionByGroup.set(gid, section.id);
  }
  // Cues that belong to no group still become slides, in document order.
  const loose: Slide[] = [];
  for (const [id, cue] of cuesById) {
    if (used.has(id)) continue;
    const s = slideFromCue(cue, ctx, doc.background as Msg | undefined);
    if (s) loose.push(s);
  }
  if (loose.length) {
    sections.push({ id: newId(), label: 'Slides', short: 'S', slides: loose });
    if (sections.length > 1) note(ctx, 'info', `${loose.length} slide(s) outside any group put in "Slides"`);
  }

  // Arrangements; ProPresenter's selected arrangement first so it is the default.
  const arrangementIds = new Map<string, string>();
  const arrangementNames = new Map<string, string>();
  const arrangements: Arrangement[] = [];
  const selected = uuidOf(doc.selectedArrangement);
  for (const a of (doc.arrangements ?? []) as Msg[]) {
    const sectionIds: string[] = [];
    for (const g of (a.groupIdentifiers ?? []) as Msg[]) {
      const gid = uuidOf(g);
      const sid = gid ? sectionByGroup.get(gid) : undefined;
      if (sid) sectionIds.push(sid);
      else note(ctx, 'warn', `arrangement "${a.name ?? ''}" references a missing group`);
    }
    const arr: Arrangement = { id: newId(), name: (a.name as string) || 'Arrangement', sectionIds };
    const pid = uuidOf(a.uuid);
    if (pid) arrangementIds.set(pid, arr.id);
    if (arr.name && !arrangementNames.has(arr.name.toLowerCase()))
      arrangementNames.set(arr.name.toLowerCase(), arr.id);
    if (pid && pid === selected) arrangements.unshift(arr);
    else arrangements.push(arr);
  }
  if (arrangements.length === 0) {
    arrangements.push({ id: newId(), name: 'Default', sectionIds: sections.map((s) => s.id) });
  }

  // Background media keeps running from the slide that starts it until a slide clears it or starts another
  // (in the document's slide order): each slide gets the background it would show in ProPresenter.
  const allSlides = sections.flatMap((s) => s.slides);
  let backgroundMediaId: string | undefined;
  if (!opts.exportCompat) {
    let running: string | undefined;
    for (const sl of allSlides) {
      if (sl.backgroundMediaId) running = sl.backgroundMediaId;
      else if (ctx.clearsBackground.has(sl)) {
        // Also where nothing of this document runs: the item before it may have left a background running.
        sl.clearBackground = true;
        running = undefined;
      } else if (running) sl.backgroundMediaId = running;
    }
    // One background on every slide becomes the presentation background.
    const bgs = new Set(allSlides.map((s) => s.backgroundMediaId).filter((x): x is string => !!x));
    if (bgs.size === 1 && allSlides.length > 0 && allSlides.every((s) => s.backgroundMediaId)) {
      const [only] = bgs;
      backgroundMediaId = only;
      for (const s of allSlides) delete s.backgroundMediaId;
    }
  }
  if (doc.transition) skip(ctx, 'presentation transition');
  if (doc.timeline?.cues?.length || doc.timeline?.cuesV2?.length || doc.timeline?.audioAction)
    skip(ctx, 'timelines');
  // Every ProPresenter slide carries an empty chord-chart URL (platform only); only a real file counts.
  if (pro7UrlPath(doc.chordChart as Msg | undefined)) skip(ctx, 'chord charts');
  if (typeof doc.notes === 'string' && doc.notes.trim()) skip(ctx, 'presentation notes');

  const ccli = (doc.ccli ?? {}) as Msg;
  const rawDocName = typeof doc.name === 'string' ? doc.name.trim() : '';
  const docNameIsUntitled = !rawDocName || rawDocName.toLowerCase() === 'untitled';
  const songTitle = typeof ccli.songTitle === 'string' ? ccli.songTitle.trim() : '';
  const fileTitle = opts.fileName ? stripExt(basename(opts.fileName)) : '';
  const title =
    (!docNameIsUntitled ? rawDocName : undefined) || songTitle || fileTitle || rawDocName || 'Untitled';
  // ProPresenter's publisher field usually starts with the year already ("2012 Hillsong Music").
  const publisher = String(ccli.publisher ?? '').trim();
  const year = ccli.copyrightYear ? String(ccli.copyrightYear) : '';
  const copyright = (year && !publisher.startsWith(year) ? `${year} ${publisher}` : publisher).trim();
  const isSong = !!ccli.songNumber || (sections.length > 0 && knownLabels >= Math.ceil(sections.length / 2));
  const meta: Presentation['meta'] = { tags: [] };
  // Author and artist credits are both kept when they differ ("John Newton" / "Chris Tomlin").
  const credits = [ccli.author, ccli.artistCredits]
    .map((x) => (typeof x === 'string' ? x.trim() : ''))
    .filter((x, i, arr) => x && arr.indexOf(x) === i);
  if (credits.length) meta.author = credits.join(' / ');
  if (ccli.songNumber) meta.ccli = String(ccli.songNumber);
  if (copyright) meta.copyright = copyright;
  const key =
    (doc.music as Msg | undefined)?.userMusicKey ||
    (doc.music as Msg | undefined)?.originalMusicKey ||
    doc.musicKey;
  if (typeof key === 'string' && key) meta.key = key;
  if (typeof doc.category === 'string' && doc.category) meta.tags.push(doc.category);

  const cut = allSlides.flatMap((s, i) => (s.objects.some((o) => ctx.cut.has(o.id)) ? [i + 1] : []));
  if (cut.length) note(ctx, 'info', cutNote(cut));
  for (const [what, count] of ctx.approximated) note(ctx, 'info', `${what} (${count})`);
  for (const [what, count] of ctx.skipped)
    note(ctx, LOST.has(what) ? 'warn' : 'info', `skipped ${what} (${count})`);

  const slideCount = allSlides.length;
  const presentation: Presentation = {
    id: opts.id ?? newId(),
    rev: 1,
    title,
    kind: isSong ? 'song' : 'slides',
    meta,
    sections,
    arrangements,
    source: { kind: 'pro7' },
    archived: false,
  };
  if (backgroundMediaId) presentation.backgroundMediaId = backgroundMediaId;
  sanitizePresentation(presentation);
  note(
    ctx,
    slideCount === 0 ? 'warn' : 'info',
    `imported "${title}": ${sections.length} section(s), ${slideCount} slide(s), ${arrangements.length} arrangement(s)`,
  );
  return {
    presentation,
    pro7Uuid: uuidOf(doc.uuid),
    name: typeof doc.name === 'string' ? doc.name.trim() : '',
    cueCount: Array.isArray(doc.cues) ? doc.cues.length : 0,
    arrangementIds,
    arrangementNames,
    fonts: ctx.fonts.list(),
    macroUses: ctx.macros.map((m) => ({ presentationId: presentation.id, ...m })),
    musicUses: ctx.music.map((m) => ({ presentationId: presentation.id, ...m })),
    timerUses: ctx.timers.map((t) => ({ presentationId: presentation.id, ...t })),
    midiUses: ctx.midi.map((m) => ({ presentationId: presentation.id, ...m })),
  };
}
