/**
 * C2 track M (spec-M §3.1): an output's live B2 composite (and live slide job) of heavy bent WordArt at 3840 pictures
 * its bent texts in turns of its own, held by the job (`TransientPictures`), never by the shared sprite cache, and its
 * draw turn copies them (closes the 0.14.0 exception: 52-61 ms p95 direct). Off: the asset worker builds its jobs'
 * hosts exactly as 0.14.0 (a composite draws its bent texts directly; a slide job's pictures go through the cache and
 * are deleted after its draw). Read by the output's asset worker only (`apps/output/src/live-bent.ts`, an injected
 * default its tests set both ways); the operator, the bake and the thumbnail workers never see it. A compile-time
 * constant like `PICTURE_FX_ON`; a test never edits it. On since deepen round 1's `SWITCH:` commit (gate: arm N 3840
 * moving + WordArt + shared pictures under O34's 950 MB, the 3840 composite GO's longest task p95 under 50 ms).
 */
export const LIVE_BENT_PICTURES_ON = true;
