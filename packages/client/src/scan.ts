/**
 * Reads a QR code from this computer's camera: the pictures stay here. The reader is loaded when a camera is first asked
 * for; `BarcodeDetector` would do it too, but not on an iPad.
 */
const EVERY_MS = 150;
const WIDTH = 800;

export type Scan = { stop(): void };

/** Shows the camera in `video` and says what code it sees, again for each new one. Rejects when there is no camera. */
export async function scanCodes(
  video: HTMLVideoElement,
  onText: (text: string) => void,
  facing: 'user' | 'environment' = 'environment',
): Promise<Scan> {
  const [stream, { default: read }] = await Promise.all([
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
    }),
    import('jsqr'),
  ]);
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play().catch(() => undefined);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let last = '';
  const timer = setInterval(() => {
    if (!ctx || !video.videoWidth) return;
    canvas.width = Math.min(WIDTH, video.videoWidth);
    canvas.height = Math.round((canvas.width * video.videoHeight) / video.videoWidth);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const text = read(px.data, px.width, px.height, { inversionAttempts: 'dontInvert' })?.data;
    if (!text || text === last) return;
    last = text;
    onText(text);
  }, EVERY_MS);
  return {
    stop() {
      clearInterval(timer);
      for (const t of stream.getTracks()) t.stop();
      video.srcObject = null;
    },
  };
}
