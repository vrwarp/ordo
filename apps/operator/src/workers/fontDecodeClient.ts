/**
 * The import worker's client of the font decode worker (C4, track B; `fontDecode.worker.ts`): a deck's embedded font
 * parts decoded off the import worker's thread with the hub's decoder, one at a time, each within the hub's 20 s
 * (`apps/hub/src/pool.ts` `TASK_TIMEOUT_MS.eot`). The worker is started only for the first face (a deck that lists
 * none never loads the decoder) and terminated when the parse ends (`close`), on a face past its time, or with the
 * import worker itself. A browser without nested workers, a worker that fails or a face past its time gives up the
 * deck's faces (`EmbeddedFontsAbandoned`): the deck goes to the hub without a scene, as in 0.14.0.
 */
import type { EotTaskOutput } from '@ordo/importers/fonts/eot.ts';
import { EmbeddedFontsAbandoned, type FaceDecode } from '@ordo/importers/pptx-embedded.ts';

/** One face's decode at most (the hub's pool task `eot`). */
export const FACE_DECODE_TIMEOUT_MS = 20_000;

export type FontDecodeIn = { t: 'decode'; id: number; buf: Uint8Array; part: string };
export type FontDecodeOut =
  | { t: 'done'; id: number; out: EotTaskOutput }
  | { t: 'error'; id: number; message: string };

type DecodeWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;

const defaultWorker = (): DecodeWorker =>
  new Worker(new URL('./fontDecode.worker.ts', import.meta.url), {
    type: 'module',
    name: 'ordo-font-decode',
  });

/** A decode for `parsePptxScene`'s `embeddedFonts`, and `close` for the parse's end. */
export function fontDecodeClient(env: { worker?: () => DecodeWorker; timeoutMs?: number } = {}): {
  decode: FaceDecode;
  close(): void;
} {
  let w: DecodeWorker | undefined;
  let next = 0;
  const stop = () => {
    try {
      w?.terminate();
    } catch {
      /* already gone */
    }
    w = undefined;
  };
  const start = (): DecodeWorker => {
    if (w) return w;
    if (!env.worker && typeof Worker === 'undefined') throw new EmbeddedFontsAbandoned('no worker');
    try {
      w = (env.worker ?? defaultWorker)();
    } catch {
      throw new EmbeddedFontsAbandoned('no worker');
    }
    return w;
  };
  const decode: FaceDecode = (buf, part) =>
    new Promise<EotTaskOutput>((resolve, reject) => {
      let worker: DecodeWorker;
      try {
        worker = start();
      } catch (e) {
        reject(e);
        return;
      }
      const id = ++next;
      const done = (f: () => void) => {
        clearTimeout(timer);
        worker.onmessage = null;
        worker.onerror = null;
        f();
      };
      const timer = setTimeout(
        () =>
          done(() => {
            stop();
            reject(new EmbeddedFontsAbandoned('timeout'));
          }),
        env.timeoutMs ?? FACE_DECODE_TIMEOUT_MS,
      );
      worker.onmessage = (ev: MessageEvent<FontDecodeOut>) => {
        const m = ev.data;
        if (!m || m.id !== id) return;
        if (m.t === 'done') done(() => resolve(m.out));
        else done(() => reject(new EmbeddedFontsAbandoned(String(m.message).slice(0, 200))));
      };
      worker.onerror = (e: ErrorEvent) => {
        e.preventDefault?.();
        done(() => {
          stop();
          reject(new EmbeddedFontsAbandoned(e.message || 'the font decode worker stopped'));
        });
      };
      // The part is moved, not copied: a slice of a larger buffer is copied first so only its bytes go.
      const own = buf.byteOffset === 0 && buf.byteLength === buf.buffer.byteLength ? buf : buf.slice();
      const msg: FontDecodeIn = { t: 'decode', id, buf: own, part };
      try {
        worker.postMessage(msg, [own.buffer as ArrayBuffer]);
      } catch (e) {
        done(() => {
          stop();
          reject(
            new EmbeddedFontsAbandoned(e instanceof Error ? e.message : 'the font decode worker stopped'),
          );
        });
      }
    });
  return { decode, close: stop };
}
