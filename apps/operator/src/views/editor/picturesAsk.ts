import type { Presentation } from '@ordo/domain';
import { useLibrary } from '../../state/library.ts';
import type { PicturesAsk } from './ops/slides.ts';

/** What the rule on a slide's pictures asks of the library: which media play (`EasyOptions.isMotion`), as the hub asks at a save. */
export const picturesAsk = (kind: Presentation['kind'] | undefined): PicturesAsk => ({
  ...(kind ? { kind } : {}),
  isMotion: (id) => {
    const m = useLibrary.getState().data.media.find((x) => x.id === id);
    return m && m.kind === 'video';
  },
});
