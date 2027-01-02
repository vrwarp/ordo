/** What a phone may import (design/28 §17.11): a new deck, and nothing more than that. */
import { buildDeck, solid, sp } from '@ordo/pptx-scene/test-util.ts';
import type { Presentation } from '@ordo/domain';
import { type Job, PHONE_IMPORT_BYTES } from '@ordo/protocol';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Store } from '../src/store.ts';
import type { Client } from './helpers.ts';
import { phone, refusal, type TwoProcesses, twoProcesses } from './phones-helpers.ts';

let hub: TwoProcesses;
let light: Client;
let deck: Uint8Array<ArrayBuffer>;
beforeAll(async () => {
  hub = await twoProcesses();
  light = await phone(hub.base);
  const z = new JSZip();
  const shapes = sp({ id: 2, x: 0, y: 0, cx: 914_400, cy: 914_400, fill: solid('336699') });
  for (const [k, v] of buildDeck({ slides: [{ shapes }] })) z.file(k, v);
  deck = new Uint8Array(await z.generateAsync({ type: 'uint8array' }));
});
afterAll(() => hub.close());

const form = (extra: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(extra)) f.append(k, v);
  f.append('file', new Blob([deck]), 'Retreat.pptx');
  return f;
};

describe('a phone’s import', () => {
  it('makes a new deck and is followed to its end', async () => {
    const res = await light.fetch('/import/document', { method: 'POST', body: form({ renderer: 'native' }) });
    expect(res.status).toBe(202);
    const { id } = (await res.json()) as Job;
    const job = await vi.waitFor(
      async () => {
        const j = (await (await light.fetch(`/jobs/${id}`)).json()) as Job;
        expect(j.state, j.error).toBe('done');
        return j;
      },
      { timeout: 20_000, interval: 100 },
    );
    const made = (job.result as { presentationId: string }).presentationId;
    const p = (await (await light.fetch(`/presentations/${made}`)).json()) as Presentation;
    expect(p.title).toBe('Retreat');
    // It may be made by a phone, and not be deleted or imported over by one.
    for (const [method, path] of [
      ['DELETE', `/presentations/${made}`],
      ['POST', `/presentations/${made}/pptx-reimport`],
      ['POST', '/import/pro7'],
      ['GET', '/jobs'],
    ] as const) {
      const r = await light.fetch(path, { method });
      expect(r.status, path).toBe(403);
      expect((await refusal(r)).code).toBe('cap');
    }
  });

  it('is refused to one that may only look', async () => {
    const view = await phone(hub.base, undefined, 'view');
    const r = await view.fetch('/import/document', { method: 'POST', body: form() });
    expect(r.status).toBe(403);
  });

  it('has a limit of its own', async () => {
    const receive = vi.spyOn(Store.prototype, 'receive');
    await light.fetch('/import/document', { method: 'POST', body: form({ renderer: 'native' }) });
    expect(receive.mock.calls.map((c) => c[1])).toEqual([PHONE_IMPORT_BYTES]);
    receive.mockRestore();
  });
});
