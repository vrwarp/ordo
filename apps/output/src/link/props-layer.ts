import { clock } from '@ordo/client';
import { type LiveState, type Look, type Media, playableFile } from '@ordo/domain';
import type { OutputConfigRes } from '@ordo/protocol';
import { LAYER_INDEX, propsEvalTime, propsModel, propsTickDelay } from '@ordo/renderer';
import type { HostStatus, LinkToMain } from '../host-protocol.ts';
import { monoNow } from '../picture-contract.ts';
import type { ArmFailures } from './arm-failures.ts';
import type { Arming } from './arming.ts';
import type { Flips } from './flips.ts';
import type { Plans } from './plans.ts';
import type { WorkerPorts } from './worker-ports.ts';

/**
 * The props layer (LinkCore's part): the clock, the countdown, the message and the logo over everything else, drawn
 * again each second, and the words that stand in for a drawn countdown this screen cannot show.
 */

/** A drawn countdown not seen for this long is shown in words. */
const COUNTDOWN_UNSEEN_MS = 3000;
/** The props tick wakes this long before each whole second to rasterize that second's text. */
const PROPS_LEAD_MS = 150;

export type PropsLayerDeps = {
  ports: WorkerPorts;
  plans: Readonly<Plans>;
  arming: Arming;
  failures: ArmFailures;
  flips: Flips;
  state: () => LiveState;
  config: () => OutputConfigRes | undefined;
  look: () => Look;
  lookSig: () => string;
  timeZone: () => string;
  configMedia: (id: string) => Media | undefined;
  /** Cancel the asset jobs no plan needs any more. */
  cancelSuperseded: () => void;
  post: (m: LinkToMain) => void;
  diagLog: (line: string) => void;
};

export class PropsLayer {
  propsKey = '';
  private propsSeq = -1;
  private propsTimer?: ReturnType<typeof setTimeout>;
  /** The live drawn countdown, when it was last seen drawn, and whether words stand in for it (`checkCountdown`). */
  private countdownKey = '';
  private countdownSeenAt = 0;
  private countdownPlain = false;
  private readonly d: PropsLayerDeps;

  constructor(deps: PropsLayerDeps) {
    this.d = deps;
  }

  /**
   * Whether the drawn countdown on this screen is seen to be drawn (`HostStatus.countdown`). Where it is not, for as long
   * as COUNTDOWN_UNSEEN_MS after it came up or was last seen, its time is shown in words over the still, which has none.
   */
  checkCountdown(host: HostStatus | undefined): void {
    const bg = this.d.plans.live?.background;
    const key =
      bg?.desc?.countdown && bg.at > 0 && this.d.state().mode === 'live' ? `${bg.key}|${bg.at}` : '';
    const now = monoNow();
    if (key !== this.countdownKey) {
      this.countdownKey = key;
      this.countdownSeenAt = now;
    }
    // Nothing is drawn in a window nobody sees; that is no fault of the countdown.
    if (host?.countdown || host?.visible === false) this.countdownSeenAt = now;
    const plain = !!key && now - this.countdownSeenAt > COUNTDOWN_UNSEEN_MS;
    if (plain === this.countdownPlain) return;
    this.countdownPlain = plain;
    if (plain) {
      this.d.diagLog('the countdown is not drawn on this screen: its time is shown in words');
      this.d.post({ t: 'motion', on: true, slots: [], lost: true });
    }
    this.syncProps(true);
  }

  /**
   * Re-rasterize the props layer when its text changes; runs on state changes and each second. Every
   * caller evaluates the model at `propsEvalTime` (the coming second boundary inside the lead), so a
   * state-driven sync agrees with the scheduled tick instead of cancelling its flip (review item 23).
   */
  syncProps(fromTick: boolean): void {
    if (!this.d.ports.render) return;
    const state = this.d.state();
    const now = propsEvalTime(clock.now(), PROPS_LEAD_MS);
    const look = this.d.look();
    const general = this.d.config()?.general;
    const logoMediaId = general?.logoMediaId ?? state.resolved?.logoMediaId;
    let model: ReturnType<typeof propsModel>;
    try {
      model = propsModel(state, look, {
        now,
        timeZone: this.d.timeZone(),
        clock24h: general?.clock24h ?? false,
        logoMediaId,
        lookSig: this.d.lookSig(),
        ...(this.countdownPlain ? { countdownPlain: true } : {}),
      });
    } catch (err) {
      this.d.diagLog(`props failed: ${(err as Error).message}`);
      return;
    }
    const layer = LAYER_INDEX.props;
    const stateChange = state.props.seq !== this.propsSeq;
    if (model.key === this.propsKey && !stateChange) return;
    if (model.key === this.propsKey) {
      this.propsSeq = state.props.seq;
      return;
    }
    const fade =
      stateChange && !fromTick ? (look.transition.kind === 'crossfade' ? look.transition.ms : 0) : 0;
    // A text change driven by time (clock, countdown) flips on the second boundary it was evaluated
    // for, whichever caller noticed it first; a state change flips when the state says.
    const at = stateChange && !fromTick ? Math.max(state.props.at, 0) : now;
    this.propsSeq = state.props.seq;
    this.propsKey = model.key;
    if (model.key && !this.d.arming.has(model.key) && !this.d.failures.errorBlocks(model.key)) {
      const images: Record<string, string> = {};
      if (model.logo) {
        const m = state.resolved?.media[model.logo.mediaId] ?? this.d.configMedia(model.logo.mediaId);
        const f = m ? playableFile(m) : undefined;
        if (f) images[model.logo.mediaId] = f.hash;
      }
      this.d.arming.job({ kind: 'props', layer, key: model.key, model, look, images });
      // A props job of an earlier second still waiting is superseded by this one.
      if (fromTick) this.d.cancelSuperseded();
    }
    const key = this.d.failures.shown(model.key);
    this.d.flips.flips[layer] = { key, at, fadeMs: fade, cue: -1 };
    this.d.ports.postRender({ t: 'flip', layer, key, at, fadeMs: fade });
  }

  scheduleProps(): void {
    clearTimeout(this.propsTimer);
    // Wake PROPS_LEAD_MS before each second, rasterize the text for that second, flip exactly on it.
    // The delay is never 0 (inside the lead the next boundary is targeted), so there is no busy loop.
    this.propsTimer = setTimeout(
      () => {
        this.syncProps(true);
        this.scheduleProps();
      },
      propsTickDelay(clock.now(), PROPS_LEAD_MS),
    );
  }
}
