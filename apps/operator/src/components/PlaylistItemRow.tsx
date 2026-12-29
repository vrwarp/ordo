import {
  countdownLabel,
  type Media,
  type MidiPreset,
  type PlaylistItem,
  type Presentation,
} from '@ordo/domain';
import { type MouseEvent, type ReactNode, useRef, useState } from 'react';
import { Icon, playlistItemIconName } from './Icons.tsx';
import { MusicTag } from './MusicOnShow.tsx';
import { midiTriggerBadge } from './MidiTriggerPicker.tsx';
import type { MissingDeck } from '../lib/leftOut.ts';
import { bandUsed, lacksOfItem, lackText, matters, plannedOf } from '../lib/bandPlan.ts';
import { songLine } from '@ordo/domain';
import { itemSubtitle, itemTitle } from '../lib/playlistItems.ts';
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
  presets,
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
  presets?: readonly MidiPreset[];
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
  if (item.kind === 'header') {
    // 0.16.0 SO-1: a full-width divider (no number, no icon, no badges), its colour as a bar.
    const c = item.color;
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
        <HeaderTitle title={itemTitle(item, lookup)} raw={item.title} onRename={onRenameHeader} />
        {trailing}
      </>
    );
  }
  const skipped = item.skipped === true;
  const pres = item.kind === 'presentation' ? lookup.presentation(item.presentationId) : undefined;
  // Booth does not have this deck: the row says why, in the colour of a warning, and has no title to show.
  const missing = item.kind === 'presentation' && !pres ? lookup.missing?.(item.presentationId) : undefined;
  const iconName = missing ? 'warning' : playlistItemIconName(item.kind, pres?.kind);
  const midiBadge = item.kind !== 'action' && item.midi ? midiTriggerBadge(item.midi, presets) : null;
  const bgBadge =
    item.kind === 'presentation'
      ? (() => {
          const effBgId = item.backgroundMediaId ?? pres?.backgroundMediaId;
          const effBg = effBgId ? lookup.media(effBgId) : undefined;
          return effBg?.midi ? midiTriggerBadge(effBg.midi, presets) : null;
        })()
      : null;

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
          {bgBadge && (
            <span
              className="tag xs"
              title={`From background: ${bgBadge.title}`}
              style={{
                borderLeft: bgBadge.color ? `3px solid ${bgBadge.color}` : undefined,
                opacity: 0.85,
              }}
            >
              <Icon name="lights" size={9} /> {bgBadge.label}
            </span>
          )}
          {midiBadge && (
            <span
              className="tag xs"
              title={midiBadge.title}
              style={{
                borderLeft: midiBadge.color ? `3px solid ${midiBadge.color}` : undefined,
                color: midiBadge.missing ? 'var(--warn, #d97706)' : undefined,
              }}
            >
              <Icon name="lights" size={9} /> {midiBadge.label}
            </span>
          )}
          {'onShow' in item && <MusicTag value={item.onShow} />}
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
