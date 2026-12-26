/**
 * What the operator says and offers about a font match (`@ordo/domain` standins.ts), pure: the one rule behind the
 * import cards, the PowerPoint report, the Fonts page and the font picker. It reads the shared table, the library's
 * rows and what this session may do, never an import's result, so an import of last year gets the same offer.
 */
import {
  closestFor,
  type Font,
  type FontMatchFace,
  matchFor,
  matchIncluded,
  matchIsFont,
  matchNames,
  realFonts,
  standInNames,
  standInsFor,
  visibleFonts,
} from '@ordo/domain';
import { metricCompatible } from '@ordo/renderer/text/metricFamilies.ts';

/** How the operator compares family names (as the hub and the table do). */
export const fontKey = (family: string): string => family.trim().toLowerCase();

/**
 * What the hub does for one family (`services/fontMatches.ts`): the request of this device, or a job another device or
 * an earlier visit started, while it runs; then its failure.
 */
export type MatchEntry = {
  /** This request, so that the end of an earlier one never changes a later one's row. */
  id: number;
  phase: 'adding' | 'cancelling' | 'undoing' | 'failed' | 'undo-failed';
  /** The hub's job is queued: during a service it waits for the end. */
  queued?: boolean;
  /** The hub job's progress, known once a download takes longer than a moment. */
  progress?: number;
  /** Why the last press failed ('adding': the match could not be cancelled and is still on its way). */
  error?: string;
};
export type MatchEntries = Readonly<Record<string, MatchEntry>>;

/** Where a family a presentation asks for stands. `names`: the families it is, or would be, drawn with. */
export type FontStand =
  /** The font itself is on the hub. */
  | { k: 'real' }
  /** Drawn with a match. */
  | { k: 'matched'; names: string[]; undoing?: boolean; error?: string }
  /** A match is on its way. `waiting`: only once the running service has ended. */
  | {
      k: 'adding';
      names: string[];
      progress?: number;
      waiting?: boolean;
      cancelling?: boolean;
      error?: string;
    }
  /** A match can be used. `included`: its files come with ordo, so nothing is downloaded. */
  | { k: 'offer'; names: string[]; included?: boolean; error?: string }
  /** A font of the hub draws it already, as closely as any free font. */
  | { k: 'closest'; name: string }
  /** Only the font itself helps. */
  | { k: 'none' };

/**
 * Where `family` stands. `may`: this hub adds matches and this session may ask for one (without it nothing is offered,
 * but a match in use is still named). `live`: a service runs. The rows decide what is done, so a reload and another device say the same.
 */
export function fontStand(
  family: string,
  o: { fonts: readonly Font[]; may: boolean; live?: boolean; entry?: MatchEntry },
): FontStand {
  const k = fontKey(family);
  const { entry } = o;
  if (realFonts(o.fonts).some((f) => !f.scope && fontKey(f.family) === k)) return { k: 'real' };
  const names = standInNames(o.fonts, family);
  if (names.length)
    return {
      k: 'matched',
      names,
      ...(entry?.phase === 'undoing' ? { undoing: true } : {}),
      ...(entry?.phase === 'undo-failed' ? { error: entry.error ?? 'unknown error' } : {}),
    };
  const match = matchFor(family);
  if (match && o.may) {
    const own = matchNames(match);
    if (entry?.phase === 'adding' || entry?.phase === 'cancelling') {
      const waiting = entry.queued && o.live;
      return {
        k: 'adding',
        names: own,
        ...(waiting ? { waiting } : entry.progress === undefined ? {} : { progress: entry.progress }),
        ...(entry.phase === 'cancelling' ? { cancelling: true } : {}),
        ...(entry.error ? { error: entry.error } : {}),
      };
    }
    return {
      k: 'offer',
      names: own,
      ...(matchIncluded(match) ? { included: true } : {}),
      ...(entry?.phase === 'failed' ? { error: entry.error ?? 'unknown error' } : {}),
    };
  }
  const closest = closestFor(family);
  if (closest && realFonts(o.fonts).some((f) => !f.scope && fontKey(f.family) === fontKey(closest)))
    return { k: 'closest', name: closest };
  return { k: 'none' };
}

/** The families only an upload or Google Fonts can help: neither matched nor drawn as closely as can be already. */
export const mayBeOnGoogle = (families: readonly string[]): string[] =>
  families.filter((f) => !matchFor(f) && !closestFor(f));

/** Whether a family's match is the missing font itself (`matchIsFont`), which comes with ordo: no text says 'close'. */
export function isOwnCopy(family: string): boolean {
  const match = matchFor(family);
  return !!match && matchIsFont(match);
}

/** What a matched family is drawn with, after 'drawn with': 'Geom and Nunito Sans', or the copy that comes with ordo. */
export const drawnWithText = (family: string, names: readonly string[]): string =>
  isOwnCopy(family) ? 'the copy that comes with ordo' : namesText(names);

/**
 * Whether every font of a match has the missing family's own widths (Gelasio for Georgia): its lines break where the
 * font's own would, so only the letters differ.
 */
export function sameLineBreaks(family: string, names: readonly string[]): boolean {
  return names.length > 0 && names.every((n) => metricCompatible(family, n));
}

/** 'Geom', 'Geom and Nunito Sans'. */
export function namesText(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** A press that lands this soon after a row's button changed was meant for what it said before. */
export const DOUBLE_PRESS_MS = 600;

/**
 * What a press on a match's one button does. Nothing while it works, while a service runs (`blocked`), or just after
 * the button changed (`sinceMs`): the second press of a double press never undoes what the first one did. 'undo' also
 * cancels a match that is still on its way.
 */
export function pressOf(
  stand: FontStand,
  o: { blocked: boolean; sinceMs: number },
): 'use' | 'undo' | undefined {
  if (o.blocked || o.sinceMs < DOUBLE_PRESS_MS) return undefined;
  if (stand.k === 'offer') return 'use';
  if (stand.k === 'adding') return stand.cancelling ? undefined : 'undo';
  return stand.k === 'matched' && !stand.undoing ? 'undo' : undefined;
}

/** The button that adds every match of a list at once, or undefined while fewer than two are left to add. */
export type MatchAll = { label: string; families: string[]; running: boolean };

/**
 * `rows`: the families the list is about, also those of `batch` it no longer shows. `batch`: the families (`fontKey`)
 * of the last 'Use all'. While one of them is on its way the button counts them; once every family still offered has
 * failed, it says 'again'.
 */
export function matchAllOf(
  rows: readonly { family: string; stand: FontStand }[],
  batch: readonly string[],
): MatchAll | undefined {
  const asked = rows.filter((r) => batch.includes(fontKey(r.family)));
  const waiting = asked.filter((r) => r.stand.k === 'adding').length;
  if (waiting > 0 && asked.length > 1)
    return {
      label: `Adding matches: ${asked.length - waiting} of ${asked.length}`,
      families: [],
      running: true,
    };
  const open = rows.filter((r) => r.stand.k === 'offer');
  if (open.length < 2) return undefined;
  const again = open.every((r) => r.stand.k === 'offer' && r.stand.error);
  return {
    label: again ? `Try ${open.length} again` : `Use all ${open.length} matches`,
    families: open.map((r) => r.family),
    running: false,
  };
}

/** A matched family of the Fonts page: what draws it, and each of its faces once (a face can come in many files). */
export type MatchedFamily = { family: string; names: string[]; faces: FontMatchFace[] };

export function matchedFamilies(fonts: readonly Font[]): MatchedFamily[] {
  const visible = visibleFonts(fonts);
  const seen = new Map<string, string>();
  for (const f of visible)
    if (f.standIn && !seen.has(fontKey(f.family))) seen.set(fontKey(f.family), f.family);
  return [...seen.values()]
    .map((family) => {
      const faces = new Map<string, FontMatchFace>();
      for (const f of standInsFor(visible, family))
        faces.set(`${f.weight} ${f.style}`, {
          weight: f.weight,
          family: f.standIn!.family,
          faceWeight: f.standIn!.weight,
          ...(f.style === 'italic' ? { style: f.style } : {}),
        });
      return {
        family,
        names: standInNames(visible, family),
        faces: [...faces.values()].sort(
          (a, b) => a.weight - b.weight || Number(a.style === 'italic') - Number(b.style === 'italic'),
        ),
      };
    })
    .sort((a, b) => a.family.localeCompare(b.family));
}

/**
 * A font's file in a message about files that are not here: a match by the font it is, with whose text it draws (not when
 * it is that font itself).
 */
export function fontFileName(f: Pick<Font, 'family' | 'weight' | 'style' | 'standIn'>): string {
  if (f.standIn) {
    const file = `${f.standIn.family} ${f.standIn.weight}${f.style === 'italic' ? ' italic' : ''}`;
    return isOwnCopy(f.family) ? file : `${file} (for ${f.family})`;
  }
  return `${f.family} ${f.weight}${f.style === 'italic' ? ' italic' : ''}`;
}
