import type { GeneratedSpec } from '@ordo/domain';
import { useEffect, useRef, useState } from 'react';
import type { PreviewReq, PreviewRes } from '../../workers/generated.worker.ts';

const SAYS: Record<PreviewRes['state'], string | undefined> = {
  waiting: 'Getting ready…',
  shown: undefined,
  failed: 'This computer can’t draw this background. Try another option.',
  webgl:
    'This browser can’t draw generated backgrounds because WebGL 2 isn’t available. Try an up-to-date version of Chrome, Edge, or Firefox with graphics acceleration turned on.',
};

/** A generated background, moving. A new `moment` shows its passing moment now. */
export function MotionPreview(props: {
  spec: GeneratedSpec;
  playing: boolean;
  moment: number;
  level?: number;
  words: readonly string[];
}) {
  const { spec, playing, moment, level } = props;
  const host = useRef<HTMLDivElement>(null);
  const worker = useRef<Worker | undefined>(undefined);
  const [state, setState] = useState<PreviewRes['state']>('waiting');
  const first = useRef({ spec, playing, level });
  first.current = { spec, playing, level };

  // The canvas is made here, not by React: one that was handed to a worker cannot be handed over again.
  useEffect(() => {
    const canvas = document.createElement('canvas');
    if (typeof canvas.transferControlToOffscreen !== 'function') {
      setState('webgl');
      return;
    }
    host.current?.prepend(canvas);
    const w = new Worker(new URL('../../workers/generated.worker.ts', import.meta.url), {
      type: 'module',
      name: 'ordo-generated-preview',
    });
    w.addEventListener('message', (ev: MessageEvent<PreviewRes>) => setState(ev.data.state));
    w.addEventListener('error', () => setState('failed'));
    const off = canvas.transferControlToOffscreen();
    w.postMessage({ t: 'start', canvas: off, ...first.current } satisfies PreviewReq, [off]);
    worker.current = w;
    return () => {
      worker.current = undefined;
      w.terminate();
      canvas.remove();
    };
  }, []);

  useEffect(() => {
    worker.current?.postMessage({ t: 'spec', spec } satisfies PreviewReq);
  }, [spec]);
  useEffect(() => {
    if (level !== undefined) worker.current?.postMessage({ t: 'level', level } satisfies PreviewReq);
  }, [level]);
  // Nobody sees it in a window that is hidden.
  useEffect(() => {
    const tell = () =>
      worker.current?.postMessage({ t: 'play', playing: playing && !document.hidden } satisfies PreviewReq);
    tell();
    document.addEventListener('visibilitychange', tell);
    return () => document.removeEventListener('visibilitychange', tell);
  }, [playing]);
  useEffect(() => {
    if (moment) worker.current?.postMessage({ t: 'moment' } satisfies PreviewReq);
  }, [moment]);

  const says = SAYS[state];
  const toneClass = spec.tone === 'light' ? ' light' : '';
  return (
    <div className="mixer-preview" ref={host} data-state={state}>
      {props.words.length > 0 && spec.words !== 'none' && (
        <div className={`mixer-words ${spec.words ?? ''}${toneClass}`} aria-hidden="true">
          {props.words.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </div>
      )}
      {says && (
        <span className="ed-video-badge" role="status">
          {says}
        </span>
      )}
    </div>
  );
}
