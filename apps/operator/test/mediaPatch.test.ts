import type { Media } from '@ordo/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { json: Record<string, unknown>; answer: (m: unknown) => void; refuse: (e: Error) => void };
const calls: Call[] = [];
vi.mock('@ordo/client', async (orig) => ({
  ...(await orig<typeof import('@ordo/client')>()),
  api: vi.fn(
    (_path: string, init: { json: Record<string, unknown> }) =>
      new Promise((answer, refuse) => calls.push({ json: init.json, answer, refuse })),
  ),
}));

const { patchMedia } = await import('../src/services/mediaPatch.ts');
const { useLibrary, upsertLocal } = await import('../src/state/library.ts');

const song = { id: 'm1', rev: 3, name: 'Bed', kind: 'audio', loop: false, isBackground: false } as Media;
const now = () => useLibrary.getState().data.media.find((m) => m.id === 'm1')!;
const tick = () => new Promise((r) => setTimeout(r));

beforeEach(() => {
  calls.length = 0;
  upsertLocal('media', song);
});

describe('changes to a media item', () => {
  it('adds up quick clicks: one request at a time, the last value shown throughout', async () => {
    const done = patchMedia(now(), { audio: { gainDb: 1 } });
    void patchMedia(now(), { audio: { gainDb: 2 } });
    void patchMedia(now(), { loop: true });
    expect(now()).toMatchObject({ loop: true, audio: { gainDb: 2 } });
    expect(calls.map((c) => c.json)).toEqual([{ audio: { gainDb: 1 } }]);
    calls[0]!.answer({ ...song, rev: 4, audio: { gainDb: 1 } });
    await tick();
    expect(now()).toMatchObject({ loop: true, audio: { gainDb: 2 } });
    expect(calls[1]!.json).toEqual({ audio: { gainDb: 2 }, loop: true });
    calls[1]!.answer({ ...song, rev: 5, loop: true, audio: { gainDb: 2 } });
    await done;
    expect(calls).toHaveLength(2);
    expect(now().rev).toBe(5);
  });

  it('puts back what the hub has when a change is refused', async () => {
    const done = patchMedia(now(), { loop: true });
    expect(now().loop).toBe(true);
    calls[0]!.refuse(new Error('no'));
    await done;
    expect(now()).toMatchObject({ rev: 3, loop: false });
  });
});
