import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Font } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { embeddedFontsConfig } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { Library } from '../src/library.ts';
import { EDIT_PIN, login, song, startHub, type TestHub, tempDir } from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const DEJAVU = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';

function face(family: string, hash: string, extra: Partial<Font> = {}): Omit<Font, 'id'> {
  return {
    family,
    weight: 400,
    style: 'normal',
    file: {
      hash: hash.padEnd(64, '0'),
      bytes: 3,
      mime: 'font/ttf',
      path: `fonts/${hash.padEnd(64, '0')}.ttf`,
    },
    source: 'upload',
    ...extra,
  };
}

function lib(embeddedFonts: boolean): Library {
  return new Library(openDb(join(tempDir(), 'l.db')), { timeZone: 'UTC', embeddedFonts });
}

describe('the library and deck-embedded faces (B3 fonts)', () => {
  it('a scoped face never replaces the library face of that family, weight and style, nor the reverse', () => {
    const l = lib(true);
    const library = l.upsertFont(face('Calibri', 'a'));
    const embedded = l.upsertFont(face('Calibri', 'b', { scope: 'p1', embed: { fsType: 8, subset: true } }));
    expect(embedded.id).not.toBe(library.id);
    const other = l.upsertFont(face('Calibri', 'c', { scope: 'p2' }));
    expect(new Set([library.id, embedded.id, other.id]).size).toBe(3);
    // The same deck again replaces its own face only; a library upload replaces the library face only.
    expect(l.upsertFont(face('Calibri', 'd', { scope: 'p1' })).id).toBe(embedded.id);
    expect(l.upsertFont(face('Calibri', 'e')).id).toBe(library.id);
    expect(l.listFonts()).toHaveLength(3);
    expect(l.libraryFonts().map((f) => f.id)).toEqual([library.id]);
    expect(l.scopedFonts('p1').map((f) => f.file.hash[0])).toEqual(['d']);
  });

  it('with the switch off, clients see no scoped face (list, snapshot, deltas); the rows stay', () => {
    for (const on of [true, false]) {
      const l = lib(on);
      const seq = l.seq();
      l.upsertFont(face('Montserrat', 'a'));
      const s = l.upsertFont(face('Montserrat', 'b', { scope: 'p1' }));
      l.emit([{ kind: 'font', id: s.id, entity: s }]);
      expect(l.listFonts().length).toBe(on ? 2 : 1);
      expect(l.snapshot({ withTokens: false }).fonts.length).toBe(on ? 2 : 1);
      const d = l.changesSince(seq, { withTokens: false })!;
      expect(d.changes.find((c) => c.id === s.id)).toMatchObject(on ? { entity: s } : { deleted: true });
      expect(l.scopedFonts('p1')).toHaveLength(1);
    }
  });

  it('embeddedFontsConfig: auto follows the constant, on and off say so', () => {
    expect(embeddedFontsConfig(undefined, true).on).toBe(true);
    expect(embeddedFontsConfig(undefined, false).on).toBe(false);
    expect(embeddedFontsConfig('off', true).on).toBe(false);
    expect(embeddedFontsConfig('on', false).on).toBe(true);
  });
});

describe.skipIf(!existsSync(DEJAVU))('lifecycle of deck-embedded faces on the hub', () => {
  async function withScopedFace(h: TestHub) {
    const p = h.lib.savePresentation(song('Embedded'), { create: true });
    const file = await h.store.putBytes(new Uint8Array(readFileSync(DEJAVU)), {
      ext: 'ttf',
      mime: 'font/ttf',
      dir: 'fonts',
    });
    const f = h.lib.upsertFont({
      family: 'Ordo Embedded Test',
      weight: 400,
      style: 'normal',
      file,
      source: 'upload',
      scope: p.id,
      embed: { fsType: 0, subset: false },
    });
    return { p, f };
  }

  it('DELETE /fonts/:id refuses a scoped face (409): only its deck removes it', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    const { f } = await withScopedFace(hub);
    const c = await login(hub.url, EDIT_PIN);
    const r = await c.fetch(`/fonts/${f.id}`, { method: 'DELETE' });
    expect(r.status).toBe(409);
    expect(hub.lib.getFont(f.id)).toBeDefined();
  });

  it('deleting the presentation deletes its scoped faces and releases a file nothing else names', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    const { p, f } = await withScopedFace(hub);
    const abs = hub.store.abs(f.file.path);
    expect(existsSync(abs)).toBe(true);
    const c = await login(hub.url, EDIT_PIN);
    expect((await c.fetch(`/presentations/${p.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(hub.lib.getFont(f.id)).toBeUndefined();
    expect(existsSync(abs)).toBe(false);
  });

  it('a file shared with a library upload survives the deck’s deletion', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    const { p, f } = await withScopedFace(hub);
    hub.lib.upsertFont({
      family: 'DejaVu Sans',
      weight: 400,
      style: 'normal',
      file: f.file,
      source: 'upload',
    });
    const c = await login(hub.url, EDIT_PIN);
    expect((await c.fetch(`/presentations/${p.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(hub.lib.getFont(f.id)).toBeUndefined();
    expect(existsSync(hub.store.abs(f.file.path))).toBe(true);
  });
});

describe.skipIf(!existsSync(DEJAVU))('a copy of a presentation with embedded faces (B3)', () => {
  it('POST /presentations?copyOf=<id> gives the copy its own scoped rows on the same file', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    const p = hub.lib.savePresentation(song('Embedded'), { create: true });
    const file = await hub.store.putBytes(new Uint8Array(readFileSync(DEJAVU)), {
      ext: 'ttf',
      mime: 'font/ttf',
      dir: 'fonts',
    });
    hub.lib.upsertFont({
      family: 'Ordo Embedded Test',
      weight: 400,
      style: 'normal',
      file,
      source: 'upload',
      scope: p.id,
      embed: { fsType: 0, subset: true },
    });
    const c = await login(hub.url, EDIT_PIN);
    const copy = await c.json<{ id: string }>(`/presentations?copyOf=${p.id}`, {
      method: 'POST',
      json: { ...p, id: 'copy-1', rev: 1, title: 'Copy' },
    });
    const rows = hub.lib.scopedFonts(copy.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      family: 'Ordo Embedded Test',
      file: { hash: file.hash },
      embed: { subset: true },
    });
    // Deleting the original keeps the copy's face and its file.
    expect((await c.fetch(`/presentations/${p.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(hub.lib.scopedFonts(copy.id)).toHaveLength(1);
    expect(existsSync(hub.store.abs(file.path))).toBe(true);
    // A copy of nothing, or of a presentation without faces: nothing copied.
    const plain = await c.json<{ id: string }>('/presentations?copyOf=missing', {
      method: 'POST',
      json: { ...p, id: 'copy-2', rev: 1, title: 'Copy 2' },
    });
    expect(hub.lib.scopedFonts(plain.id)).toEqual([]);
  });
});
