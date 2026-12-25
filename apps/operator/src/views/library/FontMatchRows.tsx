import type { Font } from '@ordo/domain';
import { FONTS_LIVE_MESSAGE } from '@ordo/protocol';
import { type ReactNode, useId, useLayoutEffect, useRef } from 'react';
import { useAppMode } from '../../components/appMode.ts';
import { JobProgress } from '../../components/JobProgress.tsx';
import { useLivePlaylistId } from '../../hooks.ts';
import {
  type FontStand,
  fontKey,
  fontStand,
  isOwnCopy,
  type MatchEntries,
  type MatchAll,
  matchAllOf,
  pressOf,
  sameLineBreaks,
} from '../../lib/fontMatches.ts';
import {
  addMatches,
  removeMatch,
  useFontMatches,
  useMatchJobs,
  useMayMatch,
} from '../../services/fontMatches.ts';
import { useLibrary } from '../../state/library.ts';
import { KeepFocus } from './FollowFocus.tsx';
import { FontsLink, useKeepsFonts } from './FontsLink.tsx';

/** What adding a match changes, said before the click: it is never only this import. */
export const MATCH_SCOPE_LINE = 'Applies to every presentation that uses these fonts, on every screen.';

/**
 * The families an import asks for that the hub lacks, with the way to add them (design/27 §10). `row`: what a
 * family's line says when it is more than the upload. `more`: families left out of the list, which the import's log
 * names. `note`: lines under the list; `action`: a button beside 'Upload fonts'.
 */
export function MissingFonts(props: {
  families: readonly string[];
  heading?: string;
  more?: number;
  row?: (family: string) => ReactNode;
  note?: ReactNode;
  action?: ReactNode;
}) {
  const { decks } = useAppMode();
  if (!props.families.length) return null;
  return (
    <KeepFocus className="col" style={{ gap: 8 }} data-missing-fonts>
      {props.heading && <span>{props.heading}</span>}
      <ul className="font-rows">
        {props.families.map((f) => (
          <li key={f} tabIndex={-1}>
            {props.row ? props.row(f) : uploadText(f)}
          </li>
        ))}
      </ul>
      {!!props.more && (
        <span className="muted small">
          …and {props.more} more {props.more === 1 ? 'font' : 'fonts'}, named in the import log.
        </span>
      )}
      {props.note}
      <div className="row wrap" style={{ gap: 6 }}>
        {props.action}
        <FontsLink many={props.families.length > 1}>Upload fonts</FontsLink>
      </div>
    </KeepFocus>
  );
}

/** What a list of missing fonts says beside its families. */
export type MissingFontRowsProps = {
  families: readonly string[];
  heading?: string;
  /** The heading once every family is drawn with a match of its own widths, so that no line breaks elsewhere. */
  headingSame?: string;
  more?: number;
  /** A family's line where there is no match to speak of; default: the upload. */
  plain?: (family: string) => ReactNode;
  /** A line of the caller's own (a download of the family itself), instead of an offer; undefined for the rest. */
  own?: (family: string) => ReactNode | undefined;
};

/**
 * The missing fonts of an import, for the ProPresenter card, the PowerPoint card and the PowerPoint report: each
 * family's match can be used here, all of them at once, and stopped again.
 */
export function MissingFontRows(props: MissingFontRowsProps) {
  const fonts = useLibrary((s) => s.data.fonts);
  const live = useLivePlaylistId() !== undefined;
  const { entries, batch } = useFontMatches();
  const may = useMayMatch();
  const adds = useKeepsFonts();
  useMatchJobs(may);
  return (
    <MissingFontRowsView
      {...props}
      fonts={fonts}
      may={may}
      adds={adds}
      live={live}
      entries={entries}
      batch={batch}
      onUse={(families) => void addMatches(families)}
      onUndo={(family) => void removeMatch(family)}
    />
  );
}

export function MissingFontRowsView(
  props: MissingFontRowsProps & {
    fonts: readonly Font[];
    may: boolean;
    /** False: a person without Booth, who is told what is used and not to upload. */
    adds?: boolean;
    live: boolean;
    entries: MatchEntries;
    batch: readonly string[];
    onUse(families: string[]): void;
    onUndo(family: string): void;
  },
) {
  const liveNote = useId();
  const { fonts, may, live, adds = true } = props;
  const rows = props.families.map((family) => {
    const stand = fontStand(family, { fonts, may, live, entry: props.entries[fontKey(family)] });
    // Google Fonts has the family itself: the real font is offered, never a match beside it.
    const own = stand.k === 'matched' ? undefined : props.own?.(family);
    return { family, stand: own ? ({ k: 'none' } as const) : stand, own };
  });
  const byFamily = new Map(rows.map((r) => [r.family, r]));
  const all = matchAllOf(rows, props.batch);
  const offers = rows.some((r) => r.stand.k === 'offer' || r.stand.k === 'adding');
  const buttons = offers || (may && rows.some((r) => r.stand.k === 'matched'));
  const blocked = live ? liveNote : undefined;
  const same = rows.every((r) => r.stand.k === 'matched' && sameLineBreaks(r.family, r.stand.names));
  return (
    <MissingFonts
      families={props.families}
      heading={same ? (props.headingSame ?? props.heading) : props.heading}
      more={props.more}
      row={(family) => {
        const { stand, own } = byFamily.get(family)!;
        return (
          own ?? (
            <FontMatchRowView
              family={family}
              stand={stand}
              may={may}
              adds={adds}
              plain={props.plain?.(family)}
              blocked={blocked}
              onUse={() => props.onUse([family])}
              onUndo={() => props.onUndo(family)}
            />
          )
        );
      }}
      note={
        <>
          {offers && <span className="muted small">{MATCH_SCOPE_LINE}</span>}
          {buttons && live && (
            <span className="small" id={liveNote}>
              {FONTS_LIVE_MESSAGE}
            </span>
          )}
        </>
      }
      action={all && <UseAllButton all={all} blocked={blocked} onUse={props.onUse} />}
    />
  );
}

/** One family's line: where it stands, the match's button, and why the last press failed. */
export function FontMatchRowView(props: {
  family: string;
  stand: FontStand;
  /** This session may add and remove matches. */
  may: boolean;
  /** False: this person cannot upload a font either. */
  adds?: boolean;
  /** What the line says when there is no match to speak of; default: the upload. */
  plain?: ReactNode;
  /** The id of the line that says why the buttons do nothing now (a service is running). */
  blocked?: string;
  onUse(): void;
  onUndo(): void;
}) {
  const { family, stand, adds = true } = props;
  return (
    <>
      <span role="status">
        {standText(family, stand, adds) ?? props.plain ?? uploadText(family, [], adds)}
      </span>
      {(stand.k === 'offer' || stand.k === 'adding' || (stand.k === 'matched' && props.may)) && (
        <>
          {' '}
          <MatchButton {...props} stand={stand} />
        </>
      )}
      <MatchTrouble family={family} stand={stand} />
    </>
  );
}

/** What the font itself still gives: its line breaks, or only its letters beside a match with its widths. */
const uploadFor = (family: string, names: readonly string[] = []) =>
  `Upload ${family} for ${sameLineBreaks(family, names) ? 'the exact letters' : 'exact line breaks'}`;
export const uploadText = (family: string, names?: readonly string[], adds = true) =>
  adds ? `${uploadFor(family, names)}.` : `${family} is not on the hub. A close font is used.`;

/** What a match on its way says in its row (the font itself, when that is what comes with ordo). */
export function addingText(stand: Extract<FontStand, { k: 'adding' }>): string {
  return stand.waiting
    ? `${stand.names[0]} is added after the service ends.`
    : `${stand.cancelling ? 'Cancelling' : 'Adding'} ${stand.names[0]}…`;
}

function standText(family: string, stand: FontStand, adds: boolean): string | undefined {
  const upload = adds ? ` ${uploadText(family, stand.k === 'matched' ? stand.names : [])}` : '';
  switch (stand.k) {
    case 'real':
      return `${family} is on the hub now.`;
    case 'matched':
      if (isOwnCopy(family)) return `${family} is drawn with the copy that comes with ordo.`;
      return `${family} is drawn with ${stand.names[0]} now.${upload}`;
    case 'offer':
      if (isOwnCopy(family)) return `${family} comes with ordo.`;
      return `${uploadFor(family, stand.names)}, or use a close match ${stand.included ? 'that comes with ordo' : 'from Google Fonts'}.`;
    case 'adding':
      return isOwnCopy(family) ? addingText(stand) : `${family}: ${addingText(stand)}`;
    case 'closest':
      return `${family} is drawn with ${stand.name}, the closest free font.${upload}`;
    case 'none':
      return undefined;
  }
}

const FAILED = { offer: 'add', adding: 'cancel', matched: 'stop using' } as const;

/** What a button and its failure name: 'Geom for Avenir', or the font alone when the match is the font itself. */
function matchText(family: string, stand: { k: string; names: readonly string[] }): string {
  if (!isOwnCopy(family)) return `${stand.names[0]} for ${family}`;
  return stand.k === 'matched' ? `ordo's copy of ${family}` : family;
}

/** The bar of a long download, and the reason of a failed press. */
export function MatchTrouble({ family, stand }: { family: string; stand: FontStand }) {
  if (stand.k !== 'offer' && stand.k !== 'adding' && stand.k !== 'matched') return null;
  return (
    <>
      {stand.k === 'adding' && stand.progress !== undefined && (
        <JobProgress value={stand.progress} label={`Adding ${stand.names[0]}`} />
      )}
      {stand.error && (
        <div className="banner red small" role="alert">
          Could not {FAILED[stand.k]} {matchText(family, stand)}: {stand.error}
        </div>
      )}
    </>
  );
}

/**
 * The one button of a family's match: Use, Cancel, Undo. It stays the same element and is never `disabled`, so the
 * keyboard's focus stays on it while it changes; a second press meant for the button before does nothing.
 */
export function MatchButton(props: {
  family: string;
  stand: Extract<FontStand, { k: 'offer' | 'adding' | 'matched' }>;
  blocked?: string;
  onUse(): void;
  onUndo(): void;
}) {
  const { family, stand } = props;
  const own = isOwnCopy(family);
  const what = matchText(family, stand);
  const changed = useRef<{ k: string; at: number }>({ k: stand.k, at: 0 });
  useLayoutEffect(() => {
    if (changed.current.k !== stand.k) changed.current = { k: stand.k, at: Date.now() };
  }, [stand.k]);
  const busy = (stand.k === 'adding' && !!stand.cancelling) || (stand.k === 'matched' && !!stand.undoing);
  const [text, label] =
    stand.k === 'offer'
      ? own
        ? ['Use it', `Use it: ${family}`]
        : [`Use ${stand.names[0]}`, `Use ${what}`]
      : stand.k === 'adding'
        ? stand.cancelling
          ? ['Cancelling…', `Cancelling ${what}`]
          : ['Cancel', `Cancel adding ${what}`]
        : stand.undoing
          ? ['Undoing…', `Undoing ${what}`]
          : ['Undo', `Undo: stop using ${what}`];
  return (
    <button
      type="button"
      className="small font-match"
      aria-label={label}
      aria-disabled={busy || !!props.blocked || undefined}
      aria-describedby={props.blocked}
      onClick={() => {
        const press = pressOf(stand, { blocked: !!props.blocked, sinceMs: Date.now() - changed.current.at });
        if (press === 'use') props.onUse();
        else if (press === 'undo') props.onUndo();
      }}
    >
      {text}
    </button>
  );
}

/** 'Use all 3 matches' (`matchAllOf`). */
export function UseAllButton(props: { all: MatchAll; blocked?: string; onUse(families: string[]): void }) {
  const { all, blocked } = props;
  return (
    <button
      type="button"
      className="small font-match"
      aria-disabled={all.running || !!blocked || undefined}
      aria-describedby={blocked}
      onClick={() => {
        if (!all.running && !blocked) props.onUse(all.families);
      }}
    >
      {all.label}
    </button>
  );
}
