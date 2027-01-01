import type { Presentation } from '@ordo/domain';
import { useState } from 'react';
import { CommentBox, CommentThread, threads } from '../../components/Comments.tsx';
import { Icon } from '../../components/Icons.tsx';
import { confirmDialog } from '../../components/Confirm.tsx';
import { mayEdit, useAccess } from '../../lib/access.ts';
import {
  addComment,
  deleteComment,
  resolveComment,
  useComments,
  useDeckComments,
} from '../../state/deckComments.ts';
import { pageScope } from '../../state/session.ts';

export function CommentsButton(props: {
  deckId: string;
  open: boolean;
  onClick: () => void;
  icon?: boolean;
}) {
  useDeckComments(props.deckId);
  const n = useComments((s) => s.list.filter((c) => !c.replyTo && !c.resolvedBy).length);
  return (
    <button
      type="button"
      className={`small ${props.open ? 'on' : 'ghost'}`}
      aria-pressed={props.open}
      aria-label={props.icon ? `Comments${n ? ` (${n})` : ''}` : undefined}
      title={props.icon ? 'Comments' : undefined}
      onClick={props.onClick}
    >
      {props.icon ? (
        <>
          <Icon name="message" size={20} />
          {n > 0 && <span className="gs-count">{n}</span>}
        </>
      ) : (
        `Comments${n ? ` (${n})` : ''}`
      )}
    </button>
  );
}

/** Comments beside the slide (design/31 W11): this slide's, or the whole deck's by slide. */
export function CommentsPanel(props: {
  p: Presentation;
  slideId?: string;
  onSlide: (id: string) => void;
  onClose: () => void;
}) {
  const { p, slideId } = props;
  const list = useComments((s) => s.list);
  // Whoever may only look says what they think, and takes back their own words (design/34 §4.2).
  const edits = mayEdit(useAccess('presentations', p.id));
  // Nobody finds another's words in the box.
  const keep = (on: string) => `${pageScope()} ${p.id} ${on}`;
  const [all, setAll] = useState(false);
  const [resolved, setResolved] = useState(false);
  const slides = p.sections.flatMap((s) => s.slides);
  const number = new Map(slides.map((s, i) => [s.id, i + 1]));
  const shown = threads(list).filter(
    (t) => (all || t.first.slideId === slideId) && (resolved || !t.first.resolvedBy),
  );
  if (all) shown.sort((a, b) => (number.get(a.first.slideId) ?? 1e9) - (number.get(b.first.slideId) ?? 1e9));
  return (
    <aside className="comments-panel" aria-label="Comments" data-comments>
      <div className="row">
        <b>Comments</b>
        <span className="spacer" />
        <button type="button" className="small ghost" aria-label="Close comments" onClick={props.onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>
      <div className="row">
        <button type="button" className={`small ${all ? 'ghost' : 'on'}`} onClick={() => setAll(false)}>
          This slide
        </button>
        <button type="button" className={`small ${all ? 'on' : 'ghost'}`} onClick={() => setAll(true)}>
          All slides
        </button>
        <label className="check small">
          <input type="checkbox" checked={resolved} onChange={(e) => setResolved(e.target.checked)} />
          Resolved
        </label>
      </div>
      <div className="comments-list">
        {shown.length === 0 && (
          <p className="muted small">
            {resolved
              ? all
                ? 'No comments.'
                : 'No comments on this slide.'
              : all
                ? 'No open comments.'
                : 'No open comments on this slide.'}
          </p>
        )}
        {shown.map((t) => (
          <div key={t.first.id}>
            {all &&
              (number.has(t.first.slideId) ? (
                <button type="button" className="small ghost" onClick={() => props.onSlide(t.first.slideId)}>
                  Slide {number.get(t.first.slideId)}
                </button>
              ) : (
                <span className="muted small">On a slide that is gone</span>
              ))}
            <CommentThread
              {...t}
              keep={keep(t.first.id)}
              onAnswer={(text) => addComment(p.id, t.first.slideId, text, t.first.id)}
              onResolve={edits ? (v) => void resolveComment(p.id, t.first.id, v) : undefined}
              mayDelete={(c) => edits || !!c.mine}
              onDelete={(c) =>
                void confirmDialog(
                  'Delete this comment?',
                  c.id === t.first.id && t.answers.length
                    ? 'Its replies will be deleted too.'
                    : 'This can’t be undone.',
                  'Delete',
                ).then((ok) => {
                  if (ok) void deleteComment(p.id, c.id);
                })
              }
            />
          </div>
        ))}
      </div>
      {slideId && !all && (
        <CommentBox
          key={slideId}
          keep={keep(slideId)}
          label="Comment on this slide"
          onSay={(text) => addComment(p.id, slideId, text)}
        />
      )}
    </aside>
  );
}
