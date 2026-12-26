# ADR 0019: A full disk never stops the service (0.16.1)

Status: accepted. Date: 2026-12-24. Changes [design/12](../design/12-hub.md) "live-by-ref" (the paragraph on a
write that fails) and brings the hub back to [prd/08](../prd/08-reliability.md) "Disk full on the NAS: live state
continues (in memory)".

## Context

- prd/08 promises that a full NAS disk does not stop the service. Sub-wave 2's repair 1 (design/12) decided the
  opposite for the live process: every event is one transaction with its journal row, and an event whose write
  fails is not applied. The state and the copy it had are put back, the caller gets the error, nothing is sent.
  It replaced an older fault (a failed goLive stayed in memory, unsaved and unannounced, with its GO reported as
  failed), and it kept the saved state and the state in memory equal at all times.
- A stress test of 0.15.0, seen again on 0.16.0, showed what that means at a venue. With the data volume full,
  Next, Clear all, Logo and End service did nothing; the operator read "Hub refused next: database or disk is
  full" for every key, and the hub's socket stayed up, so the booth computer never took the service over
  (design/17's fallback starts when the hub is unreachable, not when it refuses).
- A hub restarted while full never came up: the job queue's tidying at start (`JobQueue.start`) writes, the
  write threw out of the library process's start, and the supervisor restarted that process forever.

## Decision

1. **An event is applied whether or not it can be written.** `LiveService.apply` reduces, tries its transaction,
   and broadcasts the delta either way; the caller gets the seq, never the write's error. The same holds for an
   operator state adopted after degraded mode (`adopt`) and for the loop's auto-advance.
2. **The live service says when what is saved is behind.** `storage()` is `{ ok: false, since, error }` from the
   first write that fails until one succeeds. It is on `GET /health` (`liveSaved`) and in the operator's
   `health.summary` (`hub.unsaved.since`), sent at once when it changes. The operator shows a red banner on the
   live view that cannot be dismissed: the service keeps running, do not restart the hub now, free space on the
   hub. The first failure and then one in 30 are logged.
3. **What is saved is whole or unchanged, never a journal with a gap.** While it is behind, the next event's
   transaction first writes a snapshot of the state as it is then, and its journal row after it; the snapshot
   tick (every 5 s) writes the same snapshot without waiting for an event. The first transaction that commits
   ends the condition. A restart meanwhile restores the last state that was saved (the replay already stops at
   the first missing seq), and the booth computer, which has the newer state, hands it back as after any hub loss
   (design/17).
4. **A start survives writes that fail.** The job queue's tidying and the start of a queued job log the failure
   and try again every 30 s (`JOBS_RETRY_MS`) instead of throwing; the live service's collection of unused copies
   already warned and went on. A job that was running when the hub stopped waits in its row until the tidying
   succeeds.
5. **A goLive is not an exception.** It goes live in memory like any other event; its copy is serialized from
   memory for the screens and written with the snapshot once a write succeeds. A hub that is full at Go live is
   a hub whose operator is told so in red; refusing the service would be the worse answer.

## Consequences

- The saved state can be behind the state in memory, which repair 1 ruled out. The window is the time the disk
  stays full, and it is announced. A hub that dies in that window comes back at an older cue; the booth computer's
  state is newer and is adopted (design/17). With no operator tab open, the screens follow the restarted hub
  back to that cue.
- Journal rows are missing for the events applied while writes failed. Only the diagnostics' journal tail and
  the deduplication of a command re-sent after a reconnect read them; the snapshot that ends the condition
  makes them irrelevant to a restore.
- `apps/hub/test/live-write-failure.test.ts`, which pinned repair 1, now pins this decision.
- Uploads and everything else that adds files keep failing with their own errors, and the free-space floor
  (design/29 §1.3) still pauses them before the disk is full.
