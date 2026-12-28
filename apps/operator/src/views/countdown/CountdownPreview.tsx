import { hubNow } from '@ordo/client';
import type { CountdownSpec } from '@ordo/domain';
import { useEffect, useRef, useState } from 'react';
import { useLibrary } from '../../state/library.ts';
import type { CountdownPreviewReq, CountdownPreviewRes } from '../../workers/countdown.worker.ts';
import { countdownThumb } from './thumb.ts';

/** A countdown running as if it came up now: one to a time of day shows the time that is left. A new `end` shows how it ends now. */
export function CountdownPreview({ spec, end }: { spec: CountdownSpec; end: number }) {
  const host = useRef<HTMLDivElement>(null);
  const worker = useRef<Worker | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const timeZone = useLibrary((s) => s.data.settings.general.timeZone);
  const first = useRef({ spec, timeZone });
  first.current = { spec, timeZone };
  const key = JSON.stringify([spec, timeZone]);

  // The canvas is made here, not by React: one that was handed to a worker cannot be handed over again.
  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    if (typeof canvas.transferControlToOffscreen !== 'function') {
      setFailed(true);
      return;
    }
    host.current?.prepend(canvas);
    const w = new Worker(new URL('../../workers/countdown.worker.ts', import.meta.url), {
      type: 'module',
      name: 'ordo-countdown-preview',
    });
    w.addEventListener('message', (ev: MessageEvent<CountdownPreviewRes>) =>
      setFailed(ev.data.state === 'failed'),
    );
    w.addEventListener('error', () => setFailed(true));
    const off = canvas.transferControlToOffscreen();
    w.postMessage(
      { t: 'start', canvas: off, now: hubNow(), ...first.current } satisfies CountdownPreviewReq,
      [off],
    );
    worker.current = w;
    // Nobody sees it in a window that is hidden.
    const tell = () => w.postMessage({ t: 'play', playing: !document.hidden } satisfies CountdownPreviewReq);
    tell();
    document.addEventListener('visibilitychange', tell);
    return () => {
      document.removeEventListener('visibilitychange', tell);
      worker.current = undefined;
      w.terminate();
      canvas.remove();
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the settings, not the object that holds them
  useEffect(() => {
    worker.current?.postMessage({ t: 'spec', spec, timeZone, now: hubNow() } satisfies CountdownPreviewReq);
  }, [key]);
  useEffect(() => {
    if (end) worker.current?.postMessage({ t: 'end' } satisfies CountdownPreviewReq);
  }, [end]);

  return (
    <div
      className="cd-preview"
      ref={host}
      style={countdownThumb(spec.scene)}
      data-state={failed ? 'failed' : 'shown'}
    >
      {failed && (
        <span className="ed-video-badge" role="status">
          This computer can’t draw this countdown.
        </span>
      )}
    </div>
  );
}
