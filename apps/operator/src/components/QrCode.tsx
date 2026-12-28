import { QR_QUIET, qrMatrix, qrPath } from '@ordo/client/qr.ts';

/** A QR code, dark on white with its quiet zone, whatever the look of the page. `label`: what it is, for a screen reader. */
export function QrCode({ text, label }: { text: string; label: string }) {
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
