import type { Font } from '@ordo/domain';
import { FONTS_LIVE_MESSAGE } from '@ordo/protocol';
import { type ReactNode, useId } from 'react';
import { fontWeightName } from '../../components/fontWeights.ts';
import { Icon } from '../../components/Icons.tsx';
import {
  drawnWithText,
  fontKey,
  fontStand,
  isOwnCopy,
  type MatchEntries,
  type MatchedFamily,
  matchAllOf,
  namesText,
  sameLineBreaks,
} from '../../lib/fontMatches.ts';
import type { MissingFont } from '../../lib/missingFonts.ts';
import { plural } from '../../lib/pptxImport.ts';
import type { GoogleNames } from '../../services/googleFamilies.ts';
import { addingText, MATCH_SCOPE_LINE, MatchButton, MatchTrouble, UseAllButton } from './FontMatchRows.tsx';
import { familyRow } from './FollowFocus.tsx';
import { DownloadButton, useGoogleDownload } from './Pro7MissingFonts.tsx';

/** What both sections of the Fonts page read. */
type SectionProps = { fonts: readonly Font[]; may: boolean; live: boolean; entries: MatchEntries };

/**
 * The Fonts page's 'Matched fonts': the families drawn with a match, each stopped whole. A match is not a font of the
 * hub, so it is never in the list of those, and its faces have no delete of their own (the hub refuses one).
 */
export function MatchedFontsSection(
  props: SectionProps & {
    items: readonly MatchedFamily[];
    selected?: string;
    onSelect(family: string): void;
    onRemove(match: MatchedFamily): void;
  },
) {
  const liveNote = useId();
  const { items, live, may } = props;
  if (!items.length) return null;
  return (
    <section aria-label="Matched fonts">
      <div className="pl-pane-head">
        <span className="prop-section-title" style={{ margin: 0 }}>
          Matched fonts ({items.length})
        </span>
      </div>
      {may && live && (
        <div className="small font-section-note" id={liveNote}>
          {FONTS_LIVE_MESSAGE}
        </div>
      )}
      {items.map((m) => {
        const stand = fontStand(m.family, { ...props, entry: props.entries[fontKey(m.family)] });
        const removing = stand.k === 'matched' && !!stand.undoing;
        const off = removing || live;
        return (
          <div
            key={m.family}
            {...familyRow(fontKey(m.family))}
            className={`studio-list-row font-row${props.selected === m.family ? ' sel' : ''}`}
          >
            <button
              type="button"
              className="font-row-main"
              aria-pressed={props.selected === m.family}
              onClick={() => props.onSelect(m.family)}
            >
              <span className="ellipsis" style={{ fontFamily: m.family, fontSize: 16, fontWeight: 600 }}>
                {m.family}
              </span>
              <span className="muted small">Drawn with {drawnWithText(m.family, m.names)}</span>
            </button>
            {may && (
              <button
                type="button"
                className="small font-match"
                aria-label={`${removing ? 'Removing' : 'Remove'} ${isOwnCopy(m.family) ? 'ordo’s copy of' : 'the match for'} ${m.family}`}
                aria-disabled={off || undefined}
                aria-describedby={live ? liveNote : undefined}
                onClick={() => {
                  if (!off) props.onRemove(m);
                }}
              >
                {removing ? 'Removing…' : 'Remove'}
              </button>
            )}
            <MatchTrouble family={m.family} stand={stand} />
          </div>
        );
      })}
    </section>
  );
}

/**
 * The Fonts page's 'Missing fonts': what the library's presentations name and the hub lacks (`missingLibraryFonts`),
 * with what an import's card offers for each: its match, or the download of a family Google Fonts has itself
 * (`google`, empty without full access). For songs imported long ago this is the one place that says so.
 */
export function MissingFontsSection(
  props: SectionProps & {
    items: readonly MissingFont[];
    batch: readonly string[];
    google: GoogleNames;
    onUse(families: string[]): void;
    /** Cancel the match on its way. */
    onUndo(family: string): void;
  },
) {
  const liveNote = useId();
  const { items, live } = props;
  if (!items.length) return null;
  const standOf = (family: string) => fontStand(family, { ...props, entry: props.entries[fontKey(family)] });
  const rows = items.map((m) => ({ ...m, stand: standOf(m.family) }));
  // A family of 'Use all' that is done has left this list for 'Matched fonts': it still counts.
  const listed = new Set(items.map((m) => fontKey(m.family)));
  const done = props.batch.filter((k) => !listed.has(k)).map((k) => ({ family: k, stand: standOf(k) }));
  const all = matchAllOf([...rows, ...done], props.batch);
  const offers = rows.some((r) => r.stand.k === 'offer' || r.stand.k === 'adding');
  const blocked = live ? liveNote : undefined;
  return (
    <section aria-label="Missing fonts">
      <div className="pl-pane-head" style={{ justifyContent: 'space-between' }}>
        <span className="prop-section-title" style={{ margin: 0 }}>
          Missing fonts ({items.length})
        </span>
        {all && <UseAllButton all={all} blocked={blocked} onUse={props.onUse} />}
      </div>
      {offers && <div className="muted small font-section-note">{MATCH_SCOPE_LINE}</div>}
      {offers && live && (
        <div className="small font-section-note" id={liveNote}>
          {FONTS_LIVE_MESSAGE}
        </div>
      )}
      {rows.map(({ family, presentations, stand }) => {
        const google = stand.k === 'none' ? props.google[fontKey(family)] : undefined;
        if (google)
          return <GoogleFamily key={family} family={family} google={google} presentations={presentations} />;
        return (
          <div key={family} {...familyRow(fontKey(family))} className="studio-list-row font-row">
            <FamilyText family={family} presentations={presentations}>
              {stand.k === 'closest' && `. Drawn with ${stand.name}, the closest free font.`}
              {stand.k === 'offer' && isOwnCopy(family) && '. It comes with ordo.'}
              {stand.k === 'adding' && `. ${addingText(stand)}`}
              {google === null && props.may && '. No close match: upload it.'}
            </FamilyText>
            {(stand.k === 'offer' || stand.k === 'adding') && (
              <MatchButton
                family={family}
                stand={stand}
                blocked={blocked}
                onUse={() => props.onUse([family])}
                onUndo={() => props.onUndo(family)}
              />
            )}
            <MatchTrouble family={family} stand={stand} />
          </div>
        );
      })}
    </section>
  );
}

/** A missing family's name and what is known of it. */
function FamilyText(props: { family: string; presentations: number; children: ReactNode }) {
  return (
    <div className="col grow" style={{ minWidth: 0, gap: 2 }}>
      <span className="ellipsis" style={{ fontSize: 16, fontWeight: 600 }}>
        {props.family}
      </span>
      <span className="muted small" role="status">
        Named by {plural(props.presentations, 'presentation')}
        {props.children}
      </span>
    </div>
  );
}

/** A missing family that Google Fonts has itself: the real font, one press away. */
function GoogleFamily(props: { family: string; google: string; presentations: number }) {
  const { family } = props;
  const download = useGoogleDownload(family, props.google);
  return (
    <div {...familyRow(fontKey(family))} className="studio-list-row font-row">
      <FamilyText {...props}>. Google Fonts has it.</FamilyText>
      <DownloadButton family={family} {...download} />
    </div>
  );
}

/** The sample of a matched family: the text as the screens draw it, and each face once with the font it is. */
export function MatchSpecimen(props: {
  match: MatchedFamily;
  text: string;
  onText(text: string): void;
  /** Choose a file for this family. */
  onUpload(): void;
}) {
  const { match, text } = props;
  const own = isOwnCopy(match.family);
  return (
    <div className="col" style={{ gap: 20, maxWidth: 820 }}>
      <div className="col" style={{ gap: 6 }}>
        <span className="prop-section-title">Sample</span>
        <textarea
          rows={2}
          value={text}
          aria-label="Sample text"
          onChange={(e) => props.onText(e.target.value)}
          style={{
            fontFamily: match.family,
            fontSize: 28,
            fontWeight: 600,
            lineHeight: 1.35,
            padding: 16,
            textAlign: 'center',
          }}
        />
      </div>
      <div className="col" style={{ gap: 0 }}>
        <span className="prop-section-title">{own ? 'Styles from ordo' : 'Styles'}</span>
        {match.faces.map((f) => (
          <div key={`${f.weight} ${f.style ?? ''}`} className="studio-list-row font-row">
            <div className="col grow" style={{ minWidth: 0, gap: 4 }}>
              <span
                className="ellipsis"
                style={{ fontFamily: match.family, fontWeight: f.weight, fontStyle: f.style, fontSize: 20 }}
              >
                {text.split('\n')[0] || match.family}
              </span>
              <span className="muted small">
                {fontWeightName(f.weight)}
                {f.style ? ' italic' : ''}
                {own && f.weight === f.faceWeight
                  ? ''
                  : `, drawn with ${own ? '' : `${f.family} `}${fontWeightName(f.faceWeight)}`}
              </span>
            </div>
          </div>
        ))}
      </div>
      <div className="col" style={{ gap: 8 }}>
        <span className="muted">
          {own
            ? `This is ${match.family} itself, from the copy that comes with ordo.`
            : sameLineBreaks(match.family, match.names)
              ? `${namesText(match.names)} ${match.names.length === 1 ? 'has' : 'have'} the same line breaks as ${match.family}, but different letters.`
              : 'A match is close, not the same: a line can break elsewhere.'}{' '}
          {own
            ? 'A copy you upload is used everywhere instead.'
            : `Upload ${match.family} and it is used everywhere instead.`}
        </span>
        <button type="button" style={{ alignSelf: 'flex-start' }} onClick={props.onUpload}>
          <Icon name="upload" size={14} />
          Upload {match.family}
        </button>
      </div>
    </div>
  );
}
