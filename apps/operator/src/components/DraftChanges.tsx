import { draftChanges, dressedSlide, type Presentation, type Slide } from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import { useMemo } from 'react';
import { useMediaLookup } from '../hooks.ts';
import { stillHash, useThumb } from '../services/thumbs.ts';
import { Dialog } from './Dialog.tsx';

/** More slides than this are counted, not drawn. */
const SHOWN = 40;

function Picture({ p, slide, label }: { p: Presentation; slide: Slide; label: string }) {
  const media = useMediaLookup();
  const bg = shownBackground(p, slide);
  const url = useThumb(
    dressedSlide(p, slide),
    {
      isSong: p.kind === 'song',
      presentationId: p.id,
      media,
      bg: bg ? stillHash(media(bg)) : undefined,
      width: 320,
    },
    true,
  );
  return (
    <figure className="draft-change-pic">
      {url ? <img src={url} alt="" draggable={false} /> : <div className="ph" />}
      <figcaption className="small muted">{label}</figcaption>
    </figure>
  );
}

/** What a draft that is not in its deck yet changes there (design/28 §17.4): each slide before and after. */
export function DraftChanges(props: {
  base: Presentation;
  draft: Presentation;
  onClose: () => void;
  footer?: React.ReactNode;
}) {
  const { base, draft } = props;
  const { slides, moved, renamed } = useMemo(() => draftChanges(base, draft), [base, draft]);
  return (
    <Dialog
      title={`Not in the ${base.kind === 'song' ? 'song' : 'deck'} yet`}
      onClose={props.onClose}
      footer={props.footer}
      width={720}
    >
      <div className="col" style={{ gap: 12 }} data-draft-changes={slides.length}>
        {renamed && (
          <span>
            The name: “{base.title}” becomes “{draft.title}”.
          </span>
        )}
        {moved && <span>The order of the slides.</span>}
        {slides.slice(0, SHOWN).map((c) => (
          <section key={c.id} className="draft-change" aria-label={`Slide ${c.n}`}>
            <b>
              {!c.was
                ? `Slide ${c.n} is new`
                : !c.now
                  ? `Slide ${c.n} is deleted`
                  : `Slide ${c.n}${c.was.hidden === c.now.hidden ? '' : c.now.hidden ? ', now hidden' : ', shown again'}`}
            </b>
            <div className="draft-change-pics">
              {c.was && <Picture p={base} slide={c.was} label="In the deck when you changed it" />}
              {c.now && <Picture p={draft} slide={c.now} label="Yours" />}
            </div>
          </section>
        ))}
        {slides.length > SHOWN && <span className="muted">And {slides.length - SHOWN} more slides.</span>}
        {!slides.length && !moved && !renamed && <span className="muted">Settings of the deck.</span>}
      </div>
    </Dialog>
  );
}
