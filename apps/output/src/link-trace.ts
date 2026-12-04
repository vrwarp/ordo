import {
  LINK_TRACE_RECORDS,
  type LinkTraceRecord,
  type LinkTraceSnapshot,
  TRACE_REQUIRED,
} from './picture-contract.ts';

/**
 * The link worker's picture trace (design/29 B1 §1.4; record shape in `picture-contract.ts`): every GO receipt,
 * arm, flip, held report, give-up, fallback start and cancel, asset job span, send, stall and respawn, with its
 * `seq`, in a ring of LINK_TRACE_RECORDS that counts what it overwrote (`dropped`).
 *
 * Rules (guidance 62, O9):
 * - Records only when `enabled` (test mode or the trace switch); a venue output allocates nothing for it. The ring
 *   grows on demand up to `capacity`, then overwrites in place.
 * - `seq`, `t` (Date.now(), trace only), `mono` (monoNow(), every comparison), `kind`, `key` and `cue` are stamped
 *   by the trace and cannot be overridden by the extra fields.
 * - A record lacking a field TRACE_REQUIRED names for its kind, or whose key is not a cache key (a URL or text
 *   would carry the token or slide words), throws in strict mode (tests, test mode: loud) and is counted in
 *   `invalid` otherwise (never thrown on the GO path); such a key is stored as ''. The error never quotes the key.
 * - Beats are never traced (no 'beat' kind exists): the beat handler feeds the watchdog only.
 */
export type TraceClock = { now(): number; mono(): number };
export type TraceInput = Omit<LinkTraceRecord, 'seq' | 't' | 'mono'>;

/** A trace key is a cache key: letters, digits and the key separators, never a URL, a path or text. */
export const TRACE_KEY_OK = /^[0-9a-zA-Z_.:#@+|-]{0,400}$/;

export type LinkTraceOptions = { enabled: boolean; strict: boolean; capacity?: number };

export class LinkTrace {
  readonly capacity: number;
  readonly enabled: boolean;
  private readonly strict: boolean;
  private readonly clock: TraceClock;
  private readonly slots: LinkTraceRecord[] = [];
  private seq = 0;
  private bad = 0;

  constructor(clock: TraceClock, o: LinkTraceOptions) {
    const capacity = o.capacity ?? LINK_TRACE_RECORDS;
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error(`link trace capacity ${capacity}`);
    this.capacity = capacity;
    this.enabled = o.enabled;
    this.strict = o.strict;
    this.clock = clock;
  }

  get dropped(): number {
    return Math.max(0, this.seq - this.capacity);
  }

  /** Append a record; returns its seq (-1 when the trace is off). */
  emit(r: TraceInput): number {
    if (!this.enabled) return -1;
    let key = r.key;
    const problems: string[] = [];
    if (!TRACE_KEY_OK.test(key)) {
      problems.push('the key is not a cache key');
      key = '';
    }
    const need: readonly (keyof LinkTraceRecord)[] = TRACE_REQUIRED[r.kind];
    for (const f of need) if (r[f as keyof TraceInput] === undefined) problems.push(`missing ${String(f)}`);
    if (problems.length) this.fail(`${r.kind}: ${problems.join(', ')}`);
    const s = this.seq++;
    const rec: LinkTraceRecord = { ...r, seq: s, t: this.clock.now(), mono: this.clock.mono(), key };
    if (this.slots.length < this.capacity) this.slots.push(rec);
    else this.slots[s % this.capacity] = rec;
    return s;
  }

  private fail(msg: string): void {
    if (this.strict) throw new Error(`link trace: ${msg}`);
    this.bad++;
  }

  snapshot(): LinkTraceSnapshot & { invalid: number; takenAt: number } {
    const n = Math.min(this.seq, this.capacity);
    const records: LinkTraceRecord[] = new Array(n);
    for (let i = 0; i < n; i++) records[i] = this.slots[(this.seq - n + i) % this.capacity]!;
    return {
      records,
      seq: this.seq,
      dropped: this.dropped,
      capacity: this.capacity,
      invalid: this.bad,
      takenAt: this.clock.mono(),
    };
  }
}
