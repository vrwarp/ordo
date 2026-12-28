/**
 * 0.16.0 HD-5 (review live-3): in the supervised hub (main.ts runSupervisor, the library process) the finish-later
 * job is held while a service is live, as in the single-process hub: libproc's ImportService gets its JobPacing's
 * `holding`, which the live process's locks drive. Before, it got none and the job ran at once during a service
 * whose playlist did not lock the presentation.
 */
import { join } from 'node:path';
import type { Presentation } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import type { HubConfig } from '../src/config.ts';
import { createLibraryProcess, type LibraryProcess } from '../src/libproc.ts';
import { queueFinish } from '../src/pptx/finishJob.ts';
import { noSystemFaces } from '../src/pptx/systemFaces.ts';
import { sleep, song, TEST_TOOLS, tempDir, testFloor, testPrerender } from './helpers.ts';

const H = 'f'.repeat(64);

describe('finish later in the library process (HD-5)', () => {
  let lp: LibraryProcess | undefined;
  afterEach(async () => {
    await lp?.close();
    lp = undefined;
  });

  it('with imports held, a pptx-finish job is deferred while a service is live, though its presentation is not locked', async () => {
    const dir = tempDir();
    const cfg: Partial<HubConfig> = {
      minFreeBytes: testFloor({}),
      prerender: testPrerender({}),
      dataDir: dir,
      domain: 'localhost',
      logToStdout: false,
      logLevel: 'warn',
      scheduleBackups: false,
      appsDir: join(dir, 'no-apps'),
      importRoots: [join(dir, 'import')],
      host: '127.0.0.1',
      port: 0,
      toolProbe: TEST_TOOLS,
      systemFaces: noSystemFaces,
      paceGraceMs: 200,
      holdImports: true,
    };
    lp = await createLibraryProcess(cfg, { secret: 's' });
    const s = song('Deck');
    const sl = s.sections[0]!.slides[0]!;
    const p = lp.lib.presentations.insert({
      ...s,
      source: { kind: 'pptx', fileId: H },
      sections: [
        {
          ...s.sections[0]!,
          slides: [{ ...sl, pptx: { fileId: H, index: 0, class: 'hybrid', version: 3, missing: ['slide'] } }],
        },
      ],
    } as unknown as Presentation);
    lp.setLocks({ t: 'locks', mode: 'live', presentations: [], media: [], fonts: [] });
    const job = queueFinish({ jobs: lp.jobs }, p.id, H);
    const t0 = Date.now();
    const held = () => lp!.jobs.deferred().some((d) => d.id === job.id);
    while (Date.now() - t0 < 5000) {
      const j = lp.jobs.get(job.id);
      if (held() || j?.state === 'done' || j?.state === 'failed') break;
      await sleep(20);
    }
    expect(lp.jobs.get(job.id)?.state).toBe('queued');
    expect(held()).toBe(true);
    const reimports = lp.db.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE kind = 'pptx-reimport'`).get() as {
      n: number;
    };
    expect(reimports.n).toBe(0);

    // End service: after the grace the held job runs and re-imports the rescued slide (HD-5 deepen).
    lp.setLocks({ t: 'locks', mode: 'idle', presentations: [], media: [], fonts: [] });
    await sleep(300);
    lp.jobs.undefer();
    const t1 = Date.now();
    while (Date.now() - t1 < 5000 && lp.jobs.get(job.id)?.state !== 'done') await sleep(20);
    expect(lp.jobs.get(job.id)?.state).toBe('done');
    const queued = lp.db.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE kind = 'pptx-reimport'`).get() as {
      n: number;
    };
    expect(queued.n).toBe(1);
  });
});
