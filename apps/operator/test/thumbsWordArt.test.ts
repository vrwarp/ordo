/**
 * B3 WordArt, the page's side of the thumbnails (services/thumbs.ts): a computer or a tablet runs the desktop
 * thumbnail worker (`thumbBent.worker.ts`, WordArt drawn bent), a phone (`thisIsPhone`, the device class its service
 * worker's compact precache follows) the flat one (`thumb.worker.ts`). The kind is in every thumbnail key, so a
 * picture drawn by one is never shown for the other, and a thumbnail the worker marks `flat` (a warped text drawn
 * flat because the painter did not load) is shown but not kept: the next request draws it again.
 */
import type { Slide } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeWorker {
  static made: FakeWorker[] = [];
  posted: { t: string; id?: number }[] = [];
  onmessage: ((ev: MessageEvent) => void) | null = null;
  url: string;
  constructor(url: URL | string) {
    this.url = String(url);
    FakeWorker.made.push(this);
  }
  postMessage(msg: { t: string; id?: number }): void {
    this.posted.push(msg);
  }
  terminate(): void {}
  /** Answer the last render with a blob. */
  answer(extra: Record<string, unknown> = {}): void {
    const r = [...this.posted].reverse().find((m) => m.t === 'render')!;
    this.onmessage!({ data: { t: 'done', id: r.id, blob: new Blob(['x']), ...extra } } as MessageEvent);
  }
}

const slide = { id: 's1', objects: [] } as unknown as Slide;
const job = { slide, isSong: false, images: {}, width: 320, height: 180 };

async function fresh(phone: boolean) {
  vi.resetModules();
  (await import('../src/lib/layout.ts')).thisIsPhone(() => phone);
  return await import('../src/services/thumbs.ts');
}

beforeEach(() => {
  FakeWorker.made = [];
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.stubGlobal('location', { href: 'https://op.example.test/' });
  let n = 0;
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => `blob:${++n}`, revokeObjectURL: () => undefined }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('which thumbnail worker draws', () => {
  it('a computer or a tablet runs the desktop worker (WordArt bent)', async () => {
    const { thumbs, thumbWorkerKind } = await fresh(false);
    expect(thumbWorkerKind()).toBe('bent');
    thumbs.warm();
    expect(FakeWorker.made).toHaveLength(1);
    expect(FakeWorker.made[0]!.url).toMatch(/workers\/thumbBent\.worker\.ts/);
  });

  it('a phone runs the flat worker, which never loads the preset table', async () => {
    const { thumbs, thumbWorkerKind } = await fresh(true);
    expect(thumbWorkerKind()).toBe('flat');
    thumbs.warm();
    expect(FakeWorker.made[0]!.url).toMatch(/workers\/thumb\.worker\.ts/);
  });

  it('the kind is in the key: a bent picture and a flat one never share it', async () => {
    const desk = (await fresh(false)).thumbs.keyOf(job);
    const phone = (await fresh(true)).thumbs.keyOf(job);
    expect(desk).not.toBe(phone);
  });
});

describe('a thumbnail drawn flat for want of the painter', () => {
  it('is shown but not kept: the next request draws it again', async () => {
    const { thumbs } = await fresh(false);
    const first = thumbs.get(job);
    const w = FakeWorker.made[0]!;
    w.answer({ flat: true });
    expect(await first).toMatch(/^blob:/);
    expect(thumbs.peek(thumbs.keyOf(job))).toBeUndefined();
    const renders = () => w.posted.filter((m) => m.t === 'render').length;
    const before = renders();
    const second = thumbs.get(job);
    expect(renders()).toBe(before + 1);
    w.answer();
    const url = await second;
    expect(thumbs.peek(thumbs.keyOf(job))).toBe(url);
  });
});
