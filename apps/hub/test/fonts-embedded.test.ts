import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Font } from '@ordo/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('a deck’s faces and the library’s are read without reading every deck’s rows (deepen round 2, counted)', () => {
    const l = lib(false);
    for (let i = 0; i < 10; i++) l.upsertFont(face(`Lib ${i}`, `l${i}`));
    for (let d = 0; d < 100; d++)
      for (let i = 0; i < 4; i++) l.upsertFont(face(`Deck ${i}`, `d${d}x${i}`, { scope: `p${d}` }));
    const parse = vi.spyOn(JSON, 'parse');
    try {
      // before (one table, filtered after parsing): 410 rows parsed for each of these calls
      expect(l.scopedFonts('p42')).toHaveLength(4);
      expect(parse).toHaveBeenCalledTimes(4);
      parse.mockClear();
      expect(l.libraryFonts()).toHaveLength(10);
      expect(l.listFonts()).toHaveLength(10);
      expect(parse).toHaveBeenCalledTimes(20);
    } finally {
      parse.mockRestore();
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

describe.skipIf(!existsSync(DEJAVU))('refcounts of deck-embedded files (B3 deepen)', () => {
  async function scopedFace(h: TestHub, title: string) {
    const p = h.lib.savePresentation(song(title), { create: true });
    const file = await h.store.putBytes(new Uint8Array(readFileSync(DEJAVU)), {
      ext: 'ttf',
      mime: 'font/ttf',
      dir: 'fonts',
    });
    h.lib.upsertFont({
      family: 'Ordo Embedded Test',
      weight: 400,
      style: 'normal',
      file,
      source: 'upload',
      scope: p.id,
      embed: { fsType: 0, subset: false },
    });
    return { p, file };
  }
  const rowsNaming = (h: TestHub, hash: string) =>
    h.lib.allFonts().filter((f) => f.file.hash === hash).length;

  it('original, copy and a copy of the copy: the file stays until the last of them is deleted, in any order', async () => {
    for (const order of [
      [0, 1, 2],
      [2, 1, 0],
      [1, 0, 2],
    ]) {
      hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
      const { p, file } = await scopedFace(hub, 'Original');
      const c = await login(hub.url, EDIT_PIN);
      const copy = await c.json<{ id: string }>(`/presentations?copyOf=${p.id}`, {
        method: 'POST',
        json: { ...p, id: 'copy-a', rev: 1, title: 'Copy' },
      });
      const copy2 = await c.json<{ id: string }>(`/presentations?copyOf=${copy.id}`, {
        method: 'POST',
        json: { ...p, id: 'copy-b', rev: 1, title: 'Copy of copy' },
      });
      const ids = [p.id, copy.id, copy2.id];
      expect(rowsNaming(hub, file.hash)).toBe(3);
      // One file for the three rows: copying writes no bytes.
      expect(hub.lib.getFile(file.hash)).toBeDefined();
      for (const [k, i] of order.entries()) {
        expect((await c.fetch(`/presentations/${ids[i]}`, { method: 'DELETE' })).status).toBe(204);
        expect(hub.lib.scopedFonts(ids[i]!)).toEqual([]);
        const left = 2 - k;
        expect(rowsNaming(hub, file.hash), `order ${order} after ${k + 1}`).toBe(left);
        expect(existsSync(hub.store.abs(file.path)), `order ${order} after ${k + 1}`).toBe(left > 0);
        expect(!!hub.lib.getFile(file.hash)).toBe(left > 0);
      }
      await hub.cleanup();
      hub = undefined;
    }
  });

  it('two decks that embed the same face share one file; deleting one keeps the other’s face', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    const a = await scopedFace(hub, 'Deck A');
    const b = await scopedFace(hub, 'Deck B');
    expect(b.file.hash).toBe(a.file.hash);
    const c = await login(hub.url, EDIT_PIN);
    expect((await c.fetch(`/presentations/${a.p.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(hub.lib.scopedFonts(b.p.id)).toHaveLength(1);
    expect(existsSync(hub.store.abs(b.file.path))).toBe(true);
    expect((await c.fetch(`/presentations/${b.p.id}`, { method: 'DELETE' })).status).toBe(204);
    expect(existsSync(hub.store.abs(b.file.path))).toBe(false);
  });

  it('copying twice into the same presentation never doubles its rows', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    const { p } = await scopedFace(hub, 'Original');
    expect(hub.fonts.copyScoped(p.id, 'x')).toBe(1);
    expect(hub.fonts.copyScoped(p.id, 'x')).toBe(1);
    // Slides joining a deck that has the family already leave its own face alone.
    expect(hub.fonts.copyScoped(p.id, 'x', true)).toBe(0);
    expect(hub.lib.scopedFonts('x')).toHaveLength(1);
  });

  it('a duplicate whose save fails leaves no rows of its own behind', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('on') });
    const { p, file } = await scopedFace(hub, 'Original');
    const c = await login(hub.url, EDIT_PIN);
    const keysFor = hub.prerenderKeys.keysFor.bind(hub.prerenderKeys);
    hub.prerenderKeys.keysFor = async () => {
      throw new Error('keys failed');
    };
    const r = await c.fetch(`/presentations?copyOf=${p.id}`, {
      method: 'POST',
      json: { ...p, id: 'copy-fails', rev: 1, title: 'Copy' },
    });
    expect(r.status).toBe(500);
    hub.prerenderKeys.keysFor = keysFor;
    expect(hub.lib.presentations.get('copy-fails')).toBeUndefined();
    expect(hub.lib.scopedFonts('copy-fails')).toEqual([]);
    expect(rowsNaming(hub, file.hash)).toBe(1);
  });

  it('with the switch off, copy and delete still carry and release the rows (they are the presentation’s)', async () => {
    hub = await startHub({ embeddedFonts: embeddedFontsConfig('off') });
    const { p, file } = await scopedFace(hub, 'Original');
    const c = await login(hub.url, EDIT_PIN);
    const copy = await c.json<{ id: string }>(`/presentations?copyOf=${p.id}`, {
      method: 'POST',
      json: { ...p, id: 'copy-off', rev: 1, title: 'Copy' },
    });
    expect(hub.lib.scopedFonts(copy.id)).toHaveLength(1);
    for (const id of [p.id, copy.id])
      expect((await c.fetch(`/presentations/${id}`, { method: 'DELETE' })).status).toBe(204);
    expect(rowsNaming(hub, file.hash)).toBe(0);
    expect(existsSync(hub.store.abs(file.path))).toBe(false);
  });
});

describe.skipIf(!existsSync(DEJAVU))('a rollback to 0.13.0 and back (B3 downgrade note)', () => {
  it('faces of presentations a build before 0.14 deleted are dropped at start, their files released', async () => {
    const dataDir = tempDir();
    hub = await startHub({ dataDir, embeddedFonts: embeddedFontsConfig('on') });
    const kept = hub.lib.savePresentation(song('Kept'), { create: true });
    const gone = hub.lib.savePresentation(song('Deleted by 0.13.0'), { create: true });
    const put = (b: Uint8Array) => hub!.store.putBytes(b, { ext: 'ttf', mime: 'font/ttf', dir: 'fonts' });
    const dejavu = new Uint8Array(readFileSync(DEJAVU));
    const shared = await put(dejavu);
    const own = await put(
      new Uint8Array(readFileSync('/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf')),
    );
    const row = (scope: string, file: typeof shared, family: string) =>
      hub!.lib.upsertFont({ family, weight: 400, style: 'normal', file, source: 'upload', scope });
    const keptRow = row(kept.id, shared, 'Ordo Embedded Test');
    const goneShared = row(gone.id, shared, 'Ordo Embedded Test');
    const goneOwn = row(gone.id, own, 'Ordo Embedded Mono');
    // 0.13.0 deletes a presentation and knows nothing of its faces: the rows stay behind.
    hub.lib.presentations.delete(gone.id);
    await hub.cleanup();
    hub = await startHub({ dataDir, embeddedFonts: embeddedFontsConfig('on') });
    expect(await hub.fonts.orphansDropped).toBe(2);
    expect(hub.lib.getFont(goneShared.id)).toBeUndefined();
    expect(hub.lib.getFont(goneOwn.id)).toBeUndefined();
    expect(hub.lib.getFont(keptRow.id)).toBeDefined();
    expect(existsSync(hub.store.abs(shared.path))).toBe(true);
    expect(existsSync(hub.store.abs(own.path))).toBe(false);
    // Nothing more at the next start.
    await hub.cleanup();
    hub = await startHub({ dataDir, embeddedFonts: embeddedFontsConfig('off') });
    expect(await hub.fonts.orphansDropped).toBe(0);
    expect(hub.lib.scopedFonts(kept.id)).toHaveLength(1);
  });
});
