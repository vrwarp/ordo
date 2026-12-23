import { readFileSync } from 'node:fs';
import type { Slide, TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { importPro7 } from './pro7.ts';

/** Regressions found with ProPresenter's own exports of these documents (`reference/propresenter`). */
const FILES = new URL('../../../reference/propresenter/files/', import.meta.url);

async function slidesOf(file: string): Promise<Slide[]> {
  const bytes = new Uint8Array(
    readFileSync(new URL(file.split('/').map(encodeURIComponent).join('/'), FILES)),
  );
  const r = await importPro7(new Map([[file.split('/').pop()!, bytes]]), { exportCompat: true });
  return r.presentations[0]!.sections.flatMap((s) => s.slides);
}
const texts = (s: Slide) => s.objects.filter((o): o is TextObject => o.type === 'text');

describe('importPro7 against the reference corpus', () => {
  it('ProPresenter for Windows: a clear highlight paints nothing behind the words', async () => {
    const all = (await slidesOf('j-omega/Libraries/Songs/Come Thou Fount.pro')).flatMap(texts);
    expect(all.length).toBeGreaterThan(5);
    for (const t of all) {
      expect(t.style.fill).toBeUndefined();
      for (const r of t.runs ?? []) expect(r.highlight).toBeUndefined();
    }
  });

  it('hollow text keeps its clear fill under a visible outline', async () => {
    const t = texts((await slidesOf('grace-bible/Scripture Reading.pro'))[3]!).find((x) =>
      /Salmos/.test(x.text),
    )!;
    expect(t.style.color.a).toBe(0);
    expect(t.style.outline?.color).toEqual({ r: 255, g: 255, b: 255, a: 1 });
  });

  it('turns counter-clockwise rotations into clockwise ones', async () => {
    const side = texts((await slidesOf('grace-bible/Psalm 66 (You Are Great).pro'))[5]!).filter(
      (t) => t.box.rotation,
    );
    // 270 on the left edge reads top to bottom, 90 on the right edge bottom to top.
    expect(side.map((t) => [t.box.x < 960, t.box.rotation]).sort()).toEqual([
      [false, 270],
      [true, 90],
    ]);
  });
});
