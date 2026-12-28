import { fileUrl } from '@ordo/client';
import { firstText, type Look, type Media, type Slide } from '@ordo/domain';
import { memo } from 'react';
import { midiTriggerBadge, slideMidiTrigger } from '../../components/MidiTriggerPicker.tsx';
import { useVisible } from '../../hooks.ts';
import type { SectionTone } from '../../lib/sectionColors.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';

/** What a screen's dot on the armed or live tile means (health.ts `armDot`). */
const ARM_WORDS = { green: 'ready', amber: 'getting ready', red: 'failed', grey: 'not ready' } as const;

export type ThumbMarks = {
  live: boolean;
  armed: boolean;
  /** Per-output arm dots (only for the armed/live cue). */
  dots?: { id: string; name: string; dot: keyof typeof ARM_WORDS }[];
  waiting?: boolean;
  /** The clicks within the slide, and how many are made while it is live (design/36). */
  clicks?: { of: number; made?: number };
  /** Active auto-advance countdown for a live loop slide. */
  autoAdvance?: { durationMs: number; elapsedMs: number; key: string };
};

export type SlideSectionBand = {
  label: string;
  short?: string;
  tone: SectionTone;
  /** True on the first slide of a section group (shows the section badge + label). */
  isFirst?: boolean;
  onJump?: () => void;
  /** What a click on the label does. */
  jumpTitle?: string;
  onDoubleJump?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
};

/** A slide thumbnail rendered by the worker, with a text fallback until it arrives. */
export const SlideThumb = memo(function SlideThumb(props: {
  slide?: Slide;
  /** The slide's presentation: its deck-embedded faces draw the thumbnail (B3 embedded fonts). */
  presentationId?: string;
  isSong: boolean;
  bgMediaId?: string;
  media: (id: string) => Media | undefined;
  look?: Look;
  label: string;
  number?: number;
  marks: ThumbMarks;
  width: number;
  /** A hidden slide (design/27 §9): drawn dimmed; Next skips it, a click still shows it. */
  hidden?: boolean;
  /** ProPresenter-style color-coded footer band fused onto the slide frame (design/30 §5.1). */
  sectionBand?: SlideSectionBand;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onContextMenu?: (e: React.MouseEvent<HTMLDivElement>) => void;
  footer?: React.ReactNode;
}) {
  const [ref, visible] = useVisible<HTMLDivElement>();
  const midiPresets = useLibrary((s) => s.data.settings.surfaces.midiPresets);
  const midiBadge = props.slide ? midiTriggerBadge(slideMidiTrigger(props.slide), midiPresets) : null;
  const bg = props.bgMediaId ? stillHash(props.media(props.bgMediaId)) : undefined;
  const url = useThumb(
    props.slide,
    {
      isSong: props.isSong,
      bg,
      media: props.media,
      look: props.look,
      width: props.width >= 260 ? 480 : 320,
      ...(props.presentationId ? { presentationId: props.presentationId } : {}),
    },
    visible,
  );
  const isTransparent = !bg && props.isSong;
  const cls = `thumb${props.marks.live ? ' live' : ''}${props.marks.armed && !props.marks.live ? ' armed' : ''}${props.hidden ? ' hidden-slide' : ''}${isTransparent ? ' is-transparent' : ''}`;
  const band = props.sectionBand;
  const lights = midiBadge && (
    <span className="tag xs thumb-lights" title={midiBadge.title}>
      {midiBadge.color && <span className="dot" style={{ background: midiBadge.color }} />}
      <span className="ellipsis">{midiBadge.label}</span>
    </span>
  );
  const clicks = props.marks.clicks && (
    <span
      className="tag xs"
      data-clicks={props.marks.clicks.made ?? ''}
      title={
        props.marks.clicks.made === undefined
          ? `GO shows ${props.marks.clicks.of} more on this slide before the next one`
          : `${props.marks.clicks.made} of ${props.marks.clicks.of} clicks made`
      }
    >
      {props.marks.clicks.made === undefined
        ? `${props.marks.clicks.of} ${props.marks.clicks.of === 1 ? 'click' : 'clicks'}`
        : `${props.marks.clicks.made} of ${props.marks.clicks.of}`}
    </span>
  );
  return (
    <div
      ref={ref}
      className={cls}
      onClick={props.onClick}
      onDoubleClick={props.onDoubleClick}
      onContextMenu={props.onContextMenu}
      title={props.label}
    >
      <div className="img-canvas">
        {url || (!props.slide && bg && visible) ? (
          <div className="img" style={{ backgroundImage: `url(${url ?? fileUrl(bg!)})` }} />
        ) : (
          <div className="fallback-text">
            {props.slide ? firstText(props.slide) || props.label : props.label}
          </div>
        )}
        {props.marks.autoAdvance && (
          <div className="thumb-loop-progress" data-loop-progress aria-hidden="true">
            <div
              key={props.marks.autoAdvance.key}
              className="thumb-loop-progress-fill"
              style={{
                animationDuration: `${props.marks.autoAdvance.durationMs}ms`,
                animationDelay: `-${props.marks.autoAdvance.elapsedMs}ms`,
              }}
            />
          </div>
        )}
      </div>
      {props.marks.dots && props.marks.dots.length > 0 && (
        <span className="dots">
          {props.marks.dots.map((d) => (
            <span key={d.id} className={`dot sm ${d.dot}`} title={`${d.name}: ${ARM_WORDS[d.dot]}`} />
          ))}
        </span>
      )}
      {props.marks.armed && !props.marks.live && (
        <span className="next-badge" title="Next shows this slide">
          NEXT
        </span>
      )}
      {props.marks.waiting && <span className="wait" />}
      {band ? (
        <div
          className="cap-band"
          style={{ background: band.tone.bg, color: band.tone.fg }}
          onContextMenu={band.onContextMenu}
        >
          {band.isFirst ? (
            band.onJump ? (
              <button
                type="button"
                className="sec-jump-btn ellipsis grow"
                onClick={(e) => {
                  e.stopPropagation();
                  band.onJump?.();
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  band.onDoubleJump?.();
                }}
                title={band.jumpTitle}
              >
                <span className="sec-badge">{band.short || band.label}</span>
                {props.number !== undefined && <span className="num">{props.number}</span>}
                <span className="ellipsis" style={{ fontWeight: 500, opacity: 0.94 }}>
                  {props.label}
                </span>
              </button>
            ) : (
              <span className="row ellipsis grow" style={{ gap: 5, alignItems: 'center' }}>
                <span className="sec-badge">{band.short || band.label}</span>
                {props.number !== undefined && <span className="num">{props.number}</span>}
                <span className="ellipsis" style={{ fontWeight: 500, opacity: 0.94 }}>
                  {props.label}
                </span>
              </span>
            )
          ) : (
            <span className="row ellipsis grow" style={{ gap: 5, alignItems: 'center' }}>
              {props.number !== undefined && <span className="num">{props.number}</span>}
              <span className="ellipsis" style={{ opacity: 0.9, fontWeight: 500 }}>
                {props.label}
              </span>
            </span>
          )}
          {clicks}
          {lights}
          {props.footer}
        </div>
      ) : (
        <div className="cap">
          {props.number !== undefined && <span className="num">{props.number}</span>}
          <span className="ellipsis grow">{props.label}</span>
          {clicks}
          {lights}
          {props.footer}
        </div>
      )}
    </div>
  );
});

/** Next steps over the slide: this service skips it, or the presentation itself hides it. */
export function HiddenSlideTag({ skipped }: { skipped: boolean }) {
  return (
    <span className="tag" title="Next skips this slide. On Live, a double-click shows it." data-hidden-slide>
      {skipped ? 'skipped' : 'hidden'}
    </span>
  );
}
