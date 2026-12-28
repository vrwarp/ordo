import { QR_QUIET, qrMatrix, qrPath } from '@ordo/client/qr.ts';
import { scanCodes } from '@ordo/client/scan.ts';
import { useEffect, useRef, useState } from 'react';
import { Asking } from './Asking.tsx';
import type { StageHost } from './host.ts';

function QrCode({ text, label }: { text: string; label: string }) {
  const m = qrMatrix(text);
  const size = m.length + 2 * QR_QUIET;
  return (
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
  );
}

/**
 * Introduces this page to the booth without a hub: it reads the booth's code, then shows its own for the booth's camera.
 * The front camera, so that the page and the booth's screen face each other. It closes by itself once the page follows.
 */
export default function ConnectCode({
  host,
  onBack,
  onClose,
}: {
  host: StageHost;
  onBack: () => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [code, setCode] = useState<string>();
  const [asks, setAsks] = useState(true);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let gone = false;
    const scan = scanCodes(
      el,
      (text) =>
        void host.follow.answer(text, true).then((a) => {
          if (gone) return;
          if ('code' in a) setCode(a.code);
          setError('error' in a ? a.error : undefined);
        }),
      'user',
    );
    scan.then(
      (s) => (gone ? s.stop() : setAsks(false)),
      () => {
        if (gone) return;
        setAsks(false);
        setError('This page cannot use the camera. Allow it in the browser’s settings.');
      },
    );
    return () => {
      gone = true;
      void scan.then((s) => s.stop()).catch(() => undefined);
    };
  }, [host]);
  return (
    <div
      className="connect"
      role="dialog"
      aria-label="Connect with a code"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <h1>Connect with a code</h1>
      <p>
        {code
          ? 'Now hold this code to the camera of the booth’s computer.'
          : 'On the booth’s computer choose “With a code”. Hold this screen to it.'}
      </p>
      {asks && <p role="status">Allow the camera, if this iPad asks.</p>}
      <div className="connect-two">
        <video ref={video} aria-label="Camera" />
        {code && <QrCode text={code} label="This iPad’s code" />}
      </div>
      <Asking host={host} />
      {error && <p role="alert">{error}</p>}
      <div className="connect-two">
        <button type="button" onClick={onBack}>
          Back
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
