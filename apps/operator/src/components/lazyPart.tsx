import { createElement, type FunctionComponent, type ReactNode, useState } from 'react';
import { type Chunk, chunk, useChunk } from '../pages.ts';
import { PageError } from './ErrorBoundary.tsx';
import { retryPage } from './PageHost.tsx';

type How = { quiet?: boolean; loading?: ReactNode; retry?: (c: Chunk<unknown>) => Promise<boolean> };

function PartHost<P extends object>({
  part,
  props,
  name,
  how: { quiet = false, loading = null, retry = retryPage },
}: {
  part: Chunk<(props: P) => ReactNode>;
  props: P;
  name: string;
  how: How;
}) {
  const s = useChunk(part);
  const [held, setHeld] = useState(false);
  if (s.status === 'loaded' && s.value) return createElement(s.value as FunctionComponent<P>, props);
  if (s.status !== 'failed') return loading;
  if (quiet) return null;
  return (
    <PageError
      route={name}
      part="window"
      held={held}
      retry={() => void retry(part as Chunk<unknown>).then(setHeld)}
    />
  );
}

/**
 * A part of a page that loads when it is first shown (design/28 §17, "The hub is away"). Not React.lazy: one that cannot be loaded, as the
 * hub is away, throws there, and takes the whole page with it and what somebody is writing. Here the page stays, and the
 * part says so with a Try again, or is left out (`quiet`) where nobody asked for it.
 */
export function lazyPart<M, P extends object>(
  name: string,
  load: () => Promise<M>,
  pick: (m: M) => (props: P) => ReactNode,
  how: How = {},
) {
  const c = chunk(name, () => load().then(pick));
  return (props: P) => <PartHost part={c} props={props} name={name} how={how} />;
}
