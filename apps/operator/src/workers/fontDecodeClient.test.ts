/**
 * C4 (track B): the import worker's client of the font decode worker (`fontDecodeClient.ts`). Lazy (no worker until
 * the first face), one face at a time with the hub's 20 s per face (on timeout the worker is terminated and the parse
 * gives up: `EmbeddedFontsAbandoned`), no nested Worker gives up too, the part's bytes are transferred in.
 */
import { EmbeddedFontsAbandoned } from '@ordo/importers/pptx-embedded.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FACE_DECODE_TIMEOUT_MS,
  type FontDecodeIn,
  type FontDecodeOut,
  fontDecodeClient,
} from './fontDecodeClient.ts';

type Fake = {
  posted: { m: FontDecodeIn; transfer: Transferable[] }[];
  terminated: boolean;
  onmessage: ((ev: MessageEvent<FontDecodeOut>) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
  postMessage(m: FontDecodeIn, transfer: Transferable[]): void;
  terminate(): void;
};
function fakes(answer?: (w: Fake, m: FontDecodeIn) => void) {
  const made: Fake[] = [];
  const factory = () => {
    const w: Fake = {
      posted: [],
      terminated: false,
      onmessage: null,
      onerror: null,
      postMessage(m, transfer) {
        w.posted.push({ m, transfer });
        answer?.(w, m);
      },
      terminate() {
        w.terminated = true;
      },
    };
    made.push(w);
    return w as unknown as Worker;
  };
  return { factory, made };
}
const reply = (w: Fake, data: FontDecodeOut) =>
  queueMicrotask(() => w.onmessage?.({ data } as MessageEvent<FontDecodeOut>));
const ok = (id: number): FontDecodeOut => ({
  t: 'done',
  id,
  out: { ttf: new Uint8Array([1, 2]), fsType: 0, subset: false, from: 'eot', mtx: false },
});

afterEach(() => vi.useRealTimers());

describe('fontDecodeClient', () => {
  it('starts no worker until the first face, and one for all the faces of a parse', async () => {
    const { factory, made } = fakes((w, m) => reply(w, ok(m.id)));
    const c = fontDecodeClient({ worker: factory });
    expect(made).toHaveLength(0);
    await c.decode(new Uint8Array([1]), 'ppt/fonts/a.fntdata');
    await c.decode(new Uint8Array([2]), 'ppt/fonts/b.fntdata');
    expect(made).toHaveLength(1);
    c.close();
    expect(made[0]!.terminated).toBe(true);
  });

  it('transfers the part in and answers the decoder’s output (a refusal too)', async () => {
    const { factory, made } = fakes((w, m) =>
      reply(
        w,
        m.part.endsWith('r')
          ? { t: 'done', id: m.id, out: { refused: 'restricted', message: 'x' } }
          : ok(m.id),
      ),
    );
    const c = fontDecodeClient({ worker: factory });
    const buf = new Uint8Array([9, 9, 9]);
    const out = await c.decode(buf, 'ppt/fonts/a');
    expect('ttf' in out && [...out.ttf]).toEqual([1, 2]);
    expect(made[0]!.posted[0]!.m).toMatchObject({ t: 'decode', part: 'ppt/fonts/a' });
    expect(made[0]!.posted[0]!.transfer).toEqual([buf.buffer]);
    expect(await c.decode(new Uint8Array([1]), 'ppt/fonts/r')).toEqual({
      refused: 'restricted',
      message: 'x',
    });
  });

  it('a face past its 20 s terminates the worker and gives up', async () => {
    vi.useFakeTimers();
    expect(FACE_DECODE_TIMEOUT_MS).toBe(20_000);
    const { factory, made } = fakes();
    const c = fontDecodeClient({ worker: factory });
    const p = c.decode(new Uint8Array([1]), 'ppt/fonts/a');
    const caught = p.catch((e) => e);
    await vi.advanceTimersByTimeAsync(FACE_DECODE_TIMEOUT_MS - 1);
    expect(made[0]!.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    const e = await caught;
    expect(e).toBeInstanceOf(EmbeddedFontsAbandoned);
    expect(String(e.message)).toMatch(/timeout/);
    expect(made[0]!.terminated).toBe(true);
  });

  it('no nested Worker (a browser without them) gives up at once', async () => {
    vi.stubGlobal('Worker', undefined);
    try {
      const c = fontDecodeClient();
      await expect(c.decode(new Uint8Array([1]), 'p')).rejects.toThrow(/no worker/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a worker that fails, or answers an error, gives up', async () => {
    const dies = fakes((w) =>
      queueMicrotask(() => w.onerror?.({ message: 'boom', preventDefault() {} } as ErrorEvent)),
    );
    await expect(
      fontDecodeClient({ worker: dies.factory }).decode(new Uint8Array([1]), 'p'),
    ).rejects.toBeInstanceOf(EmbeddedFontsAbandoned);
    const errs = fakes((w, m) => reply(w, { t: 'error', id: m.id, message: 'out of memory' }));
    await expect(fontDecodeClient({ worker: errs.factory }).decode(new Uint8Array([1]), 'p')).rejects.toThrow(
      /out of memory/,
    );
    const cannot = fontDecodeClient({
      worker: () => {
        throw new Error('blocked');
      },
    });
    await expect(cannot.decode(new Uint8Array([1]), 'p')).rejects.toThrow(/no worker/);
  });
});
