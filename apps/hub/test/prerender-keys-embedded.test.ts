/**
 * B3 embedded fonts and the keys at save (plan §4.2 fix 1): a presentation's key changes only when one of ITS
 * deck-embedded faces is in the slide's chain families; another deck's face, or its own face of a family the slide
 * does not use, leaves today's key. Expected keys are the domain's own computation.
 */
import { DEFAULT_FONT, type Presentation, type Slide, stillFile } from '@ordo/domain';
import { type PictureInputs, pictureSource, prerenderKey } from '@ordo/domain/prerender.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { embeddedFontsConfig } from '../src/config.ts';
import { EDIT_PIN, login, startHub, type TestHub } from './helpers.ts';
import { fullOf, presentationOf, uploadSlideFile } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const keyRow = (id: string): string =>
  (
    hub!.db
      .prepare(`SELECT key FROM prerender_keys WHERE presentation_id = ? ORDER BY rev DESC LIMIT 1`)
      .get(id) as { key: string }
  ).key;

function inputs(scope?: string): PictureInputs {
  return {
    fonts: hub!.lib.fonts.listFonts().map((f) => ({
      family: f.family,
      file: { hash: f.file.hash },
      ...(f.scope ? { scope: f.scope } : {}),
    })),
    mediaFile: (id: string) => {
      const m = hub!.lib.media.get(id);
      return m ? stillFile(m)?.hash : undefined;
    },
    ...(scope ? { scope } : {}),
  };
}
const libraryOnly = (full: Slide, live: readonly string[]) =>
  prerenderKey(
    pictureSource(full, live, {
      ...inputs(),
      fonts: inputs().fonts.filter((f) => !('scope' in f && f.scope)),
    }),
  );

const face = (family: string, hash: string, scope?: string) => {
  const f = hub!.lib.fonts.upsertFont({
    family,
    weight: 400,
    style: 'normal',
    file: { hash, bytes: 10, mime: 'font/ttf', path: `fonts/${hash}.ttf` },
    source: 'upload',
    ...(scope ? { scope } : {}),
  });
  hub!.lib.emit([{ kind: 'font', id: f.id, entity: f }]);
};

describe('keys at save with deck-embedded faces (B3)', () => {
  it('only the presentation’s own face of a chain family changes its key', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    const ed = await login(hub.url, EDIT_PIN);
    face(DEFAULT_FONT, 'a'.repeat(64));
    const f = fullOf();
    await uploadSlideFile(ed, f.pages);
    const p = await ed.json<Presentation>('/presentations', {
      method: 'POST',
      json: presentationOf([f.standIn]),
    });
    const live = f.standIn.prerender!.live;
    const today = keyRow(p.id);
    expect(today).toBe(libraryOnly(f.full, live));
    // Another deck's face of the family, and this deck's face of a family the slide does not use.
    face(DEFAULT_FONT, 'b'.repeat(64), 'another-presentation');
    face('Lobster', 'c'.repeat(64), p.id);
    let saved = await ed.json<Presentation>(`/presentations/${p.id}`, {
      method: 'PUT',
      json: { ...p, title: 'x' },
    });
    expect(keyRow(p.id)).toBe(today);
    // Its own face of the family: a new key, the domain's with the scope.
    face(DEFAULT_FONT, 'd'.repeat(64), p.id);
    saved = await ed.json<Presentation>(`/presentations/${p.id}`, {
      method: 'PUT',
      json: { ...saved, title: 'y' },
    });
    const scoped = keyRow(p.id);
    expect(scoped).not.toBe(today);
    expect(scoped).toBe(prerenderKey(pictureSource(f.full, live, inputs(p.id))));
  });

  it('switch off: the same faces stored, today’s key', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('off') });
    const ed = await login(hub.url, EDIT_PIN);
    face(DEFAULT_FONT, 'a'.repeat(64));
    const f = fullOf();
    await uploadSlideFile(ed, f.pages);
    const p = await ed.json<Presentation>('/presentations', {
      method: 'POST',
      json: presentationOf([f.standIn]),
    });
    face(DEFAULT_FONT, 'd'.repeat(64), p.id);
    await ed.json<Presentation>(`/presentations/${p.id}`, { method: 'PUT', json: { ...p, title: 'x' } });
    expect(keyRow(p.id)).toBe(libraryOnly(f.full, f.standIn.prerender!.live));
  });

  it('a duplicate (?copyOf) gets its source’s faces and, from its first save, the key with its own scope', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    const ed = await login(hub.url, EDIT_PIN);
    face(DEFAULT_FONT, 'a'.repeat(64));
    const f = fullOf();
    await uploadSlideFile(ed, f.pages);
    const p = await ed.json<Presentation>('/presentations', {
      method: 'POST',
      json: presentationOf([f.standIn]),
    });
    face(DEFAULT_FONT, 'd'.repeat(64), p.id);
    const src = await ed.json<Presentation>(`/presentations/${p.id}`, {
      method: 'PUT',
      json: { ...p, title: 'x' },
    });
    const live = f.standIn.prerender!.live;
    expect(keyRow(p.id)).toBe(prerenderKey(pictureSource(f.full, live, inputs(p.id))));
    const copy = await ed.json<Presentation>(`/presentations?copyOf=${p.id}`, {
      method: 'POST',
      json: { ...src, id: 'copy-keys', rev: 1, title: 'Copy' },
    });
    // The save itself writes the key with the copy's own scope: the faces are copied before its keys are made, so
    // no library-only key of the copy exists, not even until the keys job settles.
    const rows = () =>
      hub!.db.prepare(`SELECT key FROM prerender_keys WHERE presentation_id = ?`).all(copy.id) as {
        key: string;
      }[];
    const want = prerenderKey(pictureSource(f.full, live, inputs(copy.id)));
    expect(want).not.toBe(libraryOnly(f.full, live));
    expect(rows().map((r) => r.key)).toEqual([want]);
    await hub.prerenderKeys.idle();
    expect(rows().map((r) => r.key)).toEqual([want]);
    expect(hub.lib.fonts.scopedFonts(copy.id)).toHaveLength(1);
  });
});
