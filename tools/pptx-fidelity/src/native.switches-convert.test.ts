import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildDeck, tableFrame, tc } from '@ordo/pptx-scene/test-util.ts';
import { afterAll, describe, expect, it } from 'vitest';
import { TABLE_VERT_ON } from '@ordo/domain/tableVert.ts';
import { convertDeckIsolated } from './native.ts';

/**
 * 0.16.0 HD-2 / HD-3: the run's switch options reach the converter in its worker (`convertDeckIsolated`), so a
 * `--table-vert` run reads a turned-cell table as the table object. 0.16.0 ships TABLE_VERT_ON on, so a plain run does
 * too; an explicit `tableVert: false` reaches the converter as off.
 */
const dir = mkdtempSync(join(tmpdir(), 'ordo-fid-switches-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const IN = 914_400;

function vertDeck(): string {
  const parts = buildDeck({
    slides: [
      {
        shapes: tableFrame({
          id: 7,
          x: IN,
          y: IN,
          cols: [IN, IN],
          rows: [{ h: IN, cells: [tc('Side', { tcPr: ' vert="vert"' }), tc('Plain')] }],
        }),
      },
    ],
  });
  const src = join(dir, 'parts');
  for (const [name, bytes] of parts) {
    mkdirSync(dirname(join(src, name)), { recursive: true });
    writeFileSync(join(src, name), bytes);
  }
  const file = join(dir, 'vert.pptx');
  execFileSync('python3', [
    '-I',
    '-c',
    'import os,sys,zipfile\nz=zipfile.ZipFile(sys.argv[2],"w")\nfor r,_,fs in os.walk(sys.argv[1]):\n for f in fs:\n  p=os.path.join(r,f); z.write(p,os.path.relpath(p,sys.argv[1]))\nz.close()',
    src,
    file,
  ]);
  return file;
}

describe('convertDeckIsolated forwards the run switches', () => {
  it('--table-vert: the turned-cell table is the table object when asked or by the build; off only when told', async () => {
    const deck = vertDeck();
    const tables = async (tableVert: boolean | undefined) => {
      const out = join(dir, `out-${tableVert}`);
      mkdirSync(out, { recursive: true });
      const d = await convertDeckIsolated(deck, out, {
        timeoutMs: 60_000,
        ...(tableVert === undefined ? {} : { tableVert }),
      });
      return d.slides[0]!.slide.objects.filter((o) => o.type === 'shape' && 'table' in o && o.table).length;
    };
    // Not asked: the build's (TABLE_VERT_ON, on in 0.16.0); asked: on; told off (injected): 0.15.0's residual.
    expect(await tables(undefined)).toBe(TABLE_VERT_ON ? 1 : 0);
    expect(await tables(true)).toBe(1);
    expect(await tables(false)).toBe(0);
  }, 120_000);
});
