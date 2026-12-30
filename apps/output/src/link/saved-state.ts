import type { OutputLink } from '@ordo/client';
import { saveCopy, slimState } from '@ordo/client/savedLive.ts';
import type { Cue, ResolvedPlaylist } from '@ordo/domain';

/**
 * What this window saves on its computer of the live service (LinkCore's part): the state with every change, and the
 * service's copy once, off the GO, so a restarted window shows the right cue before any connection exists.
 */

/**
 * The service's copy is saved on this computer (once, in pieces: packages/client savedLive.ts) after the window
 * presented a frame following its arrival, and at the latest this long after it arrived.
 */
const COPY_SAVE_LATEST_MS = 5000;

export type SavedStateDeps = {
  link: OutputLink;
  json: Parameters<typeof saveCopy>[0];
  /** The frames presented so far (across render-worker generations). */
  presented: () => number;
  diagLog: (line: string) => void;
};

export class SavedState {
  private saving?: Promise<void>;
  private saveAgain = false;
  /** The copy of the service saved on this window (or loaded from it) and the save wanted next. */
  copySavedId?: string;
  private copyWanted?: {
    id: string;
    resolved: ResolvedPlaylist;
    cues: Cue[];
    since: number;
    presented: number;
  };
  private copyCtl?: AbortController;
  /** The id whose save is under way: a GO that names it again must not restart (abort) it. */
  private copySavingId?: string;
  private readonly d: SavedStateDeps;

  constructor(deps: SavedStateDeps) {
    this.d = deps;
  }

  /** Persist the live state, coalesced: one write in flight, the newest state wins. */
  saveState(): void {
    if (this.saving) {
      this.saveAgain = true;
      return;
    }
    const outputId = this.d.link.outputId;
    // What a GO writes is small whatever the service: the state without its copy and cue list, and the copy's
    // id. The copy and the cues are saved once, in pieces, off the GO (`maybeSaveCopy`). A copy that is not the
    // one the hub gave this window (the fallback bus's, the operator's offline resolve) is saved whole, as before.
    const st = this.d.link.mirror.state;
    const held = this.d.link.hub.copies;
    const named = st.mode === 'live' && !!st.resolved && held.id !== undefined && st.resolved === held.value;
    if (named) this.wantCopy(held.id as string, st.resolved as ResolvedPlaylist, st.cues);
    const record = named
      ? { state: slimState(st), copy: held.id, savedAt: Date.now() }
      : { state: st, savedAt: Date.now() };
    this.saving = this.d.json
      .set(`state:${outputId}`, record)
      .catch(() => undefined)
      .finally(() => {
        this.saving = undefined;
        if (this.saveAgain) {
          this.saveAgain = false;
          this.saveState();
        }
      });
  }

  /** The copy of this service is to be saved (once per id): at the next tick after a frame was presented. */
  private wantCopy(id: string, resolved: ResolvedPlaylist, cues: Cue[]): void {
    if (this.copySavedId === id || this.copyWanted?.id === id || this.copySavingId === id) return;
    this.copyCtl?.abort();
    this.copyWanted = {
      id,
      resolved,
      cues,
      since: Date.now(),
      presented: this.d.presented(),
    };
  }

  /**
   * Save the wanted copy, in pieces, once the window presented a frame after it arrived (or 5 s after it did): a
   * timer tick of its own, never inside the task that applies a message. A failure (a full disk, a closed
   * database) is one diagnostic line: the next GO's record still names the id, and a restart that finds no
   * complete copy waits for the hub.
   */
  maybeSaveCopy(): void {
    const w = this.copyWanted;
    if (!w) return;
    const presented = this.d.presented();
    if (presented <= w.presented && Date.now() - w.since < COPY_SAVE_LATEST_MS) return;
    this.copyWanted = undefined;
    const ctl = new AbortController();
    this.copyCtl = ctl;
    this.copySavingId = w.id;
    const t0 = Date.now();
    void saveCopy(this.d.json, this.d.link.outputId, w.id, w.resolved, w.cues, { signal: ctl.signal }).then(
      (r) => {
        if (this.copyCtl === ctl) {
          this.copyCtl = undefined;
          this.copySavingId = undefined;
        }
        if (r === 'saved' || r === 'present') {
          this.copySavedId = w.id;
          this.d.diagLog(`service copy saved (${r}, ${Date.now() - t0} ms)`);
        } else if (r === 'failed') this.d.diagLog('the service copy could not be saved on this computer');
      },
    );
  }
}
