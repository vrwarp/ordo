import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FinderReq, FinderRes, LargeState, Named } from '../../workers/finder.worker.ts';

const onVisibility = (changed: () => void) => {
  document.addEventListener('visibilitychange', changed);
  return () => document.removeEventListener('visibilitychange', changed);
};

/**
 * The finder's pictures (design/32 "Finding one"), drawn by one worker for as long as the dialog is open: `show` large
 * and moving in a canvas of its own, the stills of `want` in the time that leaves.
 */
export function useFinderPictures(props: {
  show: Named;
  playing: boolean;
  /** The stills wanted, the most wanted first. None is drawn twice. */
  want: readonly Named[];
}): {
  /** The box the canvas is put into, before what React has in it. */
  host: RefObject<HTMLDivElement | null>;
  /** Of `show`, never of the one before it: 'waiting' from the render in which `show` changes. */
  state: LargeState;
  /** By key: a data URL, or null for a recipe this computer cannot draw. Kept until the dialog closes. */
  stills: ReadonlyMap<string, string | null>;
} {
  const { show, want } = props;
  const host = useRef<HTMLDivElement>(null);
  const worker = useRef<Worker | undefined>(undefined);
  // Every showing has a number of its own: somebody can be back at a picture before the worker has answered what it
  // was asked in between.
  const [before, setBefore] = useState({ ...show, nr: 0 });
  const asked = before.key === show.key ? before : { ...show, nr: before.nr + 1 };
  if (asked !== before) setBefore(asked);
  /** The worker's last answer; without a number it is about every picture. */
  const [said, setSaid] = useState<{ nr?: number; state: LargeState }>({ nr: -1, state: 'waiting' });
  const [stills, setStills] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  // Nobody sees them in a window that is hidden.
  const seen = useSyncExternalStore(
    onVisibility,
    () => !document.hidden,
    () => true,
  );
  const playing = props.playing && seen;
  const wanted = seen ? want : [];

  // The canvas is made here, not by React: one that was handed to a worker cannot be handed over again.
  useEffect(() => {
    const canvas = document.createElement('canvas');
    if (typeof canvas.transferControlToOffscreen !== 'function') {
      setSaid({ state: 'webgl' });
      return;
    }
    host.current?.prepend(canvas);
    const w = new Worker(new URL('../../workers/finder.worker.ts', import.meta.url), {
      type: 'module',
      name: 'ordo-finder',
    });
    w.addEventListener('message', (ev: MessageEvent<FinderRes>) => {
      const m = ev.data;
      if (m.t === 'still') setStills((have) => new Map(have).set(m.key, m.url ?? null));
      else
        setSaid(
          m.state === 'webgl' || m.state === 'lost' ? { state: m.state } : { nr: m.nr, state: m.state },
        );
    });
    w.addEventListener('error', () => setSaid({ state: 'lost' }));
    const off = canvas.transferControlToOffscreen();
    w.postMessage({ t: 'start', canvas: off } satisfies FinderReq, [off]);
    worker.current = w;
    return () => {
      worker.current = undefined;
      w.terminate();
      canvas.remove();
    };
  }, []);

  useEffect(() => {
    worker.current?.postMessage({ t: 'show', ...asked } satisfies FinderReq);
  }, [asked]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list is compared by its keys
  useEffect(() => {
    worker.current?.postMessage({ t: 'stills', want: [...wanted] } satisfies FinderReq);
  }, [wanted.map((w) => w.key).join('\n')]);
  useEffect(() => {
    worker.current?.postMessage({ t: 'play', playing } satisfies FinderReq);
  }, [playing]);

  return {
    host,
    state: said.nr === undefined || said.nr === asked.nr ? said.state : 'waiting',
    stills,
  };
}
