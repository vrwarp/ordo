import { createElement, type FunctionComponent, type ReactNode, useState } from 'react';
import { type Chunk, useChunk } from '../pages.ts';
import { Dialog } from './Dialog.tsx';
import { PageError } from './ErrorBoundary.tsx';
import { retryPage } from './PageHost.tsx';

/**
 * A window from a chunk of its own, loaded when it is first opened. A failed load shows the page's error in a dialog with
 * Try again (retryPage: never reloads while a service runs from this page), never a silent close.
 */
export function DialogHost<P extends { onClose?: () => void }>({
  chunk,
  props,
  name,
  title,
  loading,
  retry = retryPage,
  onClose = props.onClose,
  note,
}: {
  chunk: Chunk<(props: P) => ReactNode>;
  props: P;
  name: string;
  title: string;
  /** What shows while it loads, when not this dialog with "Loading…". */
  loading?: ReactNode;
  /** Decks' own Try again, which knows its shows (decks/pages.tsx). */
  retry?: (chunk: Chunk<unknown>) => Promise<boolean>;
  /** Closes the error of a window that closes itself otherwise. */
  onClose?: () => void;
  /** Said under the error. */
  note?: string;
}) {
  const s = useChunk(chunk);
  const [held, setHeld] = useState(false);
  if (s.status === 'loaded' && s.value) return createElement(s.value as FunctionComponent<P>, props);
  if (s.status !== 'failed' && loading !== undefined) return loading;
  return (
    <Dialog title={title} onClose={onClose} width={480}>
      {s.status === 'failed' ? (
        <>
          <PageError
            route={name}
            held={held}
            part="window"
            retry={() => void retry(chunk as Chunk<unknown>).then(setHeld)}
          />
          {note && <span className="muted">{note}</span>}
        </>
      ) : (
        <span className="muted">Loading…</span>
      )}
    </Dialog>
  );
}
