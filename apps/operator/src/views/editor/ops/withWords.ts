import type { Presentation, Slide, TextObject } from '@ordo/domain';
import { ORDO_SRC } from '@ordo/domain/objectOrigin.ts';
import { pinLyricBox } from '../insertPlace.ts';
import { freshGroup } from './group.ts';

/**
 * `s` with `text` as the words of shape `shapeId`: right over it, in its group (the larger one it is in, or one of their
 * own), and moving with it where it moves (`Slide.build`).
 */
export function withWords(p: Pick<Presentation, 'kind'>, s: Slide, shapeId: string, text: TextObject): Slide {
  const shape = s.objects.find((o) => o.id === shapeId);
  if (!shape || s.objects.some((o) => o.id === text.id)) return s;
  const group = shape.origin?.group ?? freshGroup(new Set(s.objects.flatMap((o) => o.origin?.group ?? [])));
  const words: TextObject = { ...text, origin: { src: ORDO_SRC, group } };
  const pinned = pinLyricBox(p, s);
  return {
    ...pinned,
    objects: s.objects.flatMap((o) =>
      o === shape ? [{ ...shape, origin: { src: ORDO_SRC, ...shape.origin, group } }, words] : [o],
    ),
    ...(s.build
      ? {
          build: s.build.flatMap((e) =>
            e.target?.objectId === shapeId
              ? [e, { ...e, start: 'with' as const, target: { objectId: text.id } }]
              : [e],
          ),
        }
      : {}),
  };
}
