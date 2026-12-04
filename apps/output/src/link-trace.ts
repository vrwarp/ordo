import { LINK_TRACE_RECORDS, type LinkTraceRecord, type LinkTraceSnapshot } from './picture-contract.ts';

/**
 * The link worker's picture trace (design/29 B1 §1.4; record shape in `picture-contract.ts`): every arm, flip, held
 * report, give-up, fallback start and cancel, asset job span, send, stall and respawn, with its `seq`, in a ring of
 * LINK_TRACE_RECORDS that counts what it overwrote (`dropped`).
 *
 * Kinds and the fields each requires: `LinkTraceKind`, `TRACE_REQUIRED` (picture-contract.ts). Records only in test
 * mode or with the trace switch on, growing on demand (O9).
 *
 * T0 STUB: records nothing and answers an empty snapshot. Track C1 replaces the body and wires it into link-core.
 */
export class LinkTrace {
  readonly capacity: number;
  constructor(capacity = LINK_TRACE_RECORDS) {
    this.capacity = capacity;
  }

  /** Append a record; `seq`, `t` and `mono` are stamped by the trace. */
  emit(_r: Omit<LinkTraceRecord, 'seq' | 't' | 'mono'>): void {}

  snapshot(): LinkTraceSnapshot {
    return { records: [], seq: 0, dropped: 0, capacity: this.capacity };
  }
}
