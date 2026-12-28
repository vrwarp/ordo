import { QR_QUIET, qrMatrix, qrPath } from '@ordo/client/qr.ts';
import { scanCodes } from '@ordo/client/scan.ts';
import { useEffect, useRef, useState } from 'react';

export function Qr({ text, label }: { text: string; label: string }) {
  const m = qrMatrix(text);
  const size = m.length + 2 * QR_QUIET;
  return (
    <figure className="qr">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
        data-qr={text}
      >
        <rect width={size} height={size} fill="#fff" />
        <path d={qrPath(m)} fill="#000" />
      </svg>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

export function Scan({ onText }: { onText: (t: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const on = useRef(onText);
  on.current = onText;
  useEffect(() => {
    let gone = false;
    const scan = scanCodes(video.current!, (t) => on.current(t), 'environment');
    scan.then(
      (s) => gone && s.stop(),
      () => !gone && setError('This page cannot use the camera. Allow it in the settings of the iPad.'),
    );
    return () => {
      gone = true;
      void scan.then((s) => s.stop()).catch(() => {});
    };
  }, []);
  return error ? <p>{error}</p> : <video ref={video} className="scan" muted playsInline />;
}
