/// <reference lib="webworker" />
import type { GeneratedSpec } from '@ordo/domain';
import { createMotionEngine, MOTION_LOOP, MOTION_START, motionScene } from '@ordo/renderer/motion/index.ts';
import { BufferTarget, Mp4OutputFormat, Output, Quality, VideoSample, VideoSampleSource } from 'mediabunny';
import { toI420 } from '../lib/i420.ts';

/**
 * One generated background as a video that goes round, for a TV that cannot draw it (design/46 §8). The page ends the
 * worker when it has the answer, or when the show is over.
 */
/** `software`, `ms`: for trying it out without a graphics card, and in less time. */
export type LoopReq = { spec: GeneratedSpec; software?: boolean; ms?: number };
export type LoopRes =
  | { t: 'done'; mp4: ArrayBuffer }
  /** `why` 'recipe': only this one cannot be made. The others: this browser makes none. */
  | { t: 'failed'; why: 'recipe' | 'gpu' | 'codec' | 'slow' | 'error'; detail?: string };

/** What the eye chose on a laptop, scaled up to 1080p: some 7 MB for the two minutes. */
const BITS_PER_S = 500_000;
/**
 * A graphics card makes one in half a minute. A computer that would need longer than this (it may have none, and not say
 * so) has enough to do with the show.
 */
const TOO_LONG_MS = 150_000;
/** The pictures it is judged by. */
const JUDGED = 60;

async function make({ spec, software = false, ms = MOTION_LOOP.ms }: LoopReq): Promise<LoopRes> {
  const { width, height, divide, fps } = MOTION_LOOP;
  const scene = motionScene(spec);
  if (!scene) return { t: 'failed', why: 'recipe' };
  const codec = 'avc1.64001e';
  const config = { codec, width, height, bitrate: BITS_PER_S, framerate: fps };
  if (typeof VideoEncoder === 'undefined' || !(await VideoEncoder.isConfigSupported(config)).supported)
    return { t: 'failed', why: 'codec' };
  let detail: string | undefined;
  const canvas = new OffscreenCanvas(width, height);
  const engine = createMotionEngine(canvas, {
    width,
    height,
    divide,
    loop: ms,
    software,
    onError: (m) => {
      detail = m;
    },
  });
  const gl = engine && canvas.getContext('webgl2');
  if (!engine || !gl) return { t: 'failed', why: 'gpu' };
  if (engine.prepare(scene, true) !== 'ready')
    return { t: 'failed', why: 'recipe', ...(detail ? { detail } : {}) };

  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const source = new VideoSampleSource({
    codec: 'avc',
    fullCodecString: codec,
    quality: new Quality({ bitrate: BITS_PER_S }),
    keyFrameInterval: 2,
    latencyMode: 'quality',
  });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();
  const rgba = new Uint8Array(width * height * 4);
  const planes = new Uint8Array((width * height * 3) / 2);
  const n = Math.round((ms / 1000) * fps);
  const from = performance.now();
  for (let i = 0; i < n; i++) {
    const whole = i === JUDGED ? ((performance.now() - from) / i) * n : 0;
    if (whole > TOO_LONG_MS && !software)
      return { t: 'failed', why: 'slow', detail: `${Math.round(whole / 1000)} s` };
    if (!engine.draw(scene, MOTION_START + (i * 1000) / fps))
      return { t: 'failed', why: 'error', detail: 'the graphics context was lost' };
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    toI420(rgba, width, height, planes);
    const sample = new VideoSample(planes, {
      format: 'I420',
      codedWidth: width,
      codedHeight: height,
      timestamp: i / fps,
      duration: 1 / fps,
      colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
    });
    await source.add(sample);
    sample.close();
  }
  await output.finalize();
  if (!target.buffer) return { t: 'failed', why: 'error', detail: 'no video came out' };
  return { t: 'done', mp4: target.buffer };
}

self.addEventListener('message', (ev: MessageEvent<LoopReq>) => {
  make(ev.data).then(
    (r) => self.postMessage(r, r.t === 'done' ? [r.mp4] : []),
    (e: unknown) =>
      self.postMessage({
        t: 'failed',
        why: 'error',
        detail: e instanceof Error ? e.message : String(e),
      } satisfies LoopRes),
  );
});
