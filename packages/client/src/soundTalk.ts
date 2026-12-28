import workletUrl from './microphone.worklet.ts?worker&url';
import { packCode, unpackCode } from './pairBytes.ts';
import { type PairCode, readCode } from './pairCode.ts';
import { decibels, SoundReader, soundSeconds, testSound, toSound } from './sound.ts';
import { wakeSound } from './soundWake.ts';

/** Says pair codes with this computer's loudspeaker and hears them with its microphone. What it hears stays here. */
export type Talk = {
  /** Until it has been said. */
  say(code: string): Promise<void>;
  /** Three notes, for people. */
  test(): void;
  stop(): void;
};

/** What the room still gives back of our own voice. */
const ECHO_MS = 200;

/** Rejects when there is no microphone. `onHearing`: a code has begun, or is over. */
export async function openTalk(o: {
  onCode: (code: PairCode) => void;
  onHearing: (now: boolean) => void;
  /** How loud it is now, in decibels (`decibels`), some twenty times a second. */
  onLevel: (db: number) => void;
}): Promise<Talk> {
  const ctx = wakeSound();
  // As it is: what makes a voice clear takes these tones for noise, or for our own echo.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
  const end = () => {
    for (const t of stream.getTracks()) t.stop();
    void ctx.suspend().catch(() => undefined);
  };
  try {
    await ctx.audioWorklet.addModule(workletUrl);
  } catch (e) {
    end();
    throw e;
  }
  wakeSound();
  const mic = ctx.createMediaStreamSource(stream);
  const ear = new AudioWorkletNode(ctx, 'ordo-microphone', { numberOfOutputs: 1, channelCount: 1 });
  const newReader = () =>
    new SoundReader(ctx.sampleRate, (data) => {
      const code = unpackCode(data);
      if (code) o.onCode(code);
    });
  let reader = newReader();
  let hearing = false;
  let mouth: AudioBufferSourceNode | undefined;
  let stopped = false;
  const sourceOf = (samples: Float32Array<ArrayBuffer>) => {
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    return source;
  };
  ear.port.onmessage = (ev) => {
    if (stopped) return;
    o.onLevel(decibels(ev.data as Float32Array));
    if (mouth) return;
    reader.push(ev.data as Float32Array);
    if (reader.hearing === hearing) return;
    hearing = reader.hearing;
    o.onHearing(hearing);
  };
  // To the loudspeaker it gives nothing: a node that leads nowhere is not run.
  mic.connect(ear).connect(ctx.destination);
  return {
    async say(text) {
      const code = readCode(text);
      if (!code || mouth || stopped) return;
      const data = packCode(code);
      const source = sourceOf(toSound(data, ctx.sampleRate));
      mouth = source;
      await new Promise<void>((done) => {
        source.onended = () => done();
        // A context that was put to sleep never comes to the end.
        setTimeout(done, soundSeconds(data.length) * 1000 + 1500);
        source.start();
      });
      await new Promise((done) => setTimeout(done, ECHO_MS));
      reader = newReader();
      mouth = undefined;
    },
    test() {
      wakeSound();
      if (!mouth && !stopped) sourceOf(testSound(ctx.sampleRate)).start();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      mouth?.stop();
      mic.disconnect();
      ear.disconnect();
      ear.port.onmessage = null;
      end();
    },
  };
}
