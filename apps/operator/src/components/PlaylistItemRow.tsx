import {
  countdownLabel,
  type Media,
  actionsOf,
  type Playlist,
  type PlaylistItem,
  type Presentation,
} from '@ordo/domain';
import { type MouseEvent, type ReactNode, useRef, useState } from 'react';
import { Icon, playlistItemIconName } from './Icons.tsx';
import type { MissingDeck } from '../lib/leftOut.ts';
import { bandUsed, lacksOfItem, lackText, matters, plannedOf } from '../lib/bandPlan.ts';
import { songLine } from '@ordo/domain';
import { itemSubtitle, itemTitle } from '../lib/playlistItems.ts';
import { actionWords, partOf, partWords, type TriggerNames } from '../lib/triggers.ts';
import { useTriggerNames } from './PartFields.tsx';
import { useLibrary } from '../state/library.ts';

export type ItemLookup = {
  presentation: (id: string) => Presentation | undefined;
  media: (id: string) => Media | undefined;
  /** On a hub with accounts: why Booth does not have a deck the playlist names (design/34 §4.4). */
  missing?: (deck: string) => MissingDeck | undefined;
};

/**
 * Shared playlist item row content used by both Playlists (`PlaylistEditor`) and Live (`PlaylistPane`).
 * Compact-safe: imports no live controller or `startService`.
 */
export function PlaylistItemRowContent({
  item,
  index,
  number,
  lookup,
  playlist,
  names,
  ran,
  running,
  isLive,
  unsaved,
  leading,
  trailing,
  onRenameHeader,
  entry,
}: {
  item: PlaylistItem;
  index: number;
  /** The number shown (0.16.0 SO-1: items that are not headers count, `itemNumbers`); absent: index + 1. */
  number?: number;
  lookup: ItemLookup;
  /** Its playlist: a heading's section goes by what is under it. */
  playlist?: Pick<Playlist, 'items' | 'serviceTime'>;
  /** What its trigger names; absent: the settings'. */
  names?: TriggerNames;
  /** When it ran, in the running service. */
  ran?: string;
  /** Its playlist is the copy the running service has: a heading then says what it does in that. */
  running?: boolean;
  isLive?: boolean;
  unsaved?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
  /** 0.16.0 SO-1: a header row's title is renamed in place (double-click) when given; the playlist editor passes it. */
  onRenameHeader?: (title: string) => void;
  /** It is in a loop (design/37): it has no number of its own. */
  entry?: boolean;
}) {
  const band = useLibrary((s) => bandUsed(s.data.presentations));
  const stored = useLibrary((s) => s.data.settings.serviceParts);
  const mine = useTriggerNames();
  const of = names ?? mine;
  if (item.kind === 'header') {
    // A full-width divider (no number, no icon), its colour as a bar, and in a line what its section does.
    const c = item.color;
    // A running service has it with the heading. One left there in a stored playlist is of an older service.
    const does = (running ? item.actions : playlist && partOf(playlist, index, stored)?.actions) ?? [];
    const words = item.part ? partWords(does, of) : [];
    return (
      <>
        {leading}
        <span
          className="pl-header-bar"
          style={{
            width: 4,
            alignSelf: 'stretch',
            borderRadius: 2,
            flexShrink: 0,
            background: c ? `rgba(${c.r},${c.g},${c.b},${c.a})` : 'var(--border, #555)',
          }}
        />
        <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
          <HeaderTitle title={itemTitle(item, lookup)} raw={item.title} onRename={onRenameHeader} />
          {(words.length > 0 || ran) && (
            <span className="muted ellipsis" style={{ fontSize: 11, lineHeight: 1.2 }} data-section-does>
              {ran && <b data-ran>{ran}</b>}
              {words.map((w, i) => (
                <span key={w.text} className={w.gone ? 'band-warn' : undefined}>
                  {i || ran ? ' · ' : ''}
                  {w.text}
                </span>
              ))}
            </span>
          )}
        </span>
        {trailing}
      </>
    );
  }
  const skipped = item.skipped === true;
  const pres = item.kind === 'presentation' ? lookup.presentation(item.presentationId) : undefined;
  // Booth does not have this deck: the row says why, in the colour of a warning, and has no title to show.
  const missing = item.kind === 'presentation' && !pres ? lookup.missing?.(item.presentationId) : undefined;
  const iconName = missing ? 'warning' : playlistItemIconName(item.kind, pres?.kind);
  const does = actionsOf(item);

  const sub = itemSubtitle(item, lookup);
  // What the plan says of a song for the band, and what it lacks (prd/16 PLAN-1, PLAN-7).
  const song = pres && !entry ? plannedOf(item, pres) : undefined;
  const line = song ? songLine(song) : '';
  const lacks = song && band ? lacksOfItem(item, pres!).filter(matters) : [];
  const copied = item.kind === 'presentation' && item.band?.from;

  return (
    <>
      {leading}
      <span
        className="muted small"
        style={{ width: 18, textAlign: 'right', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}
      >
        {entry ? '' : (number ?? index + 1)}
      </span>
      <span className={`kind ${isLive ? 'live' : ''}`} style={{ opacity: skipped ? 0.45 : undefined }}>
        {isLive ? (
          <span className="dot sm" style={{ background: '#fff' }} />
        ) : (
          <Icon name={iconName} size={12} />
        )}
      </span>
      <span className="col grow" style={{ gap: 0, minWidth: 0, opacity: skipped ? 0.55 : undefined }}>
        <span className="ellipsis row" style={{ gap: 5, alignItems: 'center' }}>
          <span
            className={missing ? undefined : 'ellipsis'}
            style={
              skipped
                ? { textDecoration: 'line-through' }
                : missing
                  ? { color: 'var(--warn, #fbbf24)', lineHeight: 1.2, whiteSpace: 'normal' }
                  : undefined
            }
            {...(missing ? { 'data-item-missing': missing.why ?? 'unknown', title: sub || undefined } : {})}
          >
            {itemTitle(item, lookup)}
          </span>
          {skipped && (
            <span className="tag xs" title="Next skips this item">
              Skipped
            </span>
          )}
          {unsaved && (
            <span className="tag amber xs" title="Unsaved changes in the editor">
              Unsaved
            </span>
          )}
          {'stageTimer' in item && item.stageTimer && (
            <span
              className="tag xs"
              style={{ gap: 3 }}
              title="Stage timer, for the speaker and crew"
              data-stage-timer-tag
            >
              <Icon name="timer" size={9} /> {countdownLabel(item.stageTimer)}
            </span>
          )}
        </span>
        {(does.length > 0 || ran || item.kind === 'trigger') && (
          <span className="muted ellipsis" style={{ fontSize: 11, lineHeight: 1.2 }} data-item-does>
            {item.kind !== 'trigger' && <Icon name="action" size={9} />} {ran && <b data-ran>{ran} · </b>}
            {does.length
              ? does.map((a, i) => {
                  const w = actionWords(a, of);
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: two of the same are two
                    <span key={`${w.text} ${i}`} className={w.gone ? 'band-warn' : undefined}>
                      {i ? ' · ' : ''}
                      {w.text}
                    </span>
                  );
                })
              : 'Does nothing yet'}
          </span>
        )}
        {(line || lacks.length > 0) && (
          <span className="ellipsis" style={{ fontSize: 11, lineHeight: 1.2 }} data-band-line>
            {copied && (
              <span className="band-warn" title={`From “${copied}”`}>
                Copied:{' '}
              </span>
            )}
            {line}
            {lacks.map((l) => (
              <span key={lackText(l)} className="band-warn" data-lack={l.k}>
                {line || l !== lacks[0] ? ' · ' : ''}
                {lackText(l)}
              </span>
            ))}
          </span>
        )}
        {sub && !missing && (
          <span className="muted ellipsis" style={{ fontSize: 10.5, lineHeight: 1.15 }}>
            {sub}
          </span>
        )}
      </span>
      {trailing}
    </>
  );
}

const HEADER_TITLE_STYLE = {
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: 0.6,
  fontSize: 11,
} as const;

/** A header row's title; with `onRename`, double-click edits it in place (Enter or leaving keeps it, Escape does not). */
function HeaderTitle({
  title,
  raw,
  onRename,
}: {
  title: string;
  raw: string;
  onRename: ((title: string) => void) | undefined;
}) {
  const [editing, setEditing] = useState(false);
  // Escape closes the field without keeping it, whatever blur the closing sends.
  const cancelled = useRef(false);
  if (onRename && editing)
    return (
      <input
        className="grow"
        aria-label="Header title"
        defaultValue={raw}
        maxLength={200}
        autoFocus
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') {
            cancelled.current = true;
            setEditing(false);
          }
        }}
        onBlur={(e) => {
          if (!cancelled.current) onRename(e.currentTarget.value);
          setEditing(false);
        }}
        style={{ ...HEADER_TITLE_STYLE, textTransform: 'none', minWidth: 0 }}
      />
    );
  return (
    <span
      className="grow ellipsis"
      data-header-row
      {...(onRename
        ? {
            'data-header-rename': true,
            title: 'Double-click to rename',
            onDoubleClick: (e: MouseEvent) => {
              e.stopPropagation();
              cancelled.current = false;
              setEditing(true);
            },
          }
        : {})}
      style={HEADER_TITLE_STYLE}
    >
      {title}
    </span>
  );
}
