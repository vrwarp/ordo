/**
 * Compares words with the ideas of the finder by what they mean (design/32 "Finding one"). The model (Ternlight, MIT) is
 * in this app and runs here: no word leaves the computer.
 */
import init, { embed } from '@ternlight/base/web';
import vectorsUrl from '../lib/ideaVectors.bin?url';

export type MeaningReq = { nr: number; for: 'song' | 'search'; texts: string[] };
/** One number for every idea, in their order; none when the model does not run here. */
export type MeaningRes = { nr: number; fits?: number[] };

const SIZE = 384;
/** Made by tools/idea-vectors.ts: how many vectors each idea has, how near it is to songs in general, the vectors. */
async function load() {
  const [bytes] = await Promise.all([fetch(vectorsUrl).then((r) => r.arrayBuffer()), init()]);
  const ideas = new Uint16Array(bytes, 0, 1)[0]!;
  const counts = new Uint8Array(bytes, 2, ideas);
  const usual = new Float32Array(bytes.slice(2 + ideas, 2 + ideas * 5));
  const all = new Int8Array(bytes, 2 + ideas * 5);
  let at = 0;
  const vectors = Array.from(counts, (n) => Array.from({ length: n }, () => all.subarray(at, (at += SIZE))));
  return { usual, vectors };
}
let loaded: ReturnType<typeof load> | undefined;

const near = (a: Int8Array, b: Float32Array) => {
  let sum = 0;
  let own = 0;
  for (let i = 0; i < SIZE; i++) {
    sum += a[i]! * b[i]!;
    own += a[i]! * a[i]!;
  }
  return sum / Math.sqrt(own);
};
const round = (n: number, by: number) => Math.round(n * by) / by;

self.addEventListener('message', async (ev: MessageEvent<MeaningReq>) => {
  const { nr, texts } = ev.data;
  try {
    loaded ??= load();
    const { usual, vectors } = await loaded;
    const said = texts.map((t) => embed(t.toLowerCase()));
    let fits: number[];
    if (ev.data.for === 'search')
      fits = vectors.map(([name, whole, ...parts]) =>
        round(
          (near(name!, said[0]!) +
            near(whole!, said[0]!) +
            Math.max(...parts.map((p) => near(p, said[0]!)))) /
            3,
          1000,
        ),
      );
    else {
      const mean = vectors.map(
        ([, whole]) => said.reduce((sum, s) => sum + near(whole!, s), 0) / said.length,
      );
      // Where nothing is near, what is a little nearer than usual says nothing.
      const sure = Math.min(1, Math.max(0, (Math.max(...mean) - 0.15) / 0.2));
      fits = mean.map((m, i) => round((sure * (m - usual[i]!)) / 0.06, 100));
    }
    postMessage({ nr, fits } satisfies MeaningRes);
  } catch {
    postMessage({ nr } satisfies MeaningRes);
  }
});
