import type { Presentation, Slide } from '@ordo/domain';
import { type EasyOptions, liveSetHolds, planRecord } from '@ordo/domain/prerender.ts';
import { planPictures } from '@ordo/domain/manyPictures.ts';
import { WHOLE_BACKGROUND_ANCHORS } from '@ordo/importers/pptx-core.ts';

/** What planning a deck's records reads of the hub: whether it makes pictures, also of slides with a live set, and the library's media. */
export type PlanHub = {
  pictures: boolean;
  moving: boolean;
  isMotion: (mediaId: string) => boolean | undefined;
};

/** The records of slides past the live count of pictures (`planPictures`, design/29 §1.14); none on a hub that makes no pictures. */
export function withPictureRecords(p: Presentation, o: PlanHub): Presentation {
  if (!o.pictures) return p;
  return planPictures(p, {
    ...(p.kind ? { kind: p.kind } : {}),
    ...(WHOLE_BACKGROUND_ANCHORS === 'motion' ? { isMotion: o.isMotion } : {}),
    anchored: o.moving,
  });
}

/** What a save stores of a deck: those records, then `replanOnSave`'s. */
export const planOnSave = (p: Presentation, o: PlanHub): Presentation =>
  replanOnSave(withPictureRecords(p, o), o);

/**
 * B2 (plan.md 4.2.4, ADR 0018): the hub's re-plan at a save. The editor does not plan records (no operator caller of
 * `planRecord`), so an edit that adds a step box or moves an object over a live one would leave the stored live set
 * stale: the keys job then gives the slide no key (`liveSetHolds`), and it is drawn live, safe but without its picture.
 * A save re-plans, with the one writer (`planRecord`, gate on), the inline record of:
 * - every slide that already carries one (ours only: a slide file, `tail`, `chosen` are left alone by `planRecord`); a
 *   B1 record (an empty live set) is re-planned only into one with a live set (a moving part was added), never
 *   dropped or refreshed, so a B1 slide is saved as 0.13.0 saves it;
 * - a slide without one that shares its object ids, in order, with a slide that carries one (a reveal sibling: B4's
 *   Split reveal copies keep the object ids, so each step gets the record its first step has).
 * Siblings share one still picture (B4 perf, "one still picture per reveal"): a sibling planned with an empty live set
 * (the last step of a reveal, every line shown, so nothing on it steps) takes the live set of its first sibling that
 * has one, when that set holds for it (`liveSetHolds`): its still part, and so its key, is then the other steps', and
 * the reveal has one picture, not two. Its text is drawn live with every line, as on the steps before it.
 * Nothing else is planned here: a slide never planned gets a record from an import or from `planPictures`. Pure; never
 * throws; the same presentation object when nothing changes; only `Slide.prerender` is written. Off (`moving`
 * false, ORDO_PRERENDER_MOVING off or ORDO_PRERENDER off): the presentation as it came, today's save exactly.
 */
export function replanOnSave(
  p: Presentation,
  o: { moving: boolean; isMotion: (mediaId: string) => boolean | undefined },
): Presentation {
  try {
    if (o.moving !== true || !p || typeof p !== 'object' || !Array.isArray(p.sections)) return p;
    const opts: EasyOptions = {
      ...(p.kind ? { kind: p.kind } : {}),
      ...(WHOLE_BACKGROUND_ANCHORS === 'motion' ? { isMotion: o.isMotion } : {}),
      anchored: true,
    };
    const idsOf = (s: Slide): string | undefined => {
      if (!s || typeof s !== 'object' || !Array.isArray(s.objects) || !s.objects.length) return undefined;
      return s.objects.map((x) => (x && typeof x.id === 'string' ? x.id : '')).join('\u0000');
    };
    // The object-id lists of the slides that carry an inline record of this release's kind (no file).
    const recorded = new Set<string>();
    for (const sec of p.sections)
      for (const s of Array.isArray(sec?.slides) ? sec.slides : [])
        if (s?.prerender && !s.prerender.file) {
          const k = idsOf(s);
          if (k) recorded.add(k);
        }
    if (!recorded.size) return p;
    let changed = false;
    const sections = p.sections.map((sec) => {
      if (!Array.isArray(sec?.slides)) return sec;
      let secChanged = false;
      const slides = sec.slides.map((s) => {
        if (!s || typeof s !== 'object') return s;
        if (!s.prerender) {
          const k = idsOf(s);
          if (!k || !recorded.has(k)) return s;
        }
        const next = planRecord(s, opts);
        // A B1 record (no live set) only ever gains a live set here: a save that would drop or merely refresh it is
        // today's save (the slide as sent), so B1's pictures and keys are as 0.13.0 makes them.
        if (s.prerender && !s.prerender.live?.length && !next.prerender?.live?.length) return s;
        if (next !== s) secChanged = true;
        return next;
      });
      if (!secChanged) return sec;
      changed = true;
      return { ...sec, slides };
    });
    const planned = changed ? { ...p, sections } : p;
    return sharedStill(planned, idsOf, p.kind);
  } catch {
    return p;
  }
}

/**
 * The siblings of a reveal (slides with one object-id list) planned with an empty live set take the live set of the
 * first sibling, in authoring order, that has one, when it holds for them: one still part, one key, one picture. A
 * record with a live set, a slide file, and a slide with no record are left as they are. The same presentation when
 * nothing changes.
 */
function sharedStill(
  p: Presentation,
  idsOf: (s: Slide) => string | undefined,
  kind: Presentation['kind'] | undefined,
): Presentation {
  try {
    const groupLive = new Map<string, string[]>();
    for (const sec of p.sections)
      for (const s of Array.isArray(sec?.slides) ? sec.slides : []) {
        const live = s?.prerender && !s.prerender.file ? s.prerender.live : undefined;
        if (!live?.length) continue;
        const k = idsOf(s);
        if (k && !groupLive.has(k)) groupLive.set(k, live);
      }
    if (!groupLive.size) return p;
    let changed = false;
    const sections = p.sections.map((sec) => {
      if (!Array.isArray(sec?.slides)) return sec;
      let secChanged = false;
      const slides = sec.slides.map((s) => {
        const pre = s?.prerender;
        if (!pre || pre.file || pre.live?.length) return s;
        const k = idsOf(s);
        const live = k ? groupLive.get(k) : undefined;
        if (!live || !liveSetHolds(s, live, kind ? { kind } : {})) return s;
        secChanged = true;
        return { ...s, prerender: { ...pre, live: [...live] } };
      });
      if (!secChanged) return sec;
      changed = true;
      return { ...sec, slides };
    });
    return changed ? { ...p, sections } : p;
  } catch {
    return p;
  }
}
