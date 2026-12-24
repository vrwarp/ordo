/** The four real ProPresenter samples' import logs (0.16.0 SO-3 off-golden): shared by the golden test and its writer. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importPro7, type Pro7ImportOptions, readZip } from './index.ts';

export const FIX = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-fixtures', 'pro7');
export const GOLDEN = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'test-fixtures',
  'pro7-golden',
  'logs-0.15.0.json',
);
const SAMPLES = [
  'Café Über Test.pro',
  'RestBildExportFromPP.probundle',
  'Rock Of Ages (Toplady).pro',
  'TestPlaylist.proplaylist',
];

export async function sampleLogs(opts: Pro7ImportOptions = {}): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const name of SAMPLES) {
    const b = new Uint8Array(readFileSync(join(FIX, name)));
    const files = /\.pro$/.test(name) ? new Map([[name, b]]) : await readZip(b);
    const r = importPro7(files, opts);
    out[name] = r.log.map((l) => `${l.level}|${l.item ?? ''}|${l.message}`);
  }
  return out;
}
