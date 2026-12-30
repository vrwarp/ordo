import { Font, visibleFonts, FontStandIn, newId } from '@ordo/domain';
import type { AccessStore } from './access.ts';
import { type DB, writeTx, nowIso } from './db.ts';
import { gone } from './errors.ts';
import type { Change } from './library.ts';
import { validate } from './validate.ts';

/**
 * The fonts the library knows (Library's part): its own faces, those that came with a deck, and the matches that stand
 * in for families it has no face of.
 */
export class FontRows {
  private readonly db: DB;
  private readonly access: AccessStore;
  private readonly embeddedFonts: boolean;
  /** The deck of each face that came with one and was deleted since this start: its end is told where the deck goes. */
  private readonly goneFaces = new Map<string, string>();

  constructor(db: DB, access: AccessStore, embeddedFonts: boolean) {
    this.db = db;
    this.access = access;
    this.embeddedFonts = embeddedFonts;
  }

  /**
   * The faces clients see: the library's, the deck-embedded ones (`Font.scope`) while ORDO_EMBEDDED_FONTS is on, then
   * the matches (`Font.standIn`) of the families the library has no face of its own for.
   */
  listFonts(): Font[] {
    return this.withStandIns(this.embeddedFonts ? this.allFonts() : this.libraryFonts());
  }
  /**
   * The faces library text is drawn and measured with whatever the deck: the library's own, then the visible matches.
   * Never the answer to "has the library this font": that is `libraryFonts`.
   */
  drawnFonts(): Font[] {
    return this.withStandIns(this.libraryFonts());
  }
  private withStandIns(rows: Font[]): Font[] {
    const standIns = this.standInFonts();
    return standIns.length ? visibleFonts([...rows, ...standIns]) : rows;
  }
  /**
   * Every library and deck-embedded font row, the latter whatever the switch (their lifecycle); the matches are read by
   * `standInFonts`. A deck's faces live in `deck_fonts` (migration 17), out of the reach of a hub rolled back to 0.13.0.
   */
  allFonts(): Font[] {
    return (
      this.db
        .prepare(
          `SELECT json, family, weight, style FROM fonts UNION ALL
           SELECT json, family, weight, style FROM deck_fonts ORDER BY family, weight, style`,
        )
        .all() as { json: string }[]
    ).map((r) => JSON.parse(r.json) as Font);
  }
  /** The library's own faces (no deck-embedded one): bundled sync, Google maintenance, looks, the picture page. */
  libraryFonts(): Font[] {
    return (
      this.db.prepare(`SELECT json FROM fonts ORDER BY family, weight, style`).all() as { json: string }[]
    ).map((r) => JSON.parse(r.json) as Font);
  }
  /** A presentation's deck-embedded faces, whatever the switch (by index: no other deck's row is read). */
  scopedFonts(presentationId: string): Font[] {
    return (
      this.db
        .prepare(`SELECT json FROM deck_fonts WHERE presentation_id = ? ORDER BY family, weight, style`)
        .all(presentationId) as { json: string }[]
    ).map((r) => JSON.parse(r.json) as Font);
  }
  /**
   * Every row of a font match (`Font.standIn`, table `stand_in_fonts`), those hidden behind a real face too. A row whose
   * `standIn` does not parse is left out: without it the row would read as a real face of the missing family.
   */
  standInFonts(): Font[] {
    return this.standInRows().flatMap((r) => (r.font ? [r.font] : []));
  }
  /** The rows of `stand_in_fonts` as stored, `font` absent for a damaged one (the start-up sweep drops its family). */
  standInRows(): { id: string; family: string; font?: Font }[] {
    return (
      this.db
        .prepare(`SELECT id, family, json FROM stand_in_fonts ORDER BY family, weight, style, rowid`)
        .all() as { id: string; family: string; json: string }[]
    ).map(({ id, family, json }) => ({ id, family, font: standInOf(json) }));
  }
  /**
   * The ids of the matches that draw: those of the families without a real library face (`visibleFonts`). Read without
   * the rows' JSON, which holds a unicode-range per slice (a Korean match has 186 rows).
   */
  visibleStandIns(): Set<string> {
    const rows = this.db.prepare(`SELECT id, family FROM stand_in_fonts`).all() as {
      id: string;
      family: string;
    }[];
    if (!rows.length) return new Set();
    const real = this.db.prepare(`SELECT DISTINCT family FROM fonts`).all() as { family: string }[];
    const shown = visibleFonts([...real, ...rows.map((r) => ({ ...r, standIn: { family: '', weight: 0 } }))]);
    return new Set(shown.flatMap((r) => ('id' in r ? [r.id as string] : [])));
  }
  /**
   * What clients must hear besides a change of real faces or matches: the matches it hid (deleted) or brought back
   * (entities), `before` being `visibleStandIns()` ahead of the change. They go out in the change's own emit.
   */
  standInChanges(before: ReadonlySet<string>): Change[] {
    const after = this.visibleStandIns();
    const out: Change[] = [];
    for (const id of before) if (!after.has(id)) out.push({ kind: 'font', id, deleted: true });
    for (const id of after) {
      const font = before.has(id) ? undefined : this.getFont(id);
      if (font) out.push({ kind: 'font', id, entity: font });
    }
    return out;
  }
  /**
   * Store a match whole: `rows` become every row of `family` (case-insensitive), in one transaction, so a family is
   * never half there. A row of the same weight, style and unicode-range keeps its id. Returns the rows written and the
   * file hashes only the replaced rows named (the caller releases them).
   */
  replaceStandIns(
    family: string,
    rows: readonly (Omit<Font, 'id' | 'scope'> & { standIn: FontStandIn })[],
  ): { fonts: Font[]; dropped: string[] } {
    return writeTx(this.db, () => {
      const slot = (f: Pick<Font, 'weight' | 'style' | 'unicodeRange'>) =>
        `${f.weight}|${f.style}|${f.unicodeRange ?? ''}`;
      const old = this.removeStandIns(family);
      const ids = new Map(old.map((f) => [slot(f), f.id]));
      const ins = this.db.prepare(
        `INSERT INTO stand_in_fonts (id, family, weight, style, json, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      );
      const fonts = rows.map((f) => {
        const font = validate(Font, { ...f, family, id: ids.get(slot(f)) ?? newId() });
        ins.run(font.id, font.family, font.weight, font.style, JSON.stringify(font), nowIso());
        return font;
      });
      const kept = new Set(fonts.map((f) => f.file.hash));
      return { fonts, dropped: [...new Set(old.map((f) => f.file.hash))].filter((h) => !kept.has(h)) };
    });
  }
  /** Delete the match of `family` (case-insensitive), damaged rows too; the rows that were readable. */
  removeStandIns(family: string): Font[] {
    return writeTx(this.db, () => {
      const k = family.trim().toLowerCase();
      const gone = this.standInRows().filter((r) => r.family.trim().toLowerCase() === k);
      const del = this.db.prepare(`DELETE FROM stand_in_fonts WHERE id = ?`);
      for (const r of gone) del.run(r.id);
      return gone.flatMap((r) => (r.font ? [r.font] : []));
    });
  }
  getFont(id: string): Font | undefined {
    const r = (this.db.prepare(`SELECT json FROM fonts WHERE id = ?`).get(id) ??
      this.db.prepare(`SELECT json FROM deck_fonts WHERE id = ?`).get(id)) as { json: string } | undefined;
    if (r) return JSON.parse(r.json) as Font;
    const s = this.db.prepare(`SELECT json FROM stand_in_fonts WHERE id = ?`).get(id) as
      | { json: string }
      | undefined;
    return s && standInOf(s.json);
  }
  /**
   * Insert or replace the face with the same family/weight/style, unicode-range and scope: the subsets of one
   * Google family, weight and style are separate faces (design/27 §10), and a deck-embedded face (`scope`) never
   * replaces a library face or another deck's, nor the reverse (B3 fonts): a deck's faces are rows of `deck_fonts`,
   * the library's of `fonts`. A match's rows are written whole (`replaceStandIns`), never here.
   */
  upsertFont(f: Omit<Font, 'id'> & { id?: string }): Font {
    if (f.standIn) throw new Error('a match is stored with replaceStandIns');
    const range = f.unicodeRange ?? '';
    const existing = (
      f.scope
        ? this.db
            .prepare(
              `SELECT id, json FROM deck_fonts WHERE presentation_id = ? AND family = ? AND weight = ? AND style = ?`,
            )
            .all(f.scope, f.family, f.weight, f.style)
        : this.db
            .prepare(`SELECT id, json FROM fonts WHERE family = ? AND weight = ? AND style = ?`)
            .all(f.family, f.weight, f.style)
    ).find((r) => ((JSON.parse((r as { json: string }).json) as Font).unicodeRange ?? '') === range) as
      | { id: string }
      | undefined;
    const font = validate(Font, { ...f, id: existing?.id ?? f.id ?? newId() });
    if (font.scope)
      this.db
        .prepare(
          `INSERT INTO deck_fonts (id, presentation_id, family, weight, style, json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json`,
        )
        .run(font.id, font.scope, font.family, font.weight, font.style, JSON.stringify(font), nowIso());
    else
      this.db
        .prepare(
          `INSERT INTO fonts (id, family, weight, style, json, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json`,
        )
        .run(font.id, font.family, font.weight, font.style, JSON.stringify(font), nowIso());
    return font;
  }
  deleteFont(id: string): Font | undefined {
    const f = this.getFont(id);
    if (f?.scope && this.access.on) {
      if (this.goneFaces.size >= GONE_FACES_KEPT) this.goneFaces.delete(this.goneFaces.keys().next().value!);
      this.goneFaces.set(id, f.scope);
    }
    const table = f?.standIn ? 'stand_in_fonts' : f?.scope ? 'deck_fonts' : 'fonts';
    if (f) this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    return f;
  }

  /** The deck a face came with that was deleted since this start. */
  deckOfGone(id: string): string | undefined {
    return this.goneFaces.get(id);
  }

  /**
   * Whether a theme or a stored presentation names this font family in a text style (`"fontFamily":"…"` in
   * its JSON, case-insensitive): one indexed-free scan per table, for the few CJK fallback families only.
   */
  namesFontFamily(family: string): boolean {
    const like = `%"fontFamily":${JSON.stringify(family).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const named = ['themes', 'presentations'].some(
      (table) =>
        this.db.prepare(`SELECT 1 FROM ${table} WHERE json LIKE ? ESCAPE '\\' LIMIT 1`).get(like) !==
        undefined,
    );
    if (named) this.toldNamed.add(family.trim().toLowerCase());
    else this.toldNamed.delete(family.trim().toLowerCase());
    return named;
  }

  /** The families `namesFontFamily` last answered yes for: the outputs' font lists have them (lower case). */
  private toldNamed = new Set<string>();

  /**
   * A running output has the match of a family only once something stored names it (`outputFonts`), and refetches its
   * list on a font change only. So the change that stores the first presentation or theme naming a visible match's family
   * brings one of the match's rows along. Reads nothing stored but the match's families, and the saved entity's own text
   * only while a match is there that no output has been told of.
   */
  matchesNamedBy(changes: readonly Change[]): Change[] {
    const saved = changes.filter((c) => (c.kind === 'presentation' || c.kind === 'theme') && c.entity);
    if (!saved.length) return [];
    const families = (
      this.db.prepare(`SELECT DISTINCT family FROM stand_in_fonts`).all() as { family: string }[]
    ).filter((r) => !this.toldNamed.has(r.family.trim().toLowerCase()));
    if (!families.length) return [];
    const text = saved.map((c) => JSON.stringify(c.entity).toLowerCase()).join('\n');
    const out: Change[] = [];
    let visible: Set<string> | undefined;
    for (const { family } of families) {
      if (!text.includes(`"fontfamily":${JSON.stringify(family.trim()).toLowerCase()}`)) continue;
      visible ??= this.visibleStandIns();
      const rows = this.db.prepare(`SELECT id FROM stand_in_fonts WHERE family = ?`).all(family) as {
        id: string;
      }[];
      const id = rows.find((r) => visible!.has(r.id))?.id;
      const entity = id === undefined ? undefined : this.getFont(id);
      if (!entity) continue;
      this.toldNamed.add(family.trim().toLowerCase());
      out.push({ kind: 'font', id: entity.id, entity });
    }
    return out;
  }
}

/** A stored row of a match, or undefined when its JSON or its `standIn` is damaged. */
function standInOf(json: string): Font | undefined {
  try {
    const f = JSON.parse(json) as Font;
    return FontStandIn.safeParse(f.standIn).success ? f : undefined;
  } catch {
    return undefined;
  }
}

const GONE_FACES_KEPT = 5000;
