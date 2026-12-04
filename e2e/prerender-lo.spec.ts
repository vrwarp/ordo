import { test } from '@playwright/test';
import { portOf } from './ports.ts';
import { ARMS_TRACE, armH, pictureArms } from './prerender-arms.ts';

test.use({ trace: ARMS_TRACE });

/**
 * The B1 picture arms on the hub WITH LibreOffice (e2e/prerender-arms.ts), every one @nightly (Q124.a: nightly.yml
 * runs them at retries 0 on two CPUs); their own hub on this row's port 1.
 */
pictureArms({ lo: true, port: portOf('prerender-lo', 1), title: 'B1 pictures, hub with LibreOffice' });

/** Arm H last (e2e/prerender-arms.ts `armH`): its own hub per run on this row's port 0; one variant a run. */
armH({ lo: true, port: portOf('prerender-lo', 0), title: 'B1 arm H, hub with LibreOffice' });
