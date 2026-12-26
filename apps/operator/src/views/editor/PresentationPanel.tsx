import {
  type Arrangement,
  canConvertToSong,
  newId,
  type Presentation,
  SONG_TOOLS_ON,
  titleSectionId,
} from '@ordo/domain';
import { useState } from 'react';
import { useAppMode } from '../../components/appMode.ts';
import { ArrangementEditor } from '../../components/ArrangementEditor.tsx';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Check, Field, NumberField, TextField, TransitionEditor } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { authoringArrangement, upsertArrangement } from '../../lib/arrangement.ts';
import type { LibraryData } from '../../lib/libraryData.ts';
import { useLibrary } from '../../state/library.ts';
import { BackgroundPicker } from './BackgroundPicker.tsx';
import { ReplaceOnAllSlides } from './BackgroundReplace.tsx';
import { mayBeSong } from './deckAccess.ts';
import { change } from './editorStore.ts';
import { setTitleSlide } from './ops.ts';
import { REFLOW_MAX, REFLOW_MIN } from './ops/song.ts';
import { PptxReport } from './PptxReport.tsx';
import { SongInfoFields, TitleField } from './SongInfoFields.tsx';
import { convertToSlidesAction, convertToSongAction, reflowNow } from './songActions.ts';
import { ThemeControl } from './ThemeControl.tsx';

/** The kinds of presentation, as the library names them. */
const KIND_NAME: Record<Presentation['kind'], string> = {
  song: 'Song',
  loop: 'Announcement loop',
  slides: 'Slides',
};

/** Presentation metadata, theme, background, transition, loop timing and arrangements. */
export function PresentationPanel({
  p,
  readOnly,
  title = false,
  songTools = SONG_TOOLS_ON,
}: {
  p: Presentation;
  readOnly: boolean;
  /** Whether the name is edited here too: where the editor's own bar has no field for it (touch). */
  title?: boolean;
  /** B4 song tools (default `SONG_TOOLS_ON`): injected so both ways are tested. */
  songTools?: boolean;
}) {
  // Decks has its own Theme (DeckTools), and no lyric themes or songs.
  const { decks } = useAppMode();
  const songs = useLibrary((s) => mayBeSong(s.data, p.id, decks)) && songTools;
  const set = (fn: (q: Presentation) => Presentation, key?: string) => !readOnly && change(fn, key);
  const meta = p.meta;
  return (
    <div className="col" style={{ gap: 10 }}>
      {/* 1. Identity & Classification (Type is fixed at creation) */}
      {title && <TitleField p={p} readOnly={readOnly} />}
      <div className="prop-row">
        <span className="prop-label">Type</span>
        <span>{KIND_NAME[p.kind]}</span>
      </div>
      {songTools && !readOnly && <SongKindTools p={p} songs={songs} />}
      <TextField
        label="Tags (comma-separated)"
        value={(meta.tags ?? []).join(', ')}
        disabled={readOnly}
        commitOnBlur
        onChange={(t) =>
          set((q) => ({
            ...q,
            meta: {
              ...q.meta,
              tags: t
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean),
            },
          }))
        }
      />

      {/* 2. Announcement Loop Settings */}
      {p.kind === 'loop' && (
        <div className="col" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
          <div className="prop-section-title">Loop</div>
          <NumberField
            label="Default slide duration (seconds)"
            value={(p.loop?.defaultSlideMs ?? 8000) / 1000}
            min={1}
            max={600}
            step={0.5}
            disabled={readOnly}
            onChange={(v) => set((q) => ({ ...q, loop: { defaultSlideMs: Math.round(v * 1000) } }))}
          />
          <span className="muted small">
            Slides advance automatically in a loop. Use the Slide panel to set a custom duration for an
            individual slide.
          </span>
        </div>
      )}

      {/* 3. Worship Song Specific Metadata, Theme & Arrangements */}
      {p.kind === 'song' && (
        <div className="col" style={{ gap: 10, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
          <div className="prop-section-title">Song info</div>
          <div className="grid2">
            <SongInfoFields p={p} readOnly={readOnly} />
          </div>
          <Check
            label="Title slide first (title, author, copyright, CCLI)"
            value={Boolean(meta.titleSlide)}
            disabled={readOnly}
            onChange={(on) => set((q) => setTitleSlide(q, on))}
          />

          <div className="row" style={{ gap: 6, alignItems: 'flex-end' }}>
            <div className="grow">
              <NumberField
                label="Lines per slide"
                value={p.linesPerSlide ?? 2}
                min={REFLOW_MIN}
                max={REFLOW_MAX}
                disabled={readOnly}
                onChange={(linesPerSlide) => set((q) => ({ ...q, linesPerSlide }))}
              />
            </div>
            {songTools && (
              <button
                type="button"
                className="small"
                disabled={readOnly}
                title="Reflow the whole song to this many lines per slide"
                onClick={() => reflowNow(p.linesPerSlide ?? 2)}
              >
                Reflow now
              </button>
            )}
          </div>

          <ArrangementsSection p={p} readOnly={readOnly} />
        </div>
      )}

      {/* 4. Theme & Formatting (Songs and Slide decks) */}
      {p.kind !== 'loop' && !decks && (
        <div className="col" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
          <div className="prop-section-title">Theme</div>
          <ThemeControl p={p} readOnly={readOnly} />
        </div>
      )}

      {/* 4. Slides / Deck Specific Reports (a loop from PowerPoint too: its report offers 'Treat as slides') */}
      {p.kind === 'loop' && p.source?.kind === 'pptx' && (
        <div className="col" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
          <PptxReport p={p} readOnly={readOnly} />
        </div>
      )}
      {p.kind === 'slides' && (
        <div className="col" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
          <PptxReport p={p} readOnly={readOnly} />
        </div>
      )}

      {/* 5. Universal Slide Defaults (Background & Transition) */}
      <div className="col" style={{ gap: 10, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
        <div className="prop-section-title">Slide defaults</div>
        <Field group label="Default background">
          <BackgroundPicker
            value={p.backgroundMediaId}
            disabled={readOnly}
            onChange={(backgroundMediaId) => set((q) => ({ ...q, backgroundMediaId }))}
          />
        </Field>
        <ReplaceOnAllSlides p={p} readOnly={readOnly} />
        <Field group label="Transition">
          <TransitionEditor
            value={p.transition}
            allowInherit
            disabled={readOnly}
            onChange={(transition) => set((q) => ({ ...q, transition }))}
          />
        </Field>
      </div>
    </div>
  );
}

function ArrangementsSection({ p, readOnly }: { p: Presentation; readOnly: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const list = p.arrangements;
  const update = (a: Arrangement, key?: string) => change((q) => upsertArrangement(q, a), key);
  const codes = new Map([
    [titleSectionId(p.id), 'Title'],
    ...p.sections.map((s) => [s.id, s.short] as const),
  ]);
  const remove = async (a: Arrangement) => {
    if (await confirmDialog('Delete arrangement', `Delete “${a.name}”? The sections stay.`, 'Delete', true))
      change((q) => ({ ...q, arrangements: q.arrangements.filter((x) => x.id !== a.id) }));
  };
  return (
    <section className="col">
      <h4>Arrangements</h4>
      {list.length === 0 && (
        <span className="muted small">
          The sections are sung in the order of the slide list. Add an arrangement to reorder or repeat them.
        </span>
      )}
      {list.map((a, i) => (
        <div key={a.id} className="card col" style={{ padding: 8 }}>
          <div className="row">
            <input
              aria-label="Arrangement name"
              value={a.name}
              disabled={readOnly}
              onChange={(e) => update({ ...a, name: e.target.value }, `arr-name:${a.id}`)}
              className="grow"
            />
            <button
              type="button"
              className="small"
              title={i === 0 ? 'Default arrangement' : 'Make default'}
              aria-label={i === 0 ? 'Default arrangement' : 'Make default'}
              disabled={readOnly || i === 0}
              onClick={() => {
                if (i > 0) {
                  change((q) => ({
                    ...q,
                    arrangements: [a, ...q.arrangements.filter((x) => x.id !== a.id)],
                  }));
                }
              }}
              style={{
                color: i === 0 ? '#fbbf24' : 'var(--muted, #94a3b8)',
                cursor: i === 0 || readOnly ? 'default' : 'pointer',
                opacity: 1,
              }}
            >
              <Icon name="star" size={13} />
              <span className="touch-label">{i === 0 ? ' Default' : ' Make default'}</span>
            </button>
            <button
              type="button"
              className="small"
              style={{ minWidth: 54 }}
              aria-expanded={open === a.id}
              onClick={() => setOpen(open === a.id ? null : a.id)}
            >
              {open === a.id ? 'Done' : 'Edit'}
            </button>
            <button
              type="button"
              className="small ghost"
              disabled={readOnly}
              title="Delete arrangement"
              aria-label={`Delete arrangement ${a.name}`}
              onClick={() => void remove(a)}
            >
              <Icon name="trash" size={13} />
              <span className="touch-label"> Delete</span>
            </button>
          </div>
          {open === a.id ? (
            <ArrangementEditor
              presentation={p}
              value={a}
              onChange={update}
              disabled={readOnly}
              onAddSection={(sec) => {
                change((q) => ({
                  ...q,
                  sections: [...q.sections, sec],
                }));
              }}
            />
          ) : (
            <span className="muted small">{a.sectionIds.map((id) => codes.get(id) ?? '?').join(' ')}</span>
          )}
        </div>
      ))}
      <button
        type="button"
        className="small"
        disabled={readOnly}
        onClick={() => {
          const a = list[0]
            ? { ...list[0], id: newId(), name: `Arrangement ${list.length + 1}` }
            : authoringArrangement(p);
          change((q) => upsertArrangement(q, a));
          setOpen(a.id);
        }}
      >
        <Icon name="plus" size={12} />
        New arrangement
      </button>
    </section>
  );
}

/** The deck kinds a song can come from and go back to (Treat as slides). */
const FROM_DECK = new Set(['pptx', 'pdf', 'pro7']);

/**
 * Whether "Treat as slides" is offered: for a song made from a deck, and for any that belongs to a person, whatever it
 * was made from, since only as slides can it leave Booth (the hub says so when its last share is taken away).
 */
export function goesBack(lib: Pick<LibraryData, 'access'>, p: Presentation, songs: boolean): boolean {
  const a = lib.access?.presentations[p.id];
  return p.kind === 'song' && ((songs && FROM_DECK.has(p.source?.kind ?? '')) || !!(a?.mine || a?.owner));
}

/**
 * B4 Convert to song (spec-b4-songs.md §4.1): a slide deck becomes a song, sections at the labels its slides carry
 * (Verse 1, Chorus...), every slide moved as it is; a song made from a deck goes back with Treat as slides. One
 * undo step each. Shown only while the panel's `songTools` (default `SONG_TOOLS_ON`) is on.
 */
export function SongKindTools({ p, songs = true }: { p: Presentation; songs?: boolean }) {
  const back = useLibrary((s) => goesBack(s.data, p, songs));
  const owned = useLibrary((s) => !!s.data.access?.presentations[p.id]?.owner);
  if (songs && p.kind === 'slides' && canConvertToSong(p))
    return (
      <div className="card col small" style={{ gap: 6, padding: 8 }} data-song-tools="convert">
        <button type="button" className="small" onClick={convertToSongAction}>
          Convert to song
        </button>
        <span className="muted">
          Creates sections from labels such as Verse 1 or Chorus; slides keep their look.
          {owned && ' Everyone with Decks can then see the song and copy it into their decks.'}
        </span>
      </div>
    );
  if (back)
    return (
      <div className="card col small" style={{ gap: 6, padding: 8 }} data-song-tools="slides">
        <button type="button" className="small ghost" onClick={convertToSlidesAction}>
          Treat as slides
        </button>
      </div>
    );
  return null;
}
