import type { Presentation, Slide } from '@ordo/domain';
import { type EasyOptions, planRecord } from '@ordo/domain/prerender.ts';
import { WHOLE_BACKGROUND_ANCHORS } from '@ordo/importers/pptx-core.ts';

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
 * Nothing else is planned: a slide never planned keeps today's rule (only an import gives a record). Pure; never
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
    return changed ? { ...p, sections } : p;
  } catch {
    return p;
  }
}
