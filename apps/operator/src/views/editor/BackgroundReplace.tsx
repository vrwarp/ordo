import { fileUrl } from '@ordo/client';
import type { Media, Presentation, Rgba, Slide } from '@ordo/domain';
import { useId, useMemo, useState } from 'react';
import { tileHash } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { toast } from '../../state/toasts.ts';
import {
  colorBackgroundInstead,
  colorSlideBackground,
  hasLockedBackground,
  replaceBackgroundWith,
  slideBackgroundFrom,
  replaceDeckBackground,
  unlockBackground,
} from './actions.ts';
import { ColorPill } from '../../components/ColorPicker.tsx';
import { rgbaCssString } from '../../components/colorMath.ts';
import { Icon } from '../../components/Icons.tsx';
import { Radios } from '../../components/Radios.tsx';
import { lookColors, lookOf, themeColors } from './ops/deckLook.ts';
import { pickCountdown, useSlideCountdown } from './countdownPick.ts';
import { selectObject } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import { MediaPickerDialog } from './BackgroundPicker.tsx';
import {
  type BackgroundFrom,
  type BackgroundScope,
  backgroundFrom,
  colorThere,
  deckBackground,
  hasOwnBackgrounds,
  type SlideBackground,
  slideBackground,
  slideColor,
  slidesUsingBackground,
} from './ops/slides.ts';

/*
 * 'Replace background' (design/27 §11 item 7; M4 item E): the Slide panel's background with its scope,
 * this slide or every slide using the same picture, and the Presentation panel's 'Replace on all slides'.
 * Both go through `replaceBackground` (one undo step): `role: 'bg'` pictures are re-cropped, never
 * distorted; a video becomes a motion background. Over it, the switch of where the slide's background comes
 * from (ADR 0042): the one before it, the next slide's, or its own.
 */

/** Where the picture comes from, as the panel says it. */
export function backgroundSource(from: SlideBackground['from'] | undefined): string {
  if (from === 'object') return 'From PowerPoint';
  if (from === 'slide') return 'This slide only';
  if (from === 'next') return 'The next slide’s';
  if (from === 'presentation') return 'The presentation’s default';
  return 'No background image';
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What a slide with nothing of its own behind it is drawn on: no colour, whatever runs shows through. */
const SEE_THROUGH = 'repeating-conic-gradient(#3a3a40 0% 25%, #26262b 0% 50%) 50% / 18px 18px';

/** A background's picture, its name and the small preview the pickers show; `through`: none, and no colour either. */
function Preview(props: { name: string; thumb?: string; color?: Rgba; through?: boolean }) {
  const { name, thumb, color } = props;
  const plain = color ? rgbaCssString(color) : props.through ? SEE_THROUGH : '#000';
  return (
    <div
      aria-hidden
      title={name}
      data-see-through={!thumb && !color && props.through ? '' : undefined}
      style={{
        width: 96,
        height: 54,
        flex: 'none',
        borderRadius: 4,
        border: '1px solid var(--line)',
        background: thumb ? `#000 center/cover url(${thumb})` : plain,
      }}
    />
  );
}

export type BackgroundReplaceViewProps = {
  /** The background's media name ('None' without one, 'Missing media' when it is gone). */
  name: string;
  thumb?: string;
  /**
   * The colour behind a slide without a picture (`slideColor`); undefined where there is none to set. It is the
   * slide's own, so it is offered under 'Its own' alone.
   */
  color?: Rgba;
  onColor?: (c: Rgba) => void;
  from?: SlideBackground['from'];
  scope: BackgroundScope;
  /** Slides that show the same background (`slidesUsingBackground`), this one included. */
  count: number;
  /** The presentation has a background: a slide with none of its own shows that one, not the one before it. */
  hasDefault: boolean;
  readOnly: boolean;
  onScope: (s: BackgroundScope) => void;
  onReplace: () => void;
  /** Where the slide's background comes from (`backgroundFrom`), and the switch's choice of another. */
  choice: BackgroundFrom;
  onChoice: (c: BackgroundFrom) => void;
  /** The slide clears the background that runs (a ProPresenter clear), which is its own too. */
  clears?: boolean;
};

/** What the switch's choice means for the slide, where its picture does not say it. */
export function backgroundSays(choice: BackgroundFrom, hasDefault: boolean): string {
  if (choice === 'next')
    return 'It shows the background of the slide after it. After the last slide of the deck, that is the next item of the playlist.';
  if (choice === 'before' && !hasDefault)
    return 'It shows the background that is running when it comes up: that of the slide or the item before it.';
  return '';
}

/**
 * The Slide panel's background, props only. First the switch of where it comes from: 'Same as before' (the slide has
 * none of its own; 'Default' where the presentation has one, which then shows), 'Same as next' and 'Its own'. Then the
 * picture the slide shows and where it comes from, 'Replace…', and the scope as a radio group ('This slide', 'All N
 * slides using it') when other slides show it too. Under 'Its own', without a picture, its colour; under the other
 * two a slide that shows no picture is drawn see-through, not black.
 */
export function BackgroundReplaceView(props: BackgroundReplaceViewProps) {
  const id = useId();
  const none = !props.from;
  const own = props.choice === 'own';
  const says = backgroundSays(props.choice, props.hasDefault);
  return (
    <div className="col" style={{ gap: 6 }} role="group" aria-labelledby={`${id}-head`} data-slide-background>
      <span id={`${id}-head`} className="small" style={{ color: 'var(--fg2)' }}>
        Background
      </span>
      <div data-background-from={props.choice}>
        <Radios
          label="Where the background comes from"
          bar
          value={props.choice}
          disabled={props.readOnly}
          options={[
            { value: 'before', label: props.hasDefault ? 'Default' : 'Same as before' },
            { value: 'next', label: 'Same as next' },
            { value: 'own', label: 'Its own' },
          ]}
          onChange={props.onChoice}
        />
      </div>
      <div className="row">
        <Preview name={props.name} thumb={props.thumb} color={own ? props.color : undefined} through={!own} />
        <span className="grow col" style={{ gap: 2, minWidth: 0 }}>
          {!none && <span className="ellipsis small">{props.name}</span>}
          <span className="muted small">
            {none && own && props.clears ? 'None: it clears the background' : backgroundSource(props.from)}
          </span>
        </span>
        <button type="button" className="small" disabled={props.readOnly} onClick={props.onReplace}>
          {none ? 'Choose…' : 'Replace…'}
        </button>
      </div>
      {says && (
        <span className="muted small" data-background-says>
          {says}
        </span>
      )}
      {own && props.color && (
        <div className="row" data-slide-color>
          <span className="grow small">Color</span>
          <ColorPill
            value={props.color}
            alpha={false}
            disabled={props.readOnly}
            ariaLabel="Background color"
            onChange={(c) => props.onColor?.(c)}
          />
        </div>
      )}
      {props.count > 1 && (
        <fieldset
          className="col"
          style={{ gap: 4, border: 0, margin: 0, padding: 0 }}
          disabled={props.readOnly}
        >
          <legend className="small" style={{ padding: 0, marginBottom: 2, color: 'var(--fg2)' }}>
            {none ? 'Choose for' : 'Replace on'}
          </legend>
          <label className="check">
            <input
              type="radio"
              name={`${id}-scope`}
              value="slide"
              checked={props.scope === 'slide'}
              onChange={() => props.onScope('slide')}
            />
            This slide
          </label>
          <label className="check">
            <input
              type="radio"
              name={`${id}-scope`}
              value="all"
              checked={props.scope === 'all'}
              onChange={() => props.onScope('all')}
            />
            {none
              ? `All ${props.count} slides without a background image`
              : `All ${props.count} slides using it`}
          </label>
        </fieldset>
      )}
    </div>
  );
}

/**
 * The colours at the top of the Background dialog: the theme's and any other, for this slide or for every slide without
 * a picture, as the Background section of the side panel sets it. One of the theme's closes the dialog, as a picture does.
 */
export function BackgroundColors({
  p,
  slide,
  onDone,
}: {
  p: Presentation;
  slide: Slide;
  onDone: () => void;
}) {
  const [scope, setScope] = useState<BackgroundScope>('slide');
  const now = colorThere(p, slide);
  const pictured = slideColor(p, slide) === undefined;
  const swatches = useMemo(() => {
    const theme = themeColors(p, slide);
    return theme.length ? theme : lookColors(lookOf(p));
  }, [p, slide]);
  if (!now) return null;
  const count = slidesUsingBackground(p, undefined).length + (pictured ? 1 : 0);
  const set = (c: Rgba) => colorBackgroundInstead(slide.id, c, count > 1 ? scope : 'slide');
  return (
    <div className="bg-colors" role="group" aria-label="Background color" data-background-colors>
      <span>Color</span>
      <span className="bg-swatches">
        {swatches.map(({ color, name }) => (
          <button
            key={name}
            type="button"
            className="bg-swatch"
            aria-label={name ?? rgbaCssString(color)}
            title={name}
            aria-pressed={!pictured && rgbaCssString(color) === rgbaCssString(now)}
            style={{ background: rgbaCssString(color) }}
            onClick={() => {
              set(color);
              if (scope === 'all' && count > 1)
                toast(`Background color set on ${plural(count, 'slide')}.`, 'ok');
              onDone();
            }}
          />
        ))}
      </span>
      <ColorPill value={now} alpha={false} ariaLabel="Another background color" onChange={set} />
      {count > 1 && (
        <Radios
          label="Color for"
          value={scope}
          options={[
            { value: 'slide', label: 'This slide' },
            { value: 'all', label: `All ${count} slides without an image` },
          ]}
          onChange={setScope}
        />
      )}
    </div>
  );
}

/** Where a background is looked for on a slide that a countdown fills (design/38): what is there, and its settings. */
export function CountdownNote({
  slideId,
  onOpen,
  inPicker,
}: {
  slideId: string;
  onOpen?: () => void;
  inPicker?: boolean;
}) {
  return (
    <div className="row wrap" style={{ gap: 8 }} data-countdown-note>
      <Icon name="timer" size={14} />
      <span className="grow small">
        A countdown fills this slide.{inPicker ? ' A background you choose here takes its place.' : ''}
      </span>
      <button
        type="button"
        className="small"
        onClick={() => {
          selectObject(undefined);
          pickCountdown(slideId);
          onOpen?.();
        }}
      >
        Countdown settings
      </button>
    </div>
  );
}

/** The library's media item `id`, its name and its preview. */
function useMediaInfo(id: string | undefined): { name: string; thumb?: string; media?: Media } {
  const media = useLibrary((s) => s.data.media);
  if (!id) return { name: 'None' };
  const m = media.find((x) => x.id === id);
  const h = tileHash(m);
  return { name: m?.name ?? 'Missing media', thumb: h ? fileUrl(h) : undefined, media: m };
}

/** The Slide panel's background section, bound to the editor (`BackgroundReplaceView`). */
export function SlideBackgroundSection({
  slide,
  p,
  readOnly,
  onOpenCountdown,
}: {
  slide: Slide;
  p: Presentation;
  readOnly: boolean;
  onOpenCountdown?: () => void;
}) {
  const [chosen, setScope] = useState<BackgroundScope>('slide');
  const [picking, setPicking] = useState(false);
  /** The slide 'Its own' was chosen for and that has none yet: stored only when a picture or a colour is chosen. */
  const [ownFor, setOwnFor] = useState<string>();
  const objectLock = useEditorTools().objectLock;
  const stored = backgroundFrom(slide);
  const waits = stored !== 'own' && ownFor === slide.id;
  const choice = waits ? 'own' : stored;
  // Waiting for its own, the slide is shown as it is without the next slide's: that is what a choice replaces.
  const { backgroundFromNext: _next, ...bare } = slide;
  const shown = waits ? bare : slide;
  const cur = slideBackground(p, shown);
  const countdown = useSlideCountdown(slide);
  const info = useMediaInfo(cur?.mediaId);
  const count = waits ? 1 : slidesUsingBackground(p, cur?.mediaId).length;
  const scope = count > 1 ? chosen : 'slide';
  if (countdown)
    return (
      <div className="col" style={{ gap: 6 }} role="group" aria-label="Background" data-slide-background>
        <span className="small" style={{ color: 'var(--fg2)' }}>
          Background
        </span>
        <CountdownNote slideId={slide.id} onOpen={onOpenCountdown} />
      </div>
    );
  return (
    <>
      <BackgroundReplaceView
        name={info.name}
        thumb={info.thumb}
        color={slideColor(p, shown)}
        onColor={(c) => !readOnly && colorSlideBackground(slide.id, c, scope)}
        from={cur?.from}
        scope={scope}
        count={count}
        hasDefault={!!p.backgroundMediaId}
        readOnly={readOnly}
        onScope={setScope}
        onReplace={() => setPicking(true)}
        choice={choice}
        clears={!!slide.clearBackground}
        onChoice={(c) => {
          if (readOnly) return;
          // Its own is a picture or a colour to choose: the slide changes when one is.
          setOwnFor(c === 'own' && stored !== 'own' ? slide.id : undefined);
          if (c !== 'own' && c !== stored) slideBackgroundFrom(slide.id, c);
        }}
      />
      {/* Follow-up 0.17.0 item 1 (with OBJECT_LOCK_ON): a locked imported background is freed here too. */}
      {objectLock && hasLockedBackground(slide, { objectLock }) && (
        <div className="row">
          <button
            type="button"
            className="small"
            data-action="unlock-background"
            disabled={readOnly}
            onClick={() => unlockBackground(slide.id, { objectLock })}
          >
            Unlock background
          </button>
        </div>
      )}
      {picking && (
        <MediaPickerDialog
          title={scope === 'all' ? `Replace the background on ${plural(count, 'slide')}` : 'Slide background'}
          kinds={['image', 'video']}
          backgroundsFirst
          needsSize
          onClose={() => setPicking(false)}
          onPick={(m) => {
            setPicking(false);
            if (readOnly) return;
            replaceBackgroundWith(slide.id, m, scope);
            if (scope === 'all' && count > 1)
              toast(`Background replaced on ${plural(count, 'slide')}.`, 'ok');
          }}
        />
      )}
    </>
  );
}

export type ReplaceOnAllSlidesViewProps = {
  /** The deck's background (`deckBackground`): its name, or undefined with none. */
  name?: string;
  count: number;
  readOnly: boolean;
  onReplace: () => void;
};

/** The Presentation panel's 'Replace on all slides…', props only, with what it will replace. */
export function ReplaceOnAllSlidesView(props: ReplaceOnAllSlidesViewProps) {
  return (
    <div className="row" data-replace-all-backgrounds>
      <span className="grow muted small">
        {props.name
          ? `${props.name} is the background of ${plural(props.count, 'slide')}.`
          : `${plural(props.count, 'slide')} ${props.count === 1 ? 'has' : 'have'} no background image.`}
      </span>
      <button
        type="button"
        className="small"
        disabled={props.readOnly || !props.count}
        onClick={props.onReplace}
      >
        Replace on all slides…
      </button>
    </div>
  );
}

/**
 * 'Replace on all slides…' bound to the editor: the deck's background (its default, else the picture most
 * slides show) replaced on every slide using it, with a picture of any aspect (`replaceBackgroundOf`). Only where
 * a slide has a background of its own; elsewhere the default background above it is every slide's.
 */
export function ReplaceOnAllSlides({ p, readOnly }: { p: Presentation; readOnly: boolean }) {
  const [picking, setPicking] = useState(false);
  const old = deckBackground(p);
  const info = useMediaInfo(old);
  const count = slidesUsingBackground(p, old).length;
  if (!hasOwnBackgrounds(p)) return null;
  return (
    <>
      <ReplaceOnAllSlidesView
        name={old ? info.name : undefined}
        count={count}
        readOnly={readOnly}
        onReplace={() => setPicking(true)}
      />
      {picking && (
        <MediaPickerDialog
          title={`Replace the background on ${plural(count, 'slide')}`}
          kinds={['image', 'video']}
          backgroundsFirst
          needsSize
          onClose={() => setPicking(false)}
          onPick={(m) => {
            setPicking(false);
            if (readOnly) return;
            replaceDeckBackground(old, m);
            toast(`Background replaced on ${plural(count, 'slide')}.`, 'ok');
          }}
        />
      )}
    </>
  );
}
