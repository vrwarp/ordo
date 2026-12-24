import { type Presentation, editText, withoutFitHold } from '@ordo/domain';

/**
 * The sections of `stored` with the words of the live copy `live` (ADR 0015: End service saves the typo hotfixes
 * made during the service), or null when no text differs. Each stored text object whose words changed is edited as
 * typing the change would edit it (`editText`): its runs and paragraph styles follow, so a fix beside a coloured
 * word leaves the colour on its word, and numbering and bullets stay. The stored object is the one edited (not
 * the live copy taken whole), so nothing else the library holds is replaced. The edited box loses its import mark
 * (`fitHold`, 0.16.0 N4) as the live state's edit does.
 */
export function hotfixedSections(stored: Presentation, live: Presentation): Presentation['sections'] | null {
  const liveText = new Map<string, string>();
  for (const sec of live.sections)
    for (const sl of sec.slides)
      for (const obj of sl.objects) if (obj.type === 'text') liveText.set(`${sl.id}:${obj.id}`, obj.text);
  let changed = false;
  const sections = stored.sections.map((sec) => {
    let secChanged = false;
    const slides = sec.slides.map((sl) => {
      let slChanged = false;
      const objects = sl.objects.map((obj) => {
        if (obj.type !== 'text') return obj;
        const t = liveText.get(`${sl.id}:${obj.id}`);
        if (t === undefined || t === obj.text) return obj;
        slChanged = true;
        // 0.16.0 N4: the live text fix is an edit: the box loses its import mark (`fitHold`) as in the live state.
        return withoutFitHold(editText(obj, t));
      });
      if (!slChanged) return sl;
      secChanged = true;
      return { ...sl, objects };
    });
    if (!secChanged) return sec;
    changed = true;
    return { ...sec, slides };
  });
  return changed ? sections : null;
}
