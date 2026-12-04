import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * Guidance 77 change 0: a spec's hub variables go into that hub's own environment (HubProcess.env, `pptxHub`'s
 * `env`, `liteHub`), never into the test worker's `process.env`: a variable left there (a start that threw before
 * the restore) would silently change every later hub of the worker. And no hub without LibreOffice is started
 * without saying which plan it is about (ORDO_PRERENDER): Q120 turned pictures on, and the plan follows them.
 */

const DIR = new URL('.', import.meta.url).pathname;
const specs = readdirSync(DIR)
  .filter((f) => f.endsWith('.spec.ts'))
  .map((f) => ({ f, src: readFileSync(join(DIR, f), 'utf8') }));

describe('e2e specs and the hub environment (guidance 77)', () => {
  it('no spec writes ORDO_* into process.env', () => {
    const bad = specs
      .filter(
        ({ src }) => /process\.env\.ORDO_[A-Z_]+\s*=[^=]/.test(src) || /delete process\.env\.ORDO_/.test(src),
      )
      .map(({ f }) => f);
    expect(bad).toEqual([]);
  });

  it('every hub without LibreOffice says which ORDO_PRERENDER', () => {
    const bad = specs
      .filter(({ src }) => /ORDO_LIBREOFFICE[^\n]*'off'/.test(src) && !/ORDO_PRERENDER|liteHub\(/.test(src))
      .map(({ f }) => f);
    expect(bad).toEqual([]);
  });
});
