// A hub rolled back to 0.13.0 on a 0.14.0 data folder (B3 embedded fonts, deepen round 2 item D2-2): the deck's
// embedded faces must be neither overwritten by a 0.13.0 library upload nor offered to the user for deletion, nor
// used as library faces by 0.13.0. The statements below are 0.13.0's own, copied verbatim from the 0.13.0 release
// (apps/hub/src/library.ts listFonts/getFont/upsertFont/deleteFont/fileReferenced, apps/hub/src/fonts/service.ts
// remove), run on the database a 0.14.0 hub wrote.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Font } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { embeddedFontsConfig } from '../src/config.ts';
import { type DB, MIGRATIONS, migrate, openDb } from '../src/db.ts';
import { Library } from '../src/library.ts';
import { song, startHub, type TestHub, tempDir } from './helpers.ts';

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

/** 0.13.0's font statements (the release's library.ts and fonts/service.ts), verbatim but for the plumbing. */
const v013 = {
  listFonts: (db: DB): Font[] =>
    (db.prepare(`SELECT json FROM fonts ORDER BY family, weight, style`).all() as { json: string }[]).map(
      (r) => JSON.parse(r.json) as Font,
    ),
  getFont: (db: DB, id: string): Font | undefined => {
    const r = db.prepare(`SELECT json FROM fonts WHERE id = ?`).get(id) as { json: string } | undefined;
    return r ? (JSON.parse(r.json) as Font) : undefined;
  },
  upsertFont: (db: DB, f: Omit<Font, 'id'>, newId: string): Font => {
    const range = f.unicodeRange ?? '';
    const existing = (
      db
        .prepare(`SELECT id, json FROM fonts WHERE family = ? AND weight = ? AND style = ?`)
        .all(f.family, f.weight, f.style) as { id: string; json: string }[]
    ).find((r) => ((JSON.parse(r.json) as Font).unicodeRange ?? '') === range);
    // 0.13.0's zod Font strips the fields it does not know
    const { scope: _s, embed: _e, ...known } = f;
    const font = { ...known, id: existing?.id ?? newId } as Font;
    db.prepare(
      `INSERT INTO fonts (id, family, weight, style, json, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json`,
    ).run(font.id, font.family, font.weight, font.style, JSON.stringify(font), '2026-12-16T00:00:00Z');
    return font;
  },
  /** `FontService.remove`: refuses a bundled face, else deletes the row (404 when there is none). */
  remove: (db: DB, id: string): Font | undefined => {
    const f = v013.getFont(db, id);
    if (f?.source === 'bundled') throw new Error('409');
    if (f) db.prepare(`DELETE FROM fonts WHERE id = ?`).run(id);
    return f;
  },
  fileReferenced: (db: DB, hash: string): boolean => {
    const like = `%"${hash}"%`;
    return !!(
      db.prepare(`SELECT 1 FROM media WHERE json LIKE ? LIMIT 1`).get(like) ||
      db.prepare(`SELECT 1 FROM fonts WHERE json LIKE ? LIMIT 1`).get(like) ||
      db.prepare(`SELECT 1 FROM presentations WHERE json LIKE ? LIMIT 1`).get(like)
    );
  },
};

describe('a rollback to 0.13.0 leaves deck-embedded faces alone (D2-2)', () => {
  it('0.13.0 neither lists, replaces nor deletes a scoped face; 0.14.0 finds it as it was', () => {
    const file = join(tempDir(), 'l.db');
    const l = new Library(openDb(file), { timeZone: 'UTC', embeddedFonts: true });
    const library = l.fonts.upsertFont(face('Calibri', 'a'));
    const scoped = l.fonts.upsertFont(
      face('Calibri', 'b', { scope: 'p1', embed: { fsType: 8, subset: true } }),
    );
    const db = l.db;

    // 0.13.0 lists only the library face: the Fonts tab cannot offer the deck's face, no other deck draws with it
    expect(v013.listFonts(db).map((f) => f.id)).toEqual([library.id]);
    // its upload of the family replaces its own library face, never the deck's
    expect(v013.upsertFont(db, face('Calibri', 'c'), 'new-1').id).toBe(library.id);
    // with no library face of that family left, an upload makes a new row
    v013.remove(db, library.id);
    expect(v013.upsertFont(db, face('Calibri', 'd'), 'new-2').id).toBe('new-2');
    // a delete of the deck's face by id (a stale tab, the API) finds nothing (404)
    expect(v013.remove(db, scoped.id)).toBeUndefined();

    // back on 0.14.0: the deck's row is untouched
    const again = new Library(db, { timeZone: 'UTC', embeddedFonts: true });
    expect(again.fonts.scopedFonts('p1')).toEqual([scoped]);
    expect(again.fonts.libraryFonts().map((f) => f.file.hash[0])).toEqual(['d']);
  });

  it('a 0.13.0 build opens the folder after the migration and runs its own statements without error', () => {
    const file = join(tempDir(), 'm.db');
    const l = new Library(openDb(file), { timeZone: 'UTC', embeddedFonts: true });
    l.fonts.upsertFont(face('Montserrat', 'b', { scope: 'p1' }));
    const db = l.db;
    // a 0.13.0 build applies its own list (all already applied) and starts
    expect(
      migrate(
        db,
        MIGRATIONS.filter((m) => m.version <= 16),
      ),
    ).toBe(MIGRATIONS.at(-1)!.version);
    expect(v013.listFonts(db)).toEqual([]);
  });

  it('rows of a 0.14.0 draft build in the library table move to the deck table at the migration', () => {
    const file = join(tempDir(), 'd.db');
    const db = openDb(file);
    // what the draft wrote: a scoped row in `fonts`
    const draft = { ...face('Calibri', 'b', { scope: 'p1' }), id: 'draft-1' } as Font;
    db.prepare(`DELETE FROM fonts`).run();
    db.prepare(
      `INSERT INTO fonts (id, family, weight, style, json, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(draft.id, draft.family, draft.weight, draft.style, JSON.stringify(draft), 'x');
    db.pragma('user_version = 0');
    migrate(db);
    // re-running every migration is a no-op (they are idempotent)
    for (const m of MIGRATIONS) {
      db.exec(m.sql);
      m.after?.(db);
    }
    expect(v013.listFonts(db)).toEqual([]);
    const l = new Library(db, { timeZone: 'UTC', embeddedFonts: true });
    expect(l.fonts.scopedFonts('p1')).toEqual([draft]);
    expect(l.fonts.getFont('draft-1')).toEqual(draft);
  });
});

describe.skipIf(!existsSync(DEJAVU))('the face file after a rollback (D2-2)', () => {
  it('a scoped face whose file a 0.13.0 build released is dropped at the next start, the deck drawn as before it', async () => {
    const dataDir = tempDir();
    hub = await startHub({ dataDir, embeddedFonts: embeddedFontsConfig('on') });
    const p = hub.lib.savePresentation(song('Embedded'), { create: true });
    const file = await hub.store.putBytes(new Uint8Array(readFileSync(DEJAVU)), {
      ext: 'ttf',
      mime: 'font/ttf',
      dir: 'fonts',
    });
    const row = hub.lib.fonts.upsertFont({ ...face('Ordo Embedded Test', 'x'), file, scope: p.id });
    // 0.14.0 names the file for the deck's face: a library delete of the same bytes keeps it
    expect(hub.lib.files.fileReferenced(file.hash)).toBe(true);
    // what 0.13.0's release would do to the file if it found it unnamed
    hub.lib.files.deleteFileRow(file.hash);
    await hub.cleanup();
    hub = await startHub({ dataDir, embeddedFonts: embeddedFontsConfig('on') });
    expect(await hub.fonts.orphansDropped).toBe(1);
    expect(hub.lib.fonts.getFont(row.id)).toBeUndefined();
  });
});

/** A match's rows on the given files (one letter each), as the job commits them. */
const matchRows = (family: string, hashes: string[]) =>
  hashes.map((h, i) => ({
    ...face(family, h, { source: 'google' }),
    weight: 400 + 100 * i,
    standIn: { family: 'Poppins', weight: 800 },
  }));

describe('a rollback to 0.13.0 leaves the font matches alone (migration 18)', () => {
  it('0.13.0 neither lists, replaces nor deletes a match; this build finds it as it was', () => {
    const file = join(tempDir(), 's.db');
    const l = new Library(openDb(file), { timeZone: 'UTC', embeddedFonts: true });
    const { fonts } = l.fonts.replaceStandIns('Avenir', matchRows('Avenir', ['a', 'b']));
    const db = l.db;
    expect(
      migrate(
        db,
        MIGRATIONS.filter((m) => m.version <= 16),
      ),
    ).toBe(MIGRATIONS.at(-1)!.version);
    expect(v013.listFonts(db)).toEqual([]);
    expect(v013.remove(db, fonts[0]!.id)).toBeUndefined();
    // its upload of the real font is a row of its own, which hides the match here
    const real = v013.upsertFont(db, face('Avenir', 'c'), 'real-1');
    const again = new Library(db, { timeZone: 'UTC', embeddedFonts: true });
    expect(again.fonts.standInFonts()).toEqual(fonts);
    expect(again.fonts.listFonts()).toEqual([real]);
    v013.remove(db, real.id);
    expect(again.fonts.listFonts()).toEqual(fonts);
    // re-running every migration keeps them (they are idempotent)
    for (const m of MIGRATIONS) {
      db.exec(m.sql);
      m.after?.(db);
    }
    expect(again.fonts.standInFonts()).toEqual(fonts);
  });

  it('a match whose shared file 0.13.0 released is dropped whole at the next start, the others stay', async () => {
    const dataDir = tempDir();
    hub = await startHub({ dataDir });
    const put = (text: string) =>
      hub!.store.putBytes(new TextEncoder().encode(text), { ext: 'woff2', mime: 'font/woff2', dir: 'fonts' });
    const [jost, poppins, geom] = [await put('jost'), await put('poppins'), await put('geom')];
    const real = hub.lib.fonts.upsertFont({ ...face('Poppins', 'x', { source: 'google' }), file: poppins });
    const on = (family: string, files: Font['file'][]) =>
      hub!.lib.fonts.replaceStandIns(
        family,
        matchRows(family, ['x', 'y'].slice(0, files.length)).map((r, i) => ({ ...r, file: files[i]! })),
      ).fonts;
    on('Futura', [jost, poppins]);
    const avenir = on('Avenir', [geom]);
    // 0.13.0 deletes the real Poppins: its own check finds the file unnamed and releases it; this build's does not
    v013.remove(hub.db, real.id);
    expect(v013.fileReferenced(hub.db, poppins.hash)).toBe(false);
    expect(hub.lib.files.fileReferenced(poppins.hash)).toBe(true);
    expect(hub.lib.files.namedBesidePictures(poppins.hash)).toBe(true);
    hub.lib.files.deleteFileRow(poppins.hash);
    await hub.cleanup();
    hub = await startHub({ dataDir });
    expect(hub.fonts.matchesDropped).toBe(1);
    expect(hub.lib.fonts.standInRows().map((r) => r.id)).toEqual(avenir.map((f) => f.id));
    expect(hub.lib.fonts.listFonts()).toEqual(avenir);
  });
});
