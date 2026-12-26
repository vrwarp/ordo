import { TRANSITION_STYLES, type Transition, type TransitionStyle } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { openPackage } from '../../../packages/pptx-scene/src/opc.ts';
import { buildDeck } from '../../../packages/pptx-scene/src/test-util.ts';
import { readTransition } from '../../../packages/pptx-scene/src/transition.ts';
import { pptxParts } from '../src/decks/pptxExport.ts';
import { transitionXml } from '../src/decks/transitionXml.ts';

const back = (t: Transition | undefined) => {
  const parts = buildDeck({
    slides: [{ after: `<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${transitionXml(t)}` }],
  });
  return readTransition(openPackage(parts).xml('ppt/slides/slide1.xml', { keep: false })!);
};

const DIRS: Partial<Record<TransitionStyle['name'], TransitionStyle['dir'][]>> = {
  push: ['l', 'r', 'u', 'd'],
  wipe: ['l', 'r', 'u', 'd'],
  cover: ['l', 'r', 'u', 'd'],
  uncover: ['l', 'r', 'u', 'd'],
  split: ['in', 'out', 'u'],
  circle: ['out'],
  diamond: ['in', 'out'],
  blinds: ['l', 'u'],
  strips: ['l', 'r'],
  cube: ['l', 'r'],
  gallery: ['l', 'r'],
  flip: ['l', 'r'],
};

describe('a slide transition in a PowerPoint file', () => {
  it('comes back as it was from our own importer, every style in every direction', () => {
    for (const name of TRANSITION_STYLES)
      for (const dir of DIRS[name] ?? [undefined]) {
        const t: Transition = { kind: 'crossfade', ms: 1234, style: { name, ...(dir ? { dir } : {}) } };
        expect(back(t).transition, `${name} ${dir}`).toEqual(t);
      }
  });
  it('writes a crossfade, a cut, and nothing', () => {
    expect(back({ kind: 'crossfade', ms: 700 })).toEqual({ transition: { kind: 'crossfade', ms: 700 } });
    expect(back({ kind: 'cut' })).toEqual({ transition: { kind: 'cut' } });
    expect(back(undefined)).toEqual({});
  });
  it('is on the slide it belongs to', () => {
    const picture = new Blob(['x']);
    const xml = (i: number) =>
      String(
        pptxParts('T', [
          { picture, words: '', notes: '' },
          { picture, words: '', notes: '', transition: { kind: 'cut' } },
        ]).find((f) => f.name === `ppt/slides/slide${i}.xml`)!.data,
      );
    expect(xml(1)).not.toContain('p:transition');
    expect(xml(2)).toContain('</p:clrMapOvr><p:transition><p:cut/></p:transition></p:sld>');
  });
});
