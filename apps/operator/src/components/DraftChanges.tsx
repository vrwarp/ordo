import { draftChanges, dressedSlide, type Presentation, type Slide } from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { type CSSProperties, type ReactNode, useMemo, useState } from 'react';
import { useMediaLookup } from '../hooks.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { Dialog } from './Dialog.tsx';

/** More slides than this are counted, not drawn. */
const SHOWN = 40;

function useSlideThumb(p: Presentation, slide: Slide) {
  const media = useMediaLookup();
  const bg = shownBackground(p, slide);
  return useThumb(
    dressedSlide(p, slide),
    {
      isSong: p.kind === 'song',
      presentationId: p.id,
      media,
      bg: bg ? stillHash(media(bg)) : undefined,
      width: 640,
    },
    true,
  );
}

function SinglePic({ p, slide, badge }: { p: Presentation; slide: Slide; badge: string }) {
  const url = useSlideThumb(p, slide);
  return (
    <div className="draft-change-single">
      {url ? <img src={url} alt="" draggable={false} /> : <div className="ph" />}
      <span className="draft-change-badge is-after">{badge}</span>
    </div>
  );
}

/** Interactive left/right curtain overlay comparing Before (in deck) vs After (yours) on one 16:9 frame. */
function CompareSwipe({
  base,
  draft,
  was,
  now,
  slideNum,
}: {
  base: Presentation;
  draft: Presentation;
  was: Slide;
  now: Slide;
  slideNum: number;
}) {
  const beforeUrl = useSlideThumb(base, was);
  const afterUrl = useSlideThumb(draft, now);
  const [pos, setPos] = useState(50);

  return (
    <div
      className="draft-compare"
      data-draft-compare={slideNum}
      style={{ '--pos': `${pos}%` } as CSSProperties}
    >
      <div className="draft-compare-layer">
        {afterUrl ? <img src={afterUrl} alt="" draggable={false} /> : <div className="ph" />}
        <span className="draft-change-badge is-after">After</span>
      </div>
      <div className="draft-compare-layer is-before">
        {beforeUrl ? <img src={beforeUrl} alt="" draggable={false} /> : <div className="ph" />}
        <span className="draft-change-badge is-before">Before</span>
      </div>
      <div className="draft-compare-divider" aria-hidden="true">
        <span className="draft-compare-handle">‹›</span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={pos}
        className="draft-compare-range"
        aria-label={`Compare before and after for Slide ${slideNum}`}
        onChange={(e) => setPos(Number(e.target.value))}
      />
    </div>
  );
}

/** What a draft that is not in its deck yet changes there (design/28 §17.4): vertical list with left/right before/after overlay swipe per slide. */
export function DraftChanges(props: {
  base: Presentation;
  draft: Presentation;
  onClose: () => void;
  title?: ReactNode;
  lead?: ReactNode;
  footer?: ReactNode;
}) {
  const { base, draft } = props;
  const { slides, moved, renamed } = useMemo(() => draftChanges(base, draft), [base, draft]);
  const what = base.kind === 'song' ? 'song' : 'deck';

  return (
    <Dialog
      title={props.title ?? `Not in the ${what} yet`}
      onClose={props.onClose}
      footer={props.footer}
      width={720}
    >
      <div className="col draft-changes-wrap" data-draft-changes={slides.length}>
        {props.lead && <p className="draft-changes-lead">{props.lead}</p>}
        {renamed && (
          <span className="draft-changes-meta">
            The name: “{base.title}” becomes “{draft.title}”.
          </span>
        )}
        {moved && <span className="draft-changes-meta">The order of the slides changed.</span>}
        {slides.slice(0, SHOWN).map((c) => (
          <section key={c.id} className="draft-change" aria-label={`Slide ${c.n}`}>
            <div className="draft-change-head">
              <b>
                {!c.was
                  ? `Slide ${c.n} is new`
                  : !c.now
                    ? `Slide ${c.n} is deleted`
                    : `Slide ${c.n}${c.was.hidden === c.now.hidden ? '' : c.now.hidden ? ', now hidden' : ', shown again'}`}
              </b>
              {c.was && c.now && <span className="small muted">Swipe ◀ ▶</span>}
            </div>
            {c.was && c.now ? (
              <CompareSwipe base={base} draft={draft} was={c.was} now={c.now} slideNum={c.n} />
            ) : c.now ? (
              <SinglePic p={draft} slide={c.now} badge="New" />
            ) : c.was ? (
              <SinglePic p={base} slide={c.was} badge="Deleted" />
            ) : null}
          </section>
        ))}
        {slides.length > SHOWN && (
          <span className="muted small">And {slides.length - SHOWN} more slides.</span>
        )}
        {!slides.length && !moved && !renamed && <span className="muted">Settings of the {what}.</span>}
      </div>
    </Dialog>
  );
}
