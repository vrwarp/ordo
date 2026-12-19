/**
 * C4 (track B): the hub's check of a browser scene against the faces it decoded itself (`checkClientScene` with
 * `embedded`, the hub's sorted keys): kept only when the scene's `embeddedFaces` are exactly those faces; a missing
 * field is no faces. Without `embedded` (ORDO_BROWSER_FONTS off) the checks of 0.14.0, and a scene that names faces
 * is refused (a stale tab never has its faces trusted). The field's schema is bounded.
 */
import { embeddedFaceKey } from '@ordo/importers/fonts/keys.ts';
import { parsePptxScene, type PptxClientScene } from '@ordo/importers';
import { buildDeck } from '@ordo/pptx-scene/test-util.ts';
import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkClientScene, EMBEDDED_REFUSAL } from '../src/pptx/clientScene.ts';

const face = (o: Partial<NonNullable<PptxClientScene['embeddedFaces']>[number]> = {}) => ({
  family: 'Ordo Embedded Test',
  weight: 400,
  style: 'normal' as const,
  hash: 'a'.repeat(64),
  bytes: 1000,
  fsType: 0,
  subset: false,
  ...o,
});
const keyOf = (f: ReturnType<typeof face>) => embeddedFaceKey(f);

let base: PptxClientScene;
beforeAll(async () => {
  const z = new JSZip();
  for (const [k, v] of buildDeck({ slides: [{ shapes: '' }] })) z.file(k, v);
  base = (await parsePptxScene(await z.generateAsync({ type: 'uint8array' }), { libreoffice: true })).scene;
});
const check = (scene: object, embedded?: string[]) =>
  checkClientScene(JSON.parse(JSON.stringify(scene)), {
    libreoffice: true,
    ...(embedded ? { embedded } : {}),
  });

describe('a browser scene and the hub’s embedded faces (C4)', () => {
  it('the same faces, in any order: kept, the faces carried', () => {
    const a = face();
    const b = face({ weight: 700, hash: 'b'.repeat(64) });
    const r = check({ ...base, embeddedFaces: [a, b] }, [keyOf(b), keyOf(a)]);
    expect('scene' in r && r.scene.embeddedFaces).toEqual([a, b]);
    expect('scene' in check({ ...base, embeddedFaces: [] }, [])).toBe(true);
    expect('scene' in check(base, [])).toBe(true);
  });

  it('the hub has faces and the scene names none (an older tab): refused', () => {
    expect(check(base, [keyOf(face())])).toEqual({ refused: EMBEDDED_REFUSAL });
    expect(check({ ...base, embeddedFaces: [] }, [keyOf(face())])).toEqual({ refused: EMBEDDED_REFUSAL });
  });

  it('one hash, fsType, subset, weight or family differs; a face more or less: refused', () => {
    const hub = [keyOf(face())];
    for (const o of [
      { hash: 'c'.repeat(64) },
      { fsType: 8 },
      { subset: true },
      { weight: 700 },
      { style: 'italic' as const },
      { family: 'Other' },
    ])
      expect(check({ ...base, embeddedFaces: [face(o)] }, hub), JSON.stringify(o)).toEqual({
        refused: EMBEDDED_REFUSAL,
      });
    expect(check({ ...base, embeddedFaces: [face(), face({ weight: 700 })] }, hub)).toEqual({
      refused: EMBEDDED_REFUSAL,
    });
    expect(check({ ...base, embeddedFaces: [face()] }, [...hub, keyOf(face({ weight: 700 }))])).toEqual({
      refused: EMBEDDED_REFUSAL,
    });
  });

  it('without the hub’s faces (B off): the checks of 0.14.0; a scene naming faces is refused', () => {
    expect('scene' in check(base)).toBe(true);
    expect(check({ ...base, embeddedFaces: [face()] })).toEqual({ refused: EMBEDDED_REFUSAL });
    expect('scene' in check({ ...base, embeddedFaces: [] })).toBe(true);
  });

  it('the field is bounded: 65 faces, a bad hash, weight 500, a long family, a huge fsType are malformed', () => {
    const many = Array.from({ length: 65 }, (_, i) => face({ hash: i.toString(16).padStart(64, '0') }));
    for (const bad of [
      many,
      [face({ hash: 'X'.repeat(64) })],
      [face({ weight: 500 })],
      [face({ family: 'f'.repeat(101) })],
      [face({ fsType: 70_000 })],
      [face({ bytes: 65 * 1024 * 1024 })],
      'all',
    ]) {
      const r = check({ ...base, embeddedFaces: bad }, Array.isArray(bad) ? bad.map((f) => keyOf(f)) : []);
      expect('refused' in r && r.refused, JSON.stringify(bad).slice(0, 60)).toMatch(/^embeddedFaces/);
    }
  });

  it('an unknown field of a face is dropped', () => {
    const r = check({ ...base, embeddedFaces: [{ ...face(), ttf: 'AAAA', url: 'x' }] }, [keyOf(face())]);
    expect('scene' in r && r.scene.embeddedFaces).toEqual([face()]);
  });
});
