/**
 * Review editor-1 (0.18 ES2 Group, GROUP_CMD_ON): Group gives an object that had no origin `{ src: 'ordo', group }`
 * only to store its group. Such an object is still the volunteer's own: the translation select (imported boxes only,
 * OQ4) never lists it, it does not make a PowerPoint slide count as edited, and Ungroup gives back an object with no
 * origin at all.
 */
import { describe, expect, it } from 'vitest';
import { objectsDigest, slideEdited } from '../src/lib/pptxImport.ts';
import { groupObjects, ungroup } from '../src/views/editor/ops/group.ts';
import { translationChoices } from '../src/views/editor/ops/song.ts';
import { B, deckOf, objectsOf, textBox } from './ed2Fixtures.test-util.ts';

const objs = () => [
  textBox('imp', B(0, 0, 10, 10), { origin: { src: 'pptx', shapeId: 3, role: 'text' } }),
  textBox('a', B(0, 0, 10, 10)),
  textBox('b', B(0, 0, 10, 10)),
];

describe('objects grouped in ordo stay added in ordo (editor-1)', () => {
  it('Group then Ungroup leaves no origin on an object that had none; an imported one keeps its own', () => {
    const g = groupObjects(deckOf(objs()), 's1', ['imp', 'a', 'b']);
    const u = objectsOf(ungroup(g, 's1', ['imp', 'a', 'b']));
    expect(u.find((o) => o.id === 'a')!.origin).toBeUndefined();
    expect(u.find((o) => o.id === 'b')!.origin).toBeUndefined();
    expect(u.find((o) => o.id === 'imp')!.origin).toEqual({ src: 'pptx', shapeId: 3, role: 'text' });
  });
  it('the translation select lists imported boxes only, not a grouped box made in ordo', () => {
    const s = groupObjects(deckOf(objs()), 's1', ['a', 'b']).sections[0]!.slides[0]!;
    const ids = translationChoices(s).map((o) => o.id);
    expect(ids).not.toContain('a');
    expect(ids).not.toContain('b');
  });
  it('grouping objects made in ordo does not make a PowerPoint slide count as edited', () => {
    const base = deckOf(objs()).sections[0]!.slides[0]!;
    const digest = objectsDigest(base.objects.filter((o) => o.origin));
    const p = deckOf(objs());
    p.sections[0]!.slides[0] = {
      ...base,
      pptx: { fileId: 'f', index: 0, class: 'native', version: 1, digest },
    };
    const s = groupObjects(p, 's1', ['a', 'b']).sections[0]!.slides[0]!;
    expect(slideEdited(s)).toBe(false);
  });
});
