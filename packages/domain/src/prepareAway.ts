/**
 * Track H (C1 headroom, H2): a large picture target (a 3840 output's full-frame picture, 4 Mi px or more, with no
 * mask, rotation or picture effects) prepared off the output's asset thread, in a prepare worker the output window
 * starts (apps/output/src/prepare-away.ts): its 33 MB canvas allocated, first touched and drawn there, the same
 * `preparePicture` code, the bitmap handed back. Cancel, timeout and any failure prepare it on the asset thread, as
 * before. A compile-time constant like `WORDART_ON`: false during Draft, turned on by its own `SWITCH:` commit (deepen 1,
 * once the gate held: the asset thread's longest gap 0.35 ms median over 20 runs against a 17.5 ms first band). Off
 * gives 0.14.0 exactly: no prepare worker is started, and every target is prepared in the asset worker's own slices.
 * Every reader takes it as an injected default and is tested both ways; a test never edits it.
 */
export const PREPARE_AWAY_ON = true;
