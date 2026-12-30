import { type LiveState, type ResolvedPlaylist, type Cue, expandCues, type LiveEvent } from '@ordo/domain';
import { ADVANCE_ID } from '@ordo/live-core';
import { isLiveStateShape, checkInvariants, initialState, isLiveEventShape, reduce } from '@ordo/live-state';
import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import { copyJson } from './copybytes.ts';
import { type DB, LIVE_RESOLVED_SQL, LIVE_CUES_SQL } from './db.ts';
import type { PreparedCues } from './goliveprep.ts';

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const JOURNAL_KEEP = 5000;
/**
 * Run `fn` after the loop has polled for I/O once more (two `setImmediate` hops): a callback of the check phase runs
 * before the next poll, so bytes that reached a socket while the caller held the loop (a GO pressed during a take-over's
 * apply) would be read only after `fn`; with the second hop they are read first, and applied, before it runs.
 */
const afterPoll = (fn: () => void): void => {
  setImmediate(() => setImmediate(fn));
};
/** A copy's id: the SHA-256 of its bytes, hex. */
const RESOLVED_ID = /^[0-9a-f]{64}$/;
/**
 * What the by-name forms look like (see `snapshotText` and `journal`): the ids are at fixed places, never parsed for.
 * A snapshot ends `...,"cuesId":"<64 hex>","resolvedId":"<64 hex>"}`: the cue list and the copy it names.
 */
const SNAPSHOT_TAIL = ',"resolvedId":"';
const CUES_KEY = ',"cuesId":"';
const JOURNAL_GOLIVE_HEAD = '{"k":"goLive","resolvedId":"';
/** From the end of a by-name snapshot: the copy's id is the 66 characters before the end less its closing `"}`. */
const RID_FROM_END = 64 + 2;
/** The cue list's id: before the closing quote, SNAPSHOT_TAIL and the copy's id (`"` + tail + id + `"}`). */
const CID_FROM_END = 1 + SNAPSHOT_TAIL.length + RID_FROM_END + 64;
/** Snapshots kept besides the current one; restore falls back through them (design/25). */
export const SNAPSHOTS_PREV_KEEP = 2;

/** Why a stored state cannot be trusted, or undefined when it can. */
export function unsound(x: unknown): string | undefined {
  if (!isLiveStateShape(x)) return 'malformed state';
  const v = checkInvariants(x);
  return v.length ? v.slice(0, 3).join('; ') : undefined;
}

/** A copy of a service, or its cue list, with its bytes and the SHA-256 (hex) that names it. */
export type CopyBytes = { id: string; json: Uint8Array };
export type Restored = { state: LiveState; warnings: string[] };

/**
 * What the live service keeps in the database (LiveService's part): the snapshots, the journal, and the rows of the
 * copy and the cue list they name (live-by-ref, design/29 §2.3 M2). It holds their bytes, so each is serialised once.
 */
export class LiveRows {
  /**
   * The bytes of `state.resolved` and their SHA-256 (live-by-ref): the prepared bytes of the goLive that applied
   * it, or one serialisation of a copy that came without bytes (`resolvedCopy`). `object` is the copy they
   * were made from: they are used only while `state.resolved` is that object.
   */
  copy?: { id: string; json: Uint8Array; object: ResolvedPlaylist };
  /**
   * The cue list's JSON and its row, kept while `state.cues` is the same array (the reducer builds it once, at the
   * goLive): the text and the bytes are each made when first asked for (a restore that read the row has the bytes and
   * no text, a socket's state wants the text, the snapshot wants the bytes and their SHA-256).
   */
  private cueCache?: { cues: Cue[]; json?: string; row?: { id: string; json: Buffer } };
  /** Cue rows a restore found torn or missing: the next snapshot of that cue list writes the row again. */
  private badCueIds = new Set<string>();
  /** Ids whose second row is wanted in a transaction of its own right after the one that wrote the first. */
  private secondRowDue = new Set<string>();
  private readonly db: DB;
  private readonly log: Logger;
  /** Snapshots and journal rows name the copy instead of holding it (ORDO_LIVE_BYREF). */
  private readonly byRef: boolean;
  /** The state in memory. */
  private readonly state: () => LiveState;

  constructor(db: DB, log: Logger, byRef: boolean, state: () => LiveState) {
    this.db = db;
    this.log = log;
    this.byRef = byRef;
    this.state = state;
    // The table of the copies is the live service's own (see LIVE_RESOLVED_SQL): there on any database it runs on.
    db.exec(LIVE_RESOLVED_SQL);
    db.exec(LIVE_CUES_SQL);
  }

  /**
   * Load the newest valid snapshot and replay the journal after it (design/25). A snapshot that does not
   * parse, has the wrong shape or breaks an invariant is skipped for the next older one (the current plus
   * SNAPSHOTS_PREV_KEEP are kept); a journal row that does not parse or does not apply ends the replay with a
   * warning. Never throws: with nothing usable the service starts idle.
   */
  restore(): Restored {
    const warnings: string[] = [];
    const candidates: { seq: number; json: string; where: string }[] = [];
    try {
      const cur = this.db.prepare(`SELECT seq, json FROM live_snapshot WHERE id = 1`).get() as
        | { seq: number; json: string }
        | undefined;
      if (cur) candidates.push({ ...cur, where: 'current snapshot' });
      const prev = this.db
        .prepare(`SELECT seq, json FROM live_snapshot_prev ORDER BY rowid DESC LIMIT ?`)
        .all(SNAPSHOTS_PREV_KEEP) as { seq: number; json: string }[];
      for (const [i, p] of prev.entries()) candidates.push({ ...p, where: `previous snapshot ${i + 1}` });
    } catch (e) {
      warnings.push(`snapshot tables unreadable: ${(e as Error).message}`);
    }
    let s: LiveState | undefined;
    let from = 'empty';
    let restoredCopy: { id: string; json: Uint8Array; object: ResolvedPlaylist } | undefined;
    let restoredCues: { id: string; json: Buffer; object: Cue[] } | undefined;
    for (const c of candidates) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(c.json);
      } catch {
        warnings.push(`${c.where} (seq ${c.seq}) is not valid JSON`);
        continue;
      }
      // A snapshot written by name holds the copy's id, not the copy: join it from the rows (both forms are read).
      let named: { id: string; json: Uint8Array; object: ResolvedPlaylist } | undefined;
      let cuesRow: { id: string; json: Buffer; object: Cue[] } | undefined;
      if (isRecord(parsed) && typeof parsed.resolvedId === 'string' && !('resolved' in parsed)) {
        const id = parsed.resolvedId;
        delete parsed.resolvedId;
        named = this.readCopy(id, warnings);
        if (!named) {
          warnings.push(`${c.where} (seq ${c.seq}) names a copy that cannot be read`);
          continue;
        }
        parsed.resolved = named.object;
        // The cue list is in the snapshot (the first by-name form) or named by it (its own row, verified like the copy).
        // A row that cannot be read does not lose the service: the cue list is what the goLive's reducer built from
        // the copy, so it is built from the copy again (a warning; the next snapshot writes the row).
        if (typeof parsed.cuesId === 'string' && !('cues' in parsed)) {
          const cid = parsed.cuesId;
          delete parsed.cuesId;
          cuesRow = this.readCues(cid, warnings);
          if (cuesRow) parsed.cues = cuesRow.object;
          else {
            warnings.push(
              `${c.where} (seq ${c.seq}): the cue list ${String(cid).slice(0, 12)} cannot be read; built from the copy`,
            );
            this.badCueIds.add(cid);
            try {
              parsed.cues = expandCues(named.object);
            } catch (e) {
              warnings.push(
                `${c.where} (seq ${c.seq}): the cue list cannot be built (${(e as Error).message})`,
              );
              continue;
            }
          }
        }
      }
      const why = unsound(parsed);
      if (why) {
        warnings.push(`${c.where} (seq ${c.seq}) failed validation: ${why}`);
        continue;
      }
      s = parsed as LiveState;
      restoredCopy = named;
      restoredCues = cuesRow;
      from = c.where;
      break;
    }
    if (!s) s = initialState();
    let replayed = 0;
    try {
      const rows = this.db
        .prepare(`SELECT seq, kind, event_json FROM live_journal WHERE seq > ? ORDER BY seq`)
        .all(s.seq) as { seq: number; kind: string; event_json: string }[];
      for (const r of rows) {
        if (r.kind !== 'event' || r.seq !== s.seq + 1) break;
        let ev: unknown;
        try {
          ev = JSON.parse(r.event_json);
        } catch {
          warnings.push(`journal row ${r.seq} is not valid JSON; replay stopped`);
          break;
        }
        let rowCopy: { id: string; json: Uint8Array; object: ResolvedPlaylist } | undefined;
        const kept =
          isRecord(ev) && ev.keep === true && typeof ev.at === 'number'
            ? { at: ev.at, ...(typeof ev.aside === 'string' ? { aside: ev.aside } : {}) }
            : undefined;
        if (isRecord(ev) && ev.k === 'goLive' && typeof ev.resolvedId === 'string' && !('resolved' in ev)) {
          rowCopy = this.readCopy(ev.resolvedId, warnings);
          if (!rowCopy) {
            warnings.push(`journal row ${r.seq} names a copy that cannot be read; replay stopped`);
            break;
          }
          ev = { k: 'goLive', resolved: rowCopy.object, ...(kept ? { keep: true, ...kept } : {}) };
        }
        if (!isLiveEventShape(ev)) {
          warnings.push(`journal row ${r.seq} is not a live event; replay stopped`);
          break;
        }
        let next: LiveState;
        try {
          next = reduce(s, ev);
        } catch (e) {
          warnings.push(`journal row ${r.seq} does not apply (${(e as Error).message}); replay stopped`);
          break;
        }
        const why = unsound(next);
        if (why) {
          warnings.push(`journal row ${r.seq} leads to an unsound state (${why}); replay stopped`);
          break;
        }
        s = next;
        if (ev.k === 'goLive') restoredCopy = kept ? undefined : rowCopy;
        else if (ev.k === 'endService') restoredCopy = undefined;
        if (ev.k === 'goLive' || ev.k === 'endService') restoredCues = undefined;
        replayed++;
      }
    } catch (e) {
      warnings.push(`journal unreadable: ${(e as Error).message}`);
    }
    // The verified bytes of the joined copy are kept: the first state sent after a restart serialises nothing.
    this.copy = restoredCopy && restoredCopy.object === s.resolved ? restoredCopy : undefined;
    // ... and so are the cue list's: the first snapshot after a restart encodes and hashes nothing.
    this.cueCache =
      restoredCues && restoredCues.object === s.cues
        ? { cues: s.cues, row: { id: restoredCues.id, json: restoredCues.json } }
        : undefined;
    for (const w of warnings) this.log.warn({ warning: w }, 'live restore');
    if (candidates.length || replayed)
      this.log.info({ seq: s.seq, mode: s.mode, replayed, from }, 'live state restored');
    return { state: s, warnings };
  }

  /** A goLive was applied, or the service ended: the bytes it was prepared with (if any) are its copy's and cue list's. */
  took(prepared: (CopyBytes & { cues?: PreparedCues }) | undefined): void {
    const { resolved, cues } = this.state();
    this.copy = prepared && resolved ? { id: prepared.id, json: prepared.json, object: resolved } : undefined;
    // d/svc 10a (`CUES_IN_WORKER_ON`): the worker's cue bytes and hash become this cue list's cache (its JSON and its
    // row), so the next snapshot serialises and hashes nothing; a count that differs from the reducer's is not used.
    const pc = prepared?.cues;
    if (pc && pc.count === cues.length) {
      const json = Buffer.from(pc.json.buffer, pc.json.byteOffset, pc.json.byteLength);
      this.cueCache = { cues, row: { id: pc.id, json } };
    }
  }

  /** One row of the journal. A goLive given with its `copy` is written by name. */
  journal(seq: number, at: number, id: string | undefined, event: LiveEvent, copy?: CopyBytes): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO live_journal (seq, at, cmd_id, kind, event_json) VALUES (?, ?, ?, 'event', ?)`,
      )
      .run(
        seq,
        at,
        id ?? null,
        copy
          ? `${JOURNAL_GOLIVE_HEAD}${copy.id}"${event.k === 'goLive' ? keepsJson(event) : ''}}`
          : JSON.stringify(event),
      );
    if (seq % 500 === 0) this.db.prepare(`DELETE FROM live_journal WHERE seq < ?`).run(seq - JOURNAL_KEEP);
  }

  /** The snapshot's write, in a transaction of its own (a savepoint inside another): throws when it cannot be made. */
  write(): void {
    this.db.transaction(() => {
      const text = this.snapshotText();
      const cur = this.db.prepare(`SELECT seq FROM live_snapshot WHERE id = 1`).get() as
        | { seq: number }
        | undefined;
      const rotated = !!cur && cur.seq !== this.state().seq;
      if (cur && cur.seq !== this.state().seq) {
        this.db
          .prepare(
            `INSERT INTO live_snapshot_prev (seq, json, saved_at) SELECT seq, json, saved_at FROM live_snapshot WHERE id = 1`,
          )
          .run();
        this.db
          .prepare(
            `DELETE FROM live_snapshot_prev WHERE rowid NOT IN (SELECT rowid FROM live_snapshot_prev ORDER BY rowid DESC LIMIT ?)`,
          )
          .run(SNAPSHOTS_PREV_KEEP);
      }
      this.db
        .prepare(`INSERT OR REPLACE INTO live_snapshot (id, seq, json, saved_at) VALUES (1, ?, ?, ?)`)
        .run(this.state().seq, text, Date.now());
      if (rotated || this.byRef) this.collect();
    })();
  }

  /**
   * The snapshot's text. A live state with a copy is written by name when ORDO_LIVE_BYREF is on: the state without
   * its copy and its cue list (small: it does not grow with the service), then the cue list's id and the copy's id
   * LAST, at fixed places, so `resolvedIdsInUse` reads them from the row without parsing it. The copy's two rows
   * and the cue list's row are written first if they are not there (a state restored whole is named here, once; a
   * periodic snapshot finds all of them and writes none). An idle state, or any state with the switch off, is
   * written whole as before this existed.
   */
  private snapshotText(): string {
    const s = this.state();
    if (!this.byRef || s.mode !== 'live' || !s.resolved) return JSON.stringify(s);
    const c = this.resolvedCopy()!;
    this.writeRows(c, true);
    const cuesId = this.writeCues(s.cues);
    const { resolved: _r, cues: _c, ...rest } = s;
    const head = JSON.stringify(rest);
    return `${head.slice(0, -1)}${CUES_KEY}${cuesId}"${SNAPSHOT_TAIL}${c.id}"}`;
  }

  /**
   * The cue list's row: written once per cue list (the SHA-256 of its bytes names it), never again while it is
   * there; a row a restore found torn is written over. Returns the id the snapshot names.
   */
  private writeCues(cues: Cue[]): string {
    const row = this.cuesRow(cues);
    const have = this.db.prepare(`SELECT 1 AS x FROM live_cues WHERE cues_id = ?`).get(row.id);
    if (!have || this.badCueIds.has(row.id)) {
      this.db
        .prepare(`INSERT OR REPLACE INTO live_cues (cues_id, bytes, json, saved_at) VALUES (?, ?, ?, ?)`)
        .run(row.id, row.json.length, row.json, Date.now());
      this.badCueIds.delete(row.id);
    }
    return row.id;
  }

  /**
   * The cue list named `id`, from its row when the SHA-256 of the row's bytes is the id and its length is `bytes`
   * and it parses as a list. Undefined (with a warning): no row, a torn row, or not a list.
   */
  private readCues(id: string, warnings: string[]): { id: string; json: Buffer; object: Cue[] } | undefined {
    if (!RESOLVED_ID.test(id)) {
      warnings.push(`a cue list is named by something that is not an id`);
      return undefined;
    }
    let row: { bytes: number; json: Buffer } | undefined;
    try {
      row = this.db.prepare(`SELECT bytes, json FROM live_cues WHERE cues_id = ?`).get(id) as
        | { bytes: number; json: Buffer }
        | undefined;
    } catch (e) {
      warnings.push(`cue list ${id.slice(0, 12)} is unreadable: ${(e as Error).message}`);
      return undefined;
    }
    if (!row) {
      warnings.push(`cue list ${id.slice(0, 12)} is missing`);
      return undefined;
    }
    if (row.json.length !== row.bytes || createHash('sha256').update(row.json).digest('hex') !== id) {
      warnings.push(`cue list ${id.slice(0, 12)} failed its hash`);
      return undefined;
    }
    try {
      const object = JSON.parse(row.json.toString('utf8')) as unknown;
      if (!Array.isArray(object)) {
        warnings.push(`cue list ${id.slice(0, 12)} is not a list`);
        return undefined;
      }
      return { id, json: row.json, object: object as Cue[] };
    } catch {
      warnings.push(`cue list ${id.slice(0, 12)} is not valid JSON`);
      return undefined;
    }
  }

  /**
   * The copy's two rows (copy 0 and 1, the same bytes): written if either is missing; never rewritten. With
   * `deferSecond` the second goes in a transaction of its own after the loop has polled once more (`afterPoll`): a goLive's
   * apply holds the live loop for one 20 MiB write instead of two (design/29 M2: 213 ms against 385 ms for the whole
   * apply at 20 MiB, measured; the keys already queued are applied in the microtask that follows the apply, those that
   * reached a socket during it are read by the poll that comes before the second write: `afterPoll`). The snapshot that
   * names the id is written once copy 0 is there; a crash between the two writes leaves one verified copy, and the next
   * snapshot writes the other.
   */
  writeRows(c: { id: string; json: Uint8Array }, deferSecond = false): void {
    const have = this.db.prepare(`SELECT copy FROM live_resolved WHERE resolved_id = ?`).all(c.id) as {
      copy: number;
    }[];
    const missing = [0, 1].filter((copy) => !have.some((h) => h.copy === copy));
    if (!missing.length) return;
    const bytes = Buffer.from(c.json.buffer, c.json.byteOffset, c.json.byteLength);
    const put = this.db.prepare(
      `INSERT OR IGNORE INTO live_resolved (resolved_id, copy, bytes, json, saved_at) VALUES (?, ?, ?, ?, ?)`,
    );
    for (const copy of missing) {
      if (copy === 1 && deferSecond && missing.includes(0)) continue;
      if (copy === 1 && deferSecond) {
        // copy 0 is there: the second follows in a turn of its own (once per id)
        if (!this.secondRowDue.has(c.id)) {
          this.secondRowDue.add(c.id);
          afterPoll(() => {
            this.secondRowDue.delete(c.id);
            // only for the service still running (an ended one's rows are the collection's)
            if (this.copy?.id !== c.id) return;
            try {
              this.db.transaction(() => this.writeRows(c))();
            } catch (e) {
              this.log.warn({ err: (e as Error).message }, 'could not write the second copy of the service');
            }
          });
        }
        continue;
      }
      put.run(c.id, copy, bytes.length, bytes, Date.now());
    }
    // both missing and deferring: copy 0 is written now, copy 1 is scheduled by the call below
    if (deferSecond && missing.includes(0) && missing.includes(1)) this.writeRows(c, true);
  }

  /**
   * The copy named `id`, from the first of its two rows whose SHA-256 is the id and whose length is its `bytes`
   * (a torn or flipped row is a warning, the other is tried). Undefined: neither can be read.
   */
  private readCopy(
    id: string,
    warnings: string[],
  ): { id: string; json: Uint8Array; object: ResolvedPlaylist } | undefined {
    if (!RESOLVED_ID.test(id)) {
      warnings.push(`a copy is named by something that is not an id`);
      return undefined;
    }
    for (const copy of [0, 1]) {
      let row: { bytes: number; json: Buffer } | undefined;
      try {
        row = this.db
          .prepare(`SELECT bytes, json FROM live_resolved WHERE resolved_id = ? AND copy = ?`)
          .get(id, copy) as { bytes: number; json: Buffer } | undefined;
      } catch (e) {
        warnings.push(`copy ${copy} of ${id.slice(0, 12)} is unreadable: ${(e as Error).message}`);
        continue;
      }
      if (!row) {
        warnings.push(`copy ${copy} of ${id.slice(0, 12)} is missing`);
        continue;
      }
      if (row.json.length !== row.bytes || createHash('sha256').update(row.json).digest('hex') !== id) {
        warnings.push(`copy ${copy} of ${id.slice(0, 12)} failed its hash`);
        continue;
      }
      try {
        return { id, json: row.json, object: JSON.parse(row.json.toString('utf8')) as ResolvedPlaylist };
      } catch {
        warnings.push(`copy ${copy} of ${id.slice(0, 12)} is not valid JSON`);
      }
    }
    return undefined;
  }

  /** A copy read from the rows and verified against its id (the hub's hand-back by name builds on it). */
  readResolved(id: string): Uint8Array | undefined {
    return this.readCopy(id, [])?.json;
  }

  /**
   * The ids a restore may need: the in-memory service's, those the retained snapshots name (the current and the
   * previous ones), and those a goLive journal row newer than the oldest retained snapshot names (a restore from
   * a retained snapshot replays it).
   */
  resolvedIdsInUse(): Set<string> {
    return this.idsInUse().copies;
  }

  /** The copies' ids (`resolvedIdsInUse`) and the cue lists' ids a restore or the running service may need. */
  private idsInUse(): { copies: Set<string>; cues: Set<string> } {
    const used = new Set<string>();
    const cueIds = new Set<string>();
    if (this.state().mode === 'live' && this.copy?.object === this.state().resolved && this.copy)
      used.add(this.copy.id);
    if (this.state().mode === 'live' && this.cueCache?.cues === this.state().cues && this.cueCache.row)
      cueIds.add(this.cueCache.row.id);
    let oldest = Infinity;
    try {
      // The ids are the last characters of a by-name snapshot, after their keys: read as bytes, no parse (a whole
      // snapshot of the older form is not read at all, and costs the CASE one comparison).
      const rows = this.db
        .prepare(
          `SELECT seq,
                CASE WHEN CAST(substr(CAST(json AS BLOB), -${SNAPSHOT_TAIL.length + RID_FROM_END}, ${SNAPSHOT_TAIL.length}) AS TEXT) = ?
                THEN CAST(substr(CAST(json AS BLOB), -${RID_FROM_END}, 64) AS TEXT) END AS rid,
                CASE WHEN CAST(substr(CAST(json AS BLOB), -${CID_FROM_END + CUES_KEY.length}, ${CUES_KEY.length}) AS TEXT) = ?
                THEN CAST(substr(CAST(json AS BLOB), -${CID_FROM_END}, 64) AS TEXT) END AS cid
             FROM (SELECT seq, json FROM live_snapshot UNION ALL SELECT seq, json FROM live_snapshot_prev)`,
        )
        .all(SNAPSHOT_TAIL, CUES_KEY) as { seq: number; rid: string | null; cid: string | null }[];
      for (const r of rows) {
        oldest = Math.min(oldest, r.seq);
        if (r.rid && RESOLVED_ID.test(r.rid)) used.add(r.rid);
        if (r.cid && RESOLVED_ID.test(r.cid)) cueIds.add(r.cid);
      }
      const journal = this.db
        .prepare(
          `SELECT substr(event_json, ${JOURNAL_GOLIVE_HEAD.length + 1}, 64) AS rid FROM live_journal
            WHERE kind = 'event' AND seq > ? AND substr(event_json, 1, ${JOURNAL_GOLIVE_HEAD.length}) = ?`,
        )
        .all(Number.isFinite(oldest) ? oldest : -1, JOURNAL_GOLIVE_HEAD) as { rid: string }[];
      for (const r of journal) if (RESOLVED_ID.test(r.rid)) used.add(r.rid);
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'could not read which copies are in use');
      return {
        copies: new Set([...used, ...this.allRowIds()]),
        cues: new Set([...cueIds, ...this.allCueIds()]),
      };
    }
    return { copies: used, cues: cueIds };
  }

  private allRowIds(): string[] {
    try {
      return (
        this.db.prepare(`SELECT DISTINCT resolved_id AS id FROM live_resolved`).all() as { id: string }[]
      ).map((r) => r.id);
    } catch {
      return [];
    }
  }

  private allCueIds(): string[] {
    try {
      return (this.db.prepare(`SELECT cues_id AS id FROM live_cues`).all() as { id: string }[]).map(
        (r) => r.id,
      );
    } catch {
      return [];
    }
  }

  /**
   * Delete the rows of copies and cue lists nothing names (after a snapshot rotated, a goLive, an End service, an
   * adopt). A cue list is named by the snapshots only: a replayed goLive builds its own from the copy.
   */
  collect(): void {
    try {
      const all = this.allRowIds();
      const allCues = this.allCueIds();
      if (!all.length && !allCues.length) return;
      const used = this.idsInUse();
      const del = this.db.prepare(`DELETE FROM live_resolved WHERE resolved_id = ?`);
      for (const id of all) if (!used.copies.has(id)) del.run(id);
      const delCues = this.db.prepare(`DELETE FROM live_cues WHERE cues_id = ?`);
      for (const id of allCues) if (!used.cues.has(id)) delCues.run(id);
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'could not collect unused copies');
    }
  }

  /**
   * The bytes of the running service's resolved copy and their SHA-256 (hex): what a socket that does not hold
   * the copy is sent, and the name a snapshot, a journal row and a window give it. A copy that came without bytes
   * (an in-process goLive, an adopted or restored state) is serialised once here and the result kept.
   */
  resolvedCopy(): { id: string; json: Uint8Array } | undefined {
    const r = this.state().mode === 'live' ? this.state().resolved : undefined;
    if (!r) return undefined;
    if (this.copy?.object !== r) {
      const json = copyJson(r);
      this.copy = { id: createHash('sha256').update(json).digest('hex'), json, object: r };
    }
    return this.copy;
  }

  /** The JSON of `state.cues`, made once per cue list (it is built at the goLive and never changes after). */
  cuesJson(cues: Cue[] = this.state().cues): string {
    if (this.cueCache?.cues !== cues) this.cueCache = { cues };
    const c = this.cueCache;
    c.json ??= c.row ? c.row.json.toString('utf8') : JSON.stringify(cues);
    return c.json;
  }

  /**
   * d/svc deepen 2 (hello storm): the cue list's UTF-8 bytes when they are already made (the worker's, `CUES_IN_WORKER_ON`,
   * or the row a snapshot wrote), else undefined: the same bytes `cuesJson` encodes, without decoding or encoding 3 MB
   * of a long service's cue list on the live loop.
   */
  cuesBytes(cues: Cue[] = this.state().cues): Buffer | undefined {
    const c = this.cueCache;
    return c?.cues === cues ? c.row?.json : undefined;
  }

  /** The cue list's bytes and their SHA-256 (hex), made once per cue list: its row's content and its name. */
  private cuesRow(cues: Cue[]): { id: string; json: Buffer } {
    this.cuesJson(cues);
    const c = this.cueCache!;
    if (!c.row) {
      const json = Buffer.from(c.json!);
      c.row = { id: createHash('sha256').update(json).digest('hex'), json };
    }
    return c.row;
  }

  /** An operator's state was adopted (`LiveService.adopt`). */
  journalAdopt(seq: number, at: number, fromSeq: number, force: boolean): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO live_journal (seq, at, cmd_id, kind, event_json) VALUES (?, ?, ?, 'adopt', ?)`,
      )
      .run(seq, at, null, JSON.stringify({ k: 'adopt', fromSeq, force }));
  }

  /** Whether anybody did anything since `seq`. A loop that moved on and a clip that ran out are nobody. */
  usedSince(seq: number): boolean {
    if (this.state().seq <= seq) return false;
    try {
      const rows = this.db
        .prepare(
          `SELECT kind, cmd_id AS id, substr(event_json, 1, 40) AS head FROM live_journal WHERE seq > ? AND seq <= ?`,
        )
        .all(seq, this.state().seq) as { kind: string; id: string | null; head: string }[];
      // A gap (the disk was full, or the rows are gone): not known, so somebody is asked.
      if (rows.length < this.state().seq - seq) return true;
      return rows.some(
        (r) => r.kind !== 'event' || (r.id !== ADVANCE_ID && !/^\{"k":"(media|audio)\.ended"/.test(r.head)),
      );
    } catch {
      return true;
    }
  }

  /** The newest `n` client command ids in the journal with their seqs, oldest first. */
  recentCommandIds(n: number): { id: string; seq: number }[] {
    try {
      return (
        this.db
          .prepare(
            `SELECT cmd_id AS id, seq FROM live_journal WHERE cmd_id IS NOT NULL AND kind = 'event' AND cmd_id != 'auto-advance' ORDER BY seq DESC LIMIT ?`,
          )
          .all(n) as { id: string; seq: number }[]
      ).reverse();
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'could not read recent command ids from the journal');
      return [];
    }
  }

  journalTail(n = 500): { seq: number; at: number; id?: string; kind: string; event: unknown }[] {
    return (
      this.db
        .prepare(`SELECT seq, at, cmd_id, kind, event_json FROM live_journal ORDER BY seq DESC LIMIT ?`)
        .all(n) as { seq: number; at: number; cmd_id: string | null; kind: string; event_json: string }[]
    )
      .reverse()
      .map((r) => {
        let ev: Record<string, unknown>;
        try {
          ev = JSON.parse(r.event_json) as Record<string, unknown>;
        } catch {
          ev = { corrupt: true };
        }
        // The goLive payload is large; keep only its identity in exports (a row by name has the id and no payload).
        if (ev.k === 'goLive' && ev.resolved)
          ev.resolved = {
            manifestId: (ev.resolved as ResolvedPlaylist).manifestId,
            playlistId: (ev.resolved as ResolvedPlaylist).playlist?.id,
          };
        else if (ev.k === 'goLive' && typeof ev.resolvedId === 'string') {
          const r = this.copy?.id === ev.resolvedId ? this.state().resolved : undefined;
          ev.resolved = { resolvedId: ev.resolvedId, manifestId: r?.manifestId, playlistId: r?.playlist?.id };
        }
        return { seq: r.seq, at: r.at, id: r.cmd_id ?? undefined, kind: r.kind, event: ev };
      });
  }
}

/** What a goLive that keeps the service says besides its copy (`takeNewer`), as it goes into the journal and to every screen. */
export const keepsJson = (e: { keep?: true; at?: number; aside?: string }): string =>
  e.keep ? `,"keep":true,"at":${e.at}${e.aside ? `,"aside":${JSON.stringify(e.aside)}` : ''}` : '';
