import { buildFollows, type Presentation } from '@ordo/domain';
import { findSlide } from '../ops.ts';
import { withEverySlide } from './common.ts';

/** `next` with every slide's effects following its objects and lines (`buildFollows`); `next` itself when none move. */
export function followBuilds(was: Presentation, next: Presentation): Presentation {
  return withEverySlide(next, (s) => {
    if (!s.build?.length) return s;
    const pos = findSlide(was, s.id);
    return buildFollows(pos ? was.sections[pos.si]?.slides[pos.i] : undefined, s);
  });
}
