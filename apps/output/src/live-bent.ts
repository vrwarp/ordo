import { LIVE_BENT_PICTURES_ON } from '@ordo/domain';

/**
 * C2 track M: whether this worker's jobs that must draw now hold their heavy bent texts' pictures themselves
 * (`TransientPictures`, spec-M §3.2), the default `LIVE_BENT_PICTURES_ON`. Tests inject the other value with
 * `setLiveBentPictures` (the seam that tests the switch both ways); nothing else sets it.
 */
let on: boolean = LIVE_BENT_PICTURES_ON;

export function liveBentPictures(): boolean {
  return on;
}

/** Tests only: set the switch; returns the undo. */
export function setLiveBentPictures(v: boolean): () => void {
  const was = on;
  on = v;
  return () => {
    on = was;
  };
}
