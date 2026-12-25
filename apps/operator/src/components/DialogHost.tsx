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
}: {
  chunk: Chunk<(props: P) => ReactNode>;
  props: P;
  name: string;
  title: string;
}) {
  const s = useChunk(chunk);
  const [held, setHeld] = useState(false);
  if (s.status === 'loaded' && s.value) return createElement(s.value as FunctionComponent<P>, props);
  return (
    <Dialog title={title} onClose={props.onClose} width={480}>
      {s.status === 'failed' ? (
        <PageError
          route={name}
          held={held}
          retry={() => void retryPage(chunk as Chunk<unknown>).then(setHeld)}
        />
      ) : (
        <span className="muted">Loading…</span>
      )}
    </Dialog>
  );
}
