// The CPU pool's lanes (B3 embedded fonts f-bar-1, deepen round 2): an import's decodes of large embedded faces
// never hold up the work a running service asks of the library process (a slide's picture keys at save, the check of
// a picture's slide file a writer PUT). A GO itself is the live process's and never reaches this pool. Counted, not
// timed: how many import tasks finish before the service's task does.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readZip } from '@ordo/importers/zip.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { CpuPool, type CpuTaskKind, SERVICE_TASKS } from '../src/pool.ts';

const ROOT = join(import.meta.dirname, '../../..');
const ELCA = join(
  ROOT,
  'reference/golden-pptx/church-announcements-ministry/elca_2018_gathering_template.pptx',
);

let pool: CpuPool | undefined;
afterEach(async () => {
  await pool?.close();
  pool = undefined;
});

describe('the CPU pool: a service’s tasks go ahead of an import’s queued ones (f-bar-1)', () => {
  it('the lanes: picture keys and slide-file checks are the service’s; every import task is not', () => {
    expect([...SERVICE_TASKS].sort()).toEqual(['prerender-keys', 'slide-file']);
    const imports: CpuTaskKind[] = [
      'eot',
      'pptx-font-refs',
      'pptx-scene',
      'pptx-layouts',
      'pptx-client-scene',
      'font',
      'pro7',
    ];
    for (const k of imports) expect(SERVICE_TASKS.has(k)).toBe(false);
  });

  it.skipIf(!existsSync(ELCA))(
    'keys asked while 4 large MicroType Express faces wait wait for the one decoding only, and keep their own order',
    async () => {
      const big = (await readZip(new Uint8Array(readFileSync(ELCA)))).get('ppt/fonts/font3.fntdata')!;
      expect(big.length).toBeGreaterThan(300_000);
      pool = new CpuPool(1);
      pool.serviceFirst = true;
      const order: string[] = [];
      const settle = (name: string, p: Promise<unknown>) =>
        p.then(
          () => order.push(name),
          () => order.push(`${name}!`),
        );
      const work: Promise<unknown>[] = [];
      for (let i = 0; i < 4; i++)
        work.push(settle(`eot${i}`, pool.run('eot', { buf: big.slice(), part: 'ppt/fonts/font3.fntdata' })));
      const t0 = performance.now();
      const waited: Record<string, number> = {};
      const keys = (name: string) =>
        settle(
          name,
          pool!.run('prerender-keys', { slides: [], fonts: [] }).then(() => {
            waited[name] = performance.now() - t0;
          }),
        );
      work.push(keys('keys1'), keys('keys2'));
      await Promise.all(work);
      console.log(
        `keys waited ${Math.round(waited.keys1!)} ms with 4 large faces queued: ${order.join(' ')}`,
      );
      // before the lanes: ['eot0', 'eot1', 'eot2', 'eot3', 'keys1', 'keys2'] (the keys waited for all four decodes)
      expect(order).toEqual(['eot0', 'keys1', 'keys2', 'eot1', 'eot2', 'eot3']);
    },
  );

  it('off (ORDO_EMBEDDED_FONTS off, the pool’s default): every task in the order it was asked, as 0.13.0 (f-lane-off)', async () => {
    pool = new CpuPool(1);
    expect(pool.serviceFirst).toBe(false);
    const order: string[] = [];
    const settle = (name: string, p: Promise<unknown>) =>
      p.then(
        () => order.push(name),
        () => order.push(`${name}!`),
      );
    const work: Promise<unknown>[] = [];
    for (let i = 0; i < 3; i++)
      work.push(settle(`refs${i}`, pool.run('pptx-font-refs', { parts: new Map() })));
    work.push(settle('keys', pool.run('prerender-keys', { slides: [], fonts: [] })));
    await Promise.all(work);
    expect(order.map((x) => x.replace('!', ''))).toEqual(['refs0', 'refs1', 'refs2', 'keys']);
  });
});
