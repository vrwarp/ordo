import { describe, expect, it } from 'vitest';
import { COMPACT_WORKERS, forbiddenEntry, initialForbiddenEntry } from '../src/pageSets.ts';

/*
 * C4 (track B): the embedded-font decoder (`packages/importers/src/fonts/`) lives in the font decode worker only. A
 * phone never imports PowerPoint, so no compact file may hold it, and the first load never may either (a chunk merge
 * that put it there would grow the operator's regular total): tools/bundle-report.mjs reports either as a violation.
 */
const DECODER = 'packages/importers/src/fonts/mtx.ts';

describe('the embedded-font decoder is off phones and off the first load', () => {
  it('a compact file whose map lists it is a violation, as a path and as a source map lists it', () => {
    expect(forbiddenEntry(DECODER)).toBe('packages/importers/src/fonts/');
    expect(forbiddenEntry(`../../${DECODER}`)).toBe('packages/importers/src/fonts/');
  });
  it('an initial chunk whose map lists it is a violation', () => {
    expect(initialForbiddenEntry(DECODER)).toBe('packages/importers/src/fonts/');
    expect(initialForbiddenEntry('packages/importers/src/fonts/eot.ts')).toBe(
      'packages/importers/src/fonts/',
    );
  });
  it('the rest of the importers is not named by it, and the decode worker is no compact worker', () => {
    expect(forbiddenEntry('packages/importers/src/fontsx.ts')).toBeUndefined();
    expect(initialForbiddenEntry('packages/importers/src/sha256.ts')).toBeUndefined();
    expect(COMPACT_WORKERS).not.toContain('fontDecode.worker');
  });
});
