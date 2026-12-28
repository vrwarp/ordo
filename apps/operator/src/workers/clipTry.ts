import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  WebMOutputFormat,
} from 'mediabunny';
import type { ClipTry } from '@ordo/importers/pptx-clips.ts';

/*
 * One clip of a PowerPoint, tried in this browser (design/42 steps 4 and 10): the hub converts what a screen cannot play;
 * without it, a clip plays as it is, or is converted here (ADR 0016's converter), or its slide is named before Go live.
 */

/** What a screen shows of a video at most: a larger one costs every frame, and is made smaller where that can wait. */
const MAX_W = 1920;
const MAX_H = 1080;
/** What this browser converts of one clip: the result is held in memory. */
const CONVERT_MAX_S = 20 * 60;

export type TryOptions = {
  kind: 'video' | 'audio';
  /** PowerPoint's trim: what is cut from the start and from the end. */
  trim?: { startMs: number; endCutMs: number };
  /** Converting may use this computer now: no service runs on its screens. */
  convert: boolean;
};

const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

export async function tryClip(blob: Blob, o: TryOptions): Promise<{ try: ClipTry; file?: Blob }> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  const no = (why: string) => ({ try: { ok: false, why } satisfies ClipTry });
  try {
    if (!(await input.canRead())) return no('this computer cannot play its format');
    const video = o.kind === 'video' ? await input.getPrimaryVideoTrack() : null;
    const audio = await input.getPrimaryAudioTrack();
    if (o.kind === 'video' ? !video : !audio) return no('it holds no picture or sound');
    if (video && !(await decodes(video))) return no('this computer cannot play its format');
    if (!video && audio && !(await decodes(audio))) return no('this computer cannot play its format');
    const seconds = await input.computeDuration();
    const w = video ? await video.getDisplayWidth() : 0;
    const h = video ? await video.getDisplayHeight() : 0;
    const large = w > MAX_W || h > MAX_H;
    const start = (o.trim?.startMs ?? 0) / 1000;
    const end = seconds - (o.trim?.endCutMs ?? 0) / 1000;
    // A trim that keeps nothing is ignored (the whole clip plays), as on the hub.
    const cut = !!o.trim && end > start && (start > 0 || end < seconds);
    const whole: ClipTry = {
      ok: true,
      ...(video ? { width: Math.round(w), height: Math.round(h) } : {}),
      durationMs: Math.round(seconds * 1000),
      // Its picture plays without its sound: said, and left to whoever imports.
      ...(video && audio && !(await decodes(audio)) ? { silent: true } : {}),
    };
    if (!cut && !large) return { try: whole };
    if (!o.convert || end - start > CONVERT_MAX_S)
      return cut
        ? no(
            o.convert
              ? 'it is too long to be cut to its part here'
              : 'it is cut to its part only while no service runs: import it again then',
          )
        : { try: whole };
    const file = await converted(input, video, audio, cut ? { start, end } : undefined, w, h);
    if (!file) return cut ? no('this browser cannot cut it to its part') : { try: whole };
    const scale = Math.min(1, MAX_W / (w || 1), MAX_H / (h || 1));
    return {
      file,
      try: {
        ...whole,
        ...(video ? { width: even(w * scale), height: even(h * scale) } : {}),
        durationMs: Math.round((cut ? end - start : seconds) * 1000),
        ...(cut ? { trimmed: { startMs: Math.round(start * 1000), endMs: Math.round(end * 1000) } } : {}),
      },
    };
  } catch (e) {
    return no(`it could not be read: ${(e instanceof Error ? e.message : String(e)).slice(0, 120)}`);
  } finally {
    input.dispose();
  }
}

const decodes = (t: InputVideoTrack | InputAudioTrack): Promise<boolean> => t.canDecode().catch(() => false);

/** The part, no larger than a screen, in what this browser can write: MP4 where it has the encoders, else WebM. */
async function converted(
  input: Input,
  video: InputVideoTrack | null,
  audio: InputAudioTrack | null,
  trim: { start: number; end: number } | undefined,
  w: number,
  h: number,
): Promise<Blob | undefined> {
  const scale = Math.min(1, MAX_W / (w || 1), MAX_H / (h || 1));
  const size = { width: even(w * scale), height: even(h * scale) };
  for (const kind of ['mp4', 'webm'] as const) {
    const v = video && (await getFirstEncodableVideoCodec(kind === 'mp4' ? ['avc'] : ['vp9', 'vp8'], size));
    const a = audio && (await getFirstEncodableAudioCodec(kind === 'mp4' ? ['aac'] : ['opus']));
    if ((video && !v) || (audio && !a)) continue;
    const target = new BufferTarget();
    const conversion = await Conversion.init({
      input,
      output: new Output({
        format: kind === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
        target,
      }),
      ...(trim ? { trim } : {}),
      video: v
        ? { codec: v, ...size, fit: 'fill', quality: QUALITY_HIGH, keyFrameInterval: 1, forceTranscode: true }
        : { discard: true },
      audio: a
        ? { codec: a, bitrate: 192_000, numberOfChannels: 2, forceTranscode: true }
        : { discard: true },
    });
    if (!conversion.isValid) continue;
    await conversion.execute();
    if (target.buffer?.byteLength)
      return new Blob([target.buffer], { type: `${video ? 'video' : 'audio'}/${kind}` });
  }
  return undefined;
}
