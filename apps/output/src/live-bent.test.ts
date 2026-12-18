import { LIVE_BENT_PICTURES_ON } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { liveBentPictures, setLiveBentPictures } from './live-bent.ts';

/**
 * C2 track M (SWITCH, deepen 1): the asset worker's jobs follow LIVE_BENT_PICTURES_ON, an injected default its tests
 * set both ways (asset.worker.test.ts runs the paths on and off through `setLiveBentPictures`, and the 3840 e2e runs
 * the default against `?bent=direct`). The shipped default is on.
 */
describe('LIVE_BENT_PICTURES_ON', () => {
  it('is on, and the asset worker starts from it', () => {
    expect(LIVE_BENT_PICTURES_ON).toBe(true);
    expect(liveBentPictures()).toBe(LIVE_BENT_PICTURES_ON);
  });

  it('is injected both ways and the undo restores the default', () => {
    for (const v of [false, true]) {
      const undo = setLiveBentPictures(v);
      expect(liveBentPictures()).toBe(v);
      undo();
      expect(liveBentPictures()).toBe(LIVE_BENT_PICTURES_ON);
    }
  });
});
