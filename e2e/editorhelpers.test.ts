import { describe, expect, it } from 'vitest';
import { ALL_OPTIONS_ON, windowOptions } from '../apps/operator/src/views/editor/editorOptions.ts';
import { ED1_OFF } from './editorhelpers.ts';

/**
 * close-016: ED1_OFF turns every ed1 editor switch off for a window (the 0.15.0 editor the older specs walk), so it
 * must name every switch a window can take (all but the `cssLazy` build switch) and turn each off.
 */
describe('ED1_OFF', () => {
  it('turns every window-settable ed1 switch off', () => {
    const want = Object.fromEntries(
      Object.keys(ALL_OPTIONS_ON)
        .filter((k) => k !== 'cssLazy')
        .map((k) => [k, false]),
    );
    expect(windowOptions(`?edopts=${ED1_OFF}`)).toEqual(want);
  });
});
