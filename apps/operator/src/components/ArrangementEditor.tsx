import {
  type Arrangement,
  DEFAULT_THEME,
  lyricSlide,
  newId,
  nextFreeLabel,
  type Presentation,
  type Section,
  type TextObject,
  titleSectionId,
  withSongTitleSlide,
} from '@ordo/domain';
import { useState } from 'react';
import { Icon } from './Icons.tsx';
import { DragHandle, useSortable } from './Sortable.tsx';
import {
  arrangementLabel,
  blankSection,
  freeCode,
  insertSection,
  moveAt,
  parseArrangement,
  pruneArrangement,
  removeAt,
  sectionCode,
} from '../lib/arrangement.ts';
import { sectionColorTone, sectionTone } from '../lib/sectionColors.ts';

function getSectionSlidesLyrics(s: Section): { id: string; text: string }[] {
  return (s.slides ?? []).map((sl) => {
    const lines: string[] = [];
    for (const obj of sl.objects ?? []) {
      if (obj.type === 'text' && obj.text?.trim()) {
        lines.push(obj.text.trim());
      }
    }
    return { id: sl.id, text: lines.join('\n') };
  });
}

/**
 * Edit one arrangement: vertical stack of draggable section cards with lyric previews,
 * sequence text box at the top, and a form to add a section with its words.
 */
export function ArrangementEditor(props: {
  presentation: Pick<Presentation, 'sections'> &
    Partial<Pick<Presentation, 'id' | 'title' | 'kind' | 'meta' | 'arrangements'>>;
  value: Arrangement;
  onChange: (a: Arrangement) => void;
  onAddSection?: (sec: Section) => void;
  disabled?: boolean;
}) {
  const { presentation: rawP, value: rawArrangement } = props;
  const p =
    rawP.id && rawP.kind === 'song' && rawP.meta?.titleSlide
      ? withSongTitleSlide({
          id: rawP.id,
          rev: 1,
          title: rawP.title ?? 'Untitled song',
          kind: 'song',
          meta: rawP.meta,
          sections: rawP.sections,
          arrangements: rawP.arrangements ?? [],
          archived: false,
        })
      : rawP;
  const tSecId = rawP.id && rawP.kind === 'song' && rawP.meta?.titleSlide ? titleSectionId(rawP.id) : null;
  const normalizedArrangement =
    tSecId && !rawArrangement.sectionIds.includes(tSecId)
      ? { ...rawArrangement, sectionIds: [tSecId, ...rawArrangement.sectionIds] }
      : rawArrangement;
  const a = pruneArrangement(normalizedArrangement, p);
  const [prevId, setPrevId] = useState(`${p.id ?? ''}:${a.id}`);
  const [picked, setPicked] = useState<number | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [showCustom, setShowCustom] = useState(false);
  const [customLabel, setCustomLabel] = useState('');
  const [customShort, setCustomShort] = useState('');
  const [customLyrics, setCustomLyrics] = useState('');

  if (`${p.id ?? ''}:${a.id}` !== prevId) {
    setPrevId(`${p.id ?? ''}:${a.id}`);
    setText(null);
    setPicked(null);
    setShowCustom(false);
  }

  const byId = new Map(p.sections.map((s) => [s.id, s]));
  // What a new section is called, and its code, unless they are typed.
  const newLabel =
    customLabel.trim() ||
    nextFreeLabel(
      'Verse',
      p.sections.map((s) => s.label),
    );
  const newCode = freeCode(customShort.trim() || sectionCode(newLabel), p);
  const typed = text !== null ? parseArrangement(text, p) : null;
  const sel = picked !== null && picked < a.sectionIds.length ? picked : null;

  const move = (from: number, to: number) => {
    props.onChange(moveAt(a, from, to));
    if (sel === from) setPicked(to);
  };
  const sort = useSortable({ group: 'arrangement', axis: 'y', disabled: props.disabled, onMove: move });

  const handleCreateCustom = () => {
    const trimmed = customLyrics.trim();
    if (!trimmed) return;

    // Check if any existing slide has style/box to mirror
    const sampleTextObj = p.sections
      .flatMap((sec) => sec.slides)
      .flatMap((sl) => sl.objects)
      .find((obj): obj is TextObject => obj.type === 'text');

    const theme = sampleTextObj ? { lyricBox: sampleTextObj.box, text: sampleTextObj.style } : DEFAULT_THEME;

    const stanzas = trimmed
      .split(/\n\s*\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const slides = (stanzas.length > 0 ? stanzas : [trimmed]).map((st) => lyricSlide(st, theme));

    const newSec: Section = {
      id: newId(),
      label: newLabel,
      short: newCode,
      slides,
    };

    if (props.onAddSection) {
      props.onAddSection(newSec);
    }
    props.onChange(insertSection(a, newSec.id));
    setCustomLabel('');
    setCustomShort('');
    setCustomLyrics('');
    setShowCustom(false);
  };

  return (
    <div className="col" style={{ gap: 10 }}>
      {/* 1. Sequence typing input at the top */}
      {!props.disabled && (
        <div className="col" style={{ gap: 4 }}>
          <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <span
              className="small muted bold"
              style={{ fontSize: 11, letterSpacing: '0.04em', textTransform: 'uppercase' }}
            >
              Arrangement sequence
            </span>
            {typed && typed.unknown.length > 0 && (
              <span className="small" style={{ color: 'var(--amber)' }}>
                Unknown: {typed.unknown.join(', ')}
              </span>
            )}
          </div>
          <input
            className="grow"
            placeholder="Type an order, e.g., V1 C V2 C B C C"
            value={text ?? arrangementLabel(a, p)}
            onFocus={() => setText(arrangementLabel(a, p))}
            onChange={(e) => {
              const val = e.target.value;
              setText(val);
              const parsed = parseArrangement(val, p);
              if (parsed && !parsed.unknown.length) {
                props.onChange({ ...a, sectionIds: parsed.sectionIds });
              }
            }}
            onBlur={() => setText(null)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (typed && !typed.unknown.length) {
                  props.onChange({ ...a, sectionIds: typed.sectionIds });
                }
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
        </div>
      )}

      {/* 2. A step for each section, a blank, and a new section */}
      {!props.disabled && (
        <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
          <span className="muted small">Add:</span>
          {p.sections.map((s) => (
            <button
              key={s.id}
              type="button"
              className="small"
              onClick={() => props.onChange(insertSection(a, s.id))}
              title={`Add ${s.label}`}
            >
              + {s.short || s.label}
            </button>
          ))}
          {props.onAddSection && (
            <>
              <button
                type="button"
                className="small ghost"
                style={{ border: '1px dashed var(--line)' }}
                onClick={() => {
                  const existingBlank = blankSection(p);
                  if (existingBlank) {
                    props.onChange(insertSection(a, existingBlank.id));
                    return;
                  }
                  const sampleTextObj = p.sections
                    .flatMap((sec) => sec.slides)
                    .flatMap((sl) => sl.objects)
                    .find((obj): obj is TextObject => obj.type === 'text');
                  const theme = sampleTextObj
                    ? { lyricBox: sampleTextObj.box, text: sampleTextObj.style }
                    : DEFAULT_THEME;
                  const blankSec: Section = {
                    id: newId(),
                    label: 'Blank',
                    short: 'BLK',
                    slides: [lyricSlide('', theme)],
                  };
                  props.onAddSection?.(blankSec);
                  props.onChange(insertSection(a, blankSec.id));
                }}
                title="Insert a blank slide (keeps background, clears lyrics)"
              >
                + Blank
              </button>
              <button
                type="button"
                className="small ghost"
                style={{ border: '1px dashed var(--line)' }}
                onClick={() => setShowCustom(!showCustom)}
                title="Add a section with lyrics to the song and to this arrangement"
              >
                <Icon name="plus" size={12} /> Section with lyrics…
              </button>
            </>
          )}
        </div>
      )}

      {showCustom && !props.disabled && (
        <div
          className="card col"
          style={{
            gap: 8,
            padding: 10,
            background: 'var(--bg3)',
            border: '1px solid var(--accent)',
            borderRadius: 8,
          }}
        >
          <span className="bold small">Add a section with lyrics</span>
          <div className="row" style={{ gap: 6 }}>
            <input
              className="grow"
              aria-label="Section name"
              placeholder={`Name (${newLabel})`}
              value={customLabel}
              onChange={(e) => setCustomLabel(e.target.value)}
            />
            <input
              style={{ width: 80 }}
              aria-label="Section code"
              placeholder={newCode}
              value={customShort}
              onChange={(e) => setCustomShort(e.target.value)}
            />
          </div>
          <textarea
            rows={3}
            aria-label="Lyrics"
            placeholder="Type the lyrics (a blank line starts a new slide)…"
            value={customLyrics}
            onChange={(e) => setCustomLyrics(e.target.value)}
            style={{ resize: 'vertical', minHeight: 60, fontSize: 13, fontFamily: 'inherit' }}
          />
          <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
            <button type="button" className="small" onClick={() => setShowCustom(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="small primary"
              disabled={!customLyrics.trim()}
              onClick={handleCreateCustom}
            >
              Add section
            </button>
          </div>
        </div>
      )}

      {/* 3. Vertical stack of draggable boxes with lyrics */}
      <div className="col arr-stack" style={{ gap: 6 }} ref={sort.ref}>
        {a.sectionIds.map((id, i) => {
          const s = byId.get(id);
          const occurrence = a.sectionIds.slice(0, i).filter((x) => x === id).length;
          const chipKey = `${id}#${occurrence}`;
          const slidesLyrics = s ? getSectionSlidesLyrics(s) : [];
          const slideCount = slidesLyrics.length;
          const tone = s ? (sectionColorTone(s.color) ?? sectionTone(s.label, s.short)) : undefined;
          return (
            <div
              key={chipKey}
              {...sort.item(i)}
              {...sort.mouseArea(i)}
              data-arr-chip={i}
              className={`card col arr-card ${sel === i ? 'picked' : ''} ${sort.cls(i)}`}
              style={{
                padding: '8px 10px',
                background: sel === i ? 'var(--bg3)' : 'var(--bg2)',
                border: sel === i ? '1px solid var(--accent)' : '1px solid var(--line)',
                borderLeft: tone ? `3px solid ${tone.border}` : undefined,
                borderRadius: 6,
                gap: 6,
                cursor: props.disabled ? undefined : 'grab',
                userSelect: 'none',
              }}
              onClick={() => !props.disabled && setPicked(sel === i ? null : i)}
            >
              <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <div className="row" style={{ alignItems: 'center', gap: 6 }}>
                  <DragHandle label="Drag to reorder" disabled={props.disabled} {...sort.handle(i)} />
                  <span className="tag arr-chip-label" style={{ fontWeight: 600, fontSize: 12 }}>
                    {s?.short || s?.label || '?'}
                  </span>
                  <span className="bold small" style={{ color: 'var(--fg)' }}>
                    {s?.label || 'Untitled section'}
                  </span>
                  {slideCount > 0 && (
                    <span className="muted small" style={{ fontSize: 11, opacity: 0.75 }}>
                      · {slideCount} {slideCount === 1 ? 'slide' : 'slides'}
                    </span>
                  )}
                </div>
                {!props.disabled && id !== tSecId && (
                  <button
                    type="button"
                    className="ghost small danger"
                    style={{ padding: '0 6px', minHeight: 24, minWidth: 24, fontSize: 13 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onChange(removeAt(a, i));
                      if (sel === i) setPicked(null);
                    }}
                    title="Remove from arrangement"
                    aria-label="Remove from arrangement"
                  >
                    <Icon name="close" size={12} />
                  </button>
                )}
              </div>
              {slideCount > 0 ? (
                <div className="col" style={{ gap: 5, paddingLeft: 22 }}>
                  {slidesLyrics.map((sl, idx) => (
                    <div
                      key={sl.id}
                      className="row"
                      style={{
                        alignItems: 'flex-start',
                        gap: 6,
                        background: 'var(--bg3)',
                        padding: '4px 8px',
                        borderRadius: 4,
                        border: '1px solid var(--line)',
                      }}
                    >
                      <span
                        className="tag"
                        style={{
                          fontSize: 10,
                          padding: '2px 7px',
                          opacity: 0.8,
                          flexShrink: 0,
                          marginTop: 1,
                          userSelect: 'none',
                        }}
                      >
                        {idx + 1}
                      </span>
                      <span
                        style={{
                          fontSize: 12,
                          lineHeight: 1.35,
                          whiteSpace: 'pre-wrap',
                          fontStyle: 'italic',
                          color: 'var(--fg)',
                          maxHeight: 52,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                        }}
                      >
                        {sl.text || '(Empty slide)'}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="muted small" style={{ fontStyle: 'italic', opacity: 0.5, paddingLeft: 22 }}>
                  No slides in this section.
                </div>
              )}
            </div>
          );
        })}
        {a.sectionIds.length === 0 && (
          <div className="card muted small center" style={{ padding: 12, border: '1px dashed var(--line)' }}>
            No sections in this arrangement. Add sections above or type a sequence.
          </div>
        )}
      </div>
      {!props.disabled && a.sectionIds.length > 0 && sel !== null && (
        <div className="row wrap arr-move touch-only" style={{ gap: 4 }}>
          <button type="button" className="small" disabled={sel === 0} onClick={() => move(sel, sel - 1)}>
            <Icon name="arrowUp" size={13} /> Earlier
          </button>
          <button
            type="button"
            className="small"
            disabled={sel === a.sectionIds.length - 1}
            onClick={() => move(sel, sel + 1)}
          >
            <Icon name="arrowDown" size={13} /> Later
          </button>
        </div>
      )}
    </div>
  );
}
