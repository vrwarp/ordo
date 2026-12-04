import { test } from '@playwright/test';
import { ARMS_TRACE, armH, pictureArms, preFlipSafety } from './prerender-arms.ts';
import { portOf } from './ports.ts';

/**
 * B1 picture arms on a hub WITHOUT LibreOffice (e2e/prerender-arms.ts): the PR-CI arms untagged (ci.yml's
 * picture-arms job, retries 0), the long ones @nightly (nightly.yml), owner decision Q124.a.
 */
test.use({ trace: ARMS_TRACE });
pictureArms({ lo: false, port: portOf('prerender', 0), title: 'B1 pictures, hub without LibreOffice' });

/** Pre-flip safety (plan 1.7): its own hub with the capability off, on this row's spare port 3. */
preFlipSafety({ port: portOf('prerender', 3) });

/** Arm H last (e2e/prerender-arms.ts `armH`): in the PR job, its own hub per run on this row's port 1. */
armH({ lo: false, port: portOf('prerender', 1), title: 'B1 arm H, hub without LibreOffice' });
