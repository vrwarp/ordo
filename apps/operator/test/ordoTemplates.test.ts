import { dressedSlide, EVERY_LAYOUT, Presentation, shownDeck, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { ORDO_TEMPLATES, ordoTemplate } from '../src/decks/ordoTemplates.ts';
import { addLayoutSlide, deckLayouts } from '../src/views/editor/ops/layouts.ts';
import { pastedOn } from '../src/views/editor/ops/pasted.ts';

/** The templates that come with ordo (design/50 §7) do what the church's own are asked to do. */
describe.each(ORDO_TEMPLATES.map((t) => [t.id] as const))('%s', (id) => {
  const p = ordoTemplate(id);
  const slides = p.sections.flatMap((s) => s.slides);

  it('is a deck the hub takes, without a picture or a font from elsewhere', () => {
    const r = Presentation.strict().safeParse(p);
    expect(r.error?.issues).toBeUndefined();
    const json = JSON.stringify(p);
    expect(json).not.toMatch(/"mediaId"|"backgroundMediaId"|"ref"/);
    const fonts = new Set([...json.matchAll(/"fontFamily":"([^"]+)"/g)].map((m) => m[1]));
    for (const f of fonts) expect(['Inter', 'Carlito', 'Caladea']).toContain(f);
  });

  it('has its look on the master, so a slide of any layout that is added has it', () => {
    const every = p.meta.layouts!.find((l) => l.id === EVERY_LAYOUT)!.slide.objects.length - 1;
    expect(every).toBeGreaterThan(0);
    expect(pastedOn(p)).toEqual([]);
    for (const l of deckLayouts(p)) {
      const r = addLayoutSlide(p, l.id);
      const s = r.p.sections.flatMap((x) => x.slides).find((x) => x.id === r.id)!;
      const art = dressedSlide(r.p, s).objects.filter((o) => o.id.startsWith('layout:'));
      expect(art.length, l.name).toBe(every);
    }
  });

  it('asks for what goes on a slide, and shows none of that to an audience', () => {
    const boxes = slides.flatMap((s) => s.objects.filter((o): o is TextObject => o.type === 'text'));
    expect(boxes.every((o) => !!o.text !== !!o.prompt)).toBe(true);
    expect(boxes.filter((o) => o.prompt).length).toBeGreaterThan(4);
    expect(JSON.stringify(shownDeck(p))).not.toContain('prompt');
  });

  it('keeps its boxes on the slide, and words clear of each other', () => {
    for (const s of [...slides, ...p.meta.layouts!.map((l) => l.slide)]) {
      const boxes = s.objects.filter((o) => o.type === 'text').map((o) => o.box);
      for (const b of boxes) {
        expect(b.x >= 0 && b.y >= 0 && b.x + b.w <= 1920 && b.y + b.h <= 1080).toBe(true);
        for (const c of boxes)
          if (b !== c)
            expect(b.x + b.w <= c.x || c.x + c.w <= b.x || b.y + b.h <= c.y || c.y + c.h <= b.y).toBe(true);
      }
    }
  });
});
