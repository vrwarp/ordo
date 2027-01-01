import { useState } from 'react';
import { setMyName, useLocks } from '../state/slideLocks.ts';

/** A comment on a slide, as the hub lists it (design/31 W11). */
export type Comment = {
  id: string;
  slideId: string;
  replyTo?: string;
  name: string;
  text: string;
  at: string;
  guest?: true;
  /** Written by whoever is signed in with an account here. */
  mine?: true;
  resolvedBy?: string;
};

const when = (at: string) =>
  new Date(at).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** What is written and not sent, by `keep`: for as long as the page is open. */
const unsent = new Map<string, string>();

/** A box to write in; it empties once the hub has the words, and keeps them when it has not. */
export function CommentBox(props: {
  label: string;
  /** Names what it is written on: the words wait there while the box is away (another slide, the panel closed). */
  keep?: string;
  onSay: (text: string) => Promise<boolean>;
  autoFocus?: boolean;
}) {
  const name = useLocks((s) => s.name);
  // Asked of someone without a name from the start, and kept once it is given: nothing moves while they write.
  const [asksName] = useState(!name);
  const { keep } = props;
  const [text, setText] = useState(() => (keep && unsent.get(keep)) || '');
  const write = (t: string) => {
    setText(t);
    if (!keep) return;
    if (t) unsent.set(keep, t);
    else unsent.delete(keep);
  };
  const [busy, setBusy] = useState(false);
  const say = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await props.onSay(text)) write('');
    setBusy(false);
  };
  return (
    <div className="comment-box">
      <textarea
        aria-label={props.label}
        placeholder={props.label}
        rows={2}
        maxLength={2000}
        autoFocus={props.autoFocus}
        value={text}
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void say();
        }}
      />
      {asksName && (
        <input
          // Given in another box: it is in this one too.
          key={name}
          aria-label="Your name"
          placeholder="Your name"
          maxLength={40}
          defaultValue={name}
          onBlur={(e) => setMyName(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      )}
      <button
        type="button"
        className="small primary"
        disabled={!text.trim() || busy}
        onClick={() => void say()}
      >
        {busy ? 'Sending…' : 'Send'}
      </button>
    </div>
  );
}

/** One comment and its answers. */
export function CommentThread(props: {
  first: Comment;
  answers: Comment[];
  /** As a `CommentBox`'s, for the reply. */
  keep?: string;
  onAnswer: (text: string) => Promise<boolean>;
  onResolve?: (resolved: boolean) => void;
  onDelete?: (c: Comment) => void;
  /** Which ones: all of them when absent. */
  mayDelete?: (c: Comment) => boolean;
}) {
  const { first, answers, keep } = props;
  const [answering, setAnswering] = useState(() => !!keep && unsent.has(keep));
  return (
    <div className={`comment ${first.resolvedBy ? 'done' : ''}`} data-comment={first.id}>
      {[first, ...answers].map((c) => (
        <div key={c.id} className="comment-one">
          <div className="comment-who">
            <b>{c.name}</b>
            {c.guest && <span className="tag">Via link</span>}
            <span className="muted small">{when(c.at)}</span>
            {props.onDelete && (props.mayDelete?.(c) ?? true) && (
              <button
                type="button"
                className="ghost small"
                aria-label={`Delete ${c.name}’s comment`}
                onClick={() => props.onDelete?.(c)}
              >
                Delete
              </button>
            )}
          </div>
          <p>{c.text}</p>
        </div>
      ))}
      {first.resolvedBy && <span className="muted small">Resolved by {first.resolvedBy}</span>}
      {answering ? (
        <CommentBox
          label="Reply"
          keep={keep}
          autoFocus
          onSay={async (t) => {
            const ok = await props.onAnswer(t);
            if (ok) setAnswering(false);
            return ok;
          }}
        />
      ) : (
        <div className="row">
          {!first.resolvedBy && (
            <button type="button" className="small ghost" onClick={() => setAnswering(true)}>
              Reply
            </button>
          )}
          {props.onResolve && (
            <button
              type="button"
              className="small ghost"
              onClick={() => props.onResolve?.(!first.resolvedBy)}
            >
              {first.resolvedBy ? 'Reopen' : 'Resolve'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** First comments with their answers, in the order they were written. */
export function threads(list: readonly Comment[]): { first: Comment; answers: Comment[] }[] {
  return list
    .filter((c) => !c.replyTo)
    .map((first) => ({ first, answers: list.filter((c) => c.replyTo === first.id) }));
}
