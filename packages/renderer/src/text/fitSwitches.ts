import {
  FIT_HOLD_SUBSTITUTES_ON,
  FIT_LINE_FLOOR_ON,
  INSET_ANCHOR_ON,
  STORED_FIT_HOLD_ON,
} from '@ordo/domain/pptxWeb016.ts';

/*
 * 0.16.0 N4, N8 and the fit floor (`@ordo/domain` pptxWeb016.ts, each default on): whether a `fitHold` box is drawn at
 * its stored scale whatever it overflows (office.ts `autofit`), whether text overflows from the anchor of a box
 * narrower than its insets (lines.ts `layoutBox`), and whether ordo's fit keeps proportional spacing at or above the
 * smaller of single spacing and the paragraph's own (office.ts `officeLine`). The compile-time constants are the
 * defaults; tests and the fidelity harness inject the other value with the setters (never editing a constant) and
 * restore it after. `fitHoldSubstitutes` (owner answer "Keep stored scale", `FIT_HOLD_SUBSTITUTES_ON`, off in 0.16.0 by
 * owner answer "Turn it off"): whether a `fitHold` box keeps its stored scale on a substituted face too (rich.ts
 * `storedFitHolds`); tests of that behaviour inject it on. A layout is memoised by object identity (rich.ts), so a test
 * lays out a fresh object after a flip.
 */

const on = {
  fitHold: STORED_FIT_HOLD_ON,
  fitHoldSubstitutes: FIT_HOLD_SUBSTITUTES_ON,
  insetAnchor: INSET_ANCHOR_ON,
  fitFloor: FIT_LINE_FLOOR_ON,
};

export type FitSwitches = typeof on;

/** The fit switches in this realm. */
export function fitSwitches(): Readonly<FitSwitches> {
  return on;
}

/** Inject some of the switches (tests, the harness); returns the restore of the values before. */
export function setFitSwitches(values: Partial<FitSwitches>): () => void {
  const before = { ...on };
  Object.assign(on, values);
  return () => {
    Object.assign(on, before);
  };
}
