import { type DeckLook, type DeckTheme, type Presentation, type Rgba, rgbaCss } from '@ordo/domain';
import { useId, useMemo, useState } from 'react';
import { ColorField } from '../../components/ColorField.tsx';
import { confirmDialog } from '../../components/Confirm.tsx';
import { DeckSwatchesSource } from '../../components/deckSwatches.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { FontPicker } from '../../components/FontPicker.tsx';
import { deckFont, useFontGeneration } from '../../services/fonts.ts';
import { useLocks } from '../../state/slideLocks.ts';
import { SlidePic } from './DeckTools.tsx';
import { change, useEditor } from './editorStore.ts';
import { getSlide } from './ops.ts';
import {
  applyDeckLook,
  colorsOfLook,
  deckThemeOf,
  LOOK_PRESETS,
  type LookPreset,
  newSlideLook,
  sameLook,
  themeLook,
} from './ops/deckLook.ts';
import { layoutSlide } from './ops/layouts.ts';

type Fonts = Pick<DeckLook, 'titleFont' | 'bodyFont'>;
export type ThemeChoice = { id: string; name: string; look: DeckLook; accents: readonly Rgba[] };

/** The themes of the deck's file that look different, each by the name it has in New slide too. */
export function deckChoices(themes: readonly DeckTheme[] | undefined): ThemeChoice[] {
  const taken = new Set<string>();
  const seen = new Set<string>();
  return (themes ?? []).flatMap((t) => {
    const base = t.name.trim() || 'Theme';
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
    taken.add(name);
    const c = t.colors;
    const look = themeLook(t);
    const accents = [c.accent1, c.accent2, c.accent3, c.accent4, c.accent5, c.accent6];
    // The same theme several times over is one choice here: only its layouts differ.
    const key = JSON.stringify([look, accents]);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ id: t.id, name, look, accents }];
  });
}

/** The ready-made themes, in `fonts` where one names none. */
export const readyChoices = (fonts: Fonts): ThemeChoice[] =>
  LOOK_PRESETS.map((x: LookPreset) => ({
    id: x.name,
    name: x.name,
    look: { titleFont: fonts.titleFont, bodyFont: fonts.bodyFont, ...x.look },
    accents: x.accents,
  }));

/** Themes to choose from, each a small slide in its fonts and colours. */
export function ThemeTiles(props: {
  title: string;
  choices: readonly ThemeChoice[];
  look: DeckLook;
  /** Which of several with the look `look` it is; the first where it does not say. */
  taken?: string;
  onPick: (x: ThemeChoice) => void;
}) {
  const id = useId();
  useFontGeneration();
  const alike = props.choices.filter((x) => sameLook(x.look, props.look));
  const taken = alike.find((x) => x.id === props.taken) ?? alike[0];
  return (
    <section className="look-group" aria-labelledby={id}>
      <h4 id={id}>{props.title}</h4>
      <div className="look-presets">
        {props.choices.map((x) => {
          const on = x === taken;
          return (
            <button
              key={x.id}
              type="button"
              className={on ? 'on' : ''}
              aria-pressed={on}
              title={x.name}
              onClick={() => props.onPick(x)}
            >
              <span
                className="look-mini"
                aria-hidden="true"
                style={{ background: rgbaCss(x.look.background) }}
              >
                <b
                  style={{
                    font: deckFont(x.look.titleFont, 700, 17),
                    lineHeight: 1.25,
                    color: rgbaCss(x.look.title),
                  }}
                >
                  Title
                </b>
                <span
                  style={{
                    font: deckFont(x.look.bodyFont, 400, 11.5),
                    lineHeight: 1.25,
                    color: rgbaCss(x.look.body),
                  }}
                >
                  Words
                </span>
                <span className="look-dots">
                  {x.accents.map((c, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed row of colours
                    <i key={i} style={{ background: rgbaCss(c) }} />
                  ))}
                </span>
              </span>
              <span className="ellipsis">{x.name}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Whether another person holds a slide: a change of the whole deck asks first (design/31 W4). */
async function wholeDeckOk(): Promise<boolean> {
  const o = useLocks.getState().others.find((x) => x.slideId);
  if (!o) return true;
  return confirmDialog(
    'Change the whole deck?',
    `${o.name || 'Someone else'} is editing a slide in this deck. The change applies to it too.`,
    'Change the whole deck',
  );
}

/** "Theme": the deck's own themes, the ready-made ones, and their fonts and colours to change (design/31 W3). */
export function ThemeDialog({ p, onClose }: { p: Presentation; onClose: () => void }) {
  const slideId = useEditor((s) => s.slideId);
  const [look, setLook] = useState<DeckLook>(() => newSlideLook(p, getSlide(p, slideId)));
  const [taken, setTaken] = useState(() => deckThemeOf(p, getSlide(p, slideId))?.id);
  /** The deck's fonts, or those chosen by hand: what a ready-made theme without fonts is shown in. */
  const [fonts, setFonts] = useState<Fonts>(look);
  const pick = (x: ThemeChoice) => {
    setLook(x.look);
    setTaken(x.id);
  };
  const set = (patch: Partial<DeckLook>) => setLook((l) => ({ ...l, ...patch }));
  const setFont = (patch: Partial<Fonts>) => {
    set(patch);
    setFonts({ titleFont: look.titleFont, bodyFont: look.bodyFont, ...patch });
  };
  const own = useMemo(() => deckChoices(p.meta.themes), [p.meta.themes]);
  const ready = useMemo(() => readyChoices(fonts), [fonts]);
  const swatches = useMemo(
    () => ({ presentation: p, colors: () => colorsOfLook(p, look, getSlide(p, slideId)) }),
    [p, look, slideId],
  );
  const slides = p.sections.reduce((n, s) => n + s.slides.length, 0);
  const colour = (label: string, key: 'title' | 'body' | 'background') => (
    <ColorField label={label} value={look[key]} onChange={(c: Rgba) => set({ [key]: { ...c, a: 1 } })} />
  );
  return (
    <Dialog
      title="Theme"
      onClose={onClose}
      width={own.length ? 940 : 720}
      footer={
        <>
          <span className="muted small look-note">
            {slides === 1
              ? 'Changes the titles, words and plain background of the slide. '
              : `Changes the titles, words and plain backgrounds of all ${slides} slides. `}
            Theme colors change with it. Images and artwork stay as they are, and so do text over an image and
            anything styled differently, unless they could not be read.
          </span>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            onClick={() =>
              void wholeDeckOk().then((ok) => {
                if (!ok) return;
                // Follow-up 0.17.0 Q2: a deck-wide command, like Apply theme: it passes the object lock (`'deck'`).
                change((q) => applyDeckLook(q, look), { lockExempt: 'deck', whole: true });
                onClose();
              })
            }
          >
            Use on every slide
          </button>
        </>
      }
    >
      <div className={`look${own.length ? ' beside' : ''}`}>
        <div className="look-groups">
          {own.length > 0 && (
            <ThemeTiles title="In this deck" choices={own} look={look} taken={taken} onPick={pick} />
          )}
          <ThemeTiles title="Ready-made" choices={ready} look={look} onPick={pick} />
        </div>
        <section className="look-group">
          <h4>Fonts and colors</h4>
          <div className="look-adjust-deck">
            <DeckSwatchesSource.Provider value={swatches}>
              <div className="look-fields">
                <label className="field">
                  <span>Font of titles</span>
                  <FontPicker
                    label="Font of titles"
                    value={look.titleFont}
                    onChange={(f) => setFont({ titleFont: f })}
                  />
                </label>
                <label className="field">
                  <span>Font of everything else</span>
                  <FontPicker
                    label="Font of everything else"
                    value={look.bodyFont}
                    onChange={(f) => setFont({ bodyFont: f })}
                  />
                </label>
                {colour('Titles', 'title')}
                {colour('Words', 'body')}
                {colour('Background', 'background')}
              </div>
            </DeckSwatchesSource.Provider>
            <div className="look-try">
              <SlidePic
                deck={p}
                slide={layoutSlide('points', look, {
                  title: 'How it looks',
                  body: 'A first point\nA second one',
                })}
                width={480}
              />
            </div>
          </div>
        </section>
      </div>
    </Dialog>
  );
}
