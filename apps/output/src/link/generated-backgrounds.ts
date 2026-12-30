import { clock } from '@ordo/client';
import { type LiveState, nextCountdownTurn } from '@ordo/domain';
import type { OutputConfigRes } from '@ordo/protocol';
import type { FramePlan } from '@ordo/renderer';
import { swellLevel } from '@ordo/renderer/motion/swell.ts';
import type { LinkToMain } from '../host-protocol.ts';
import { MotionSlots, type MotionWant } from '../motion-slots.ts';
import type { WorkerPorts } from './worker-ports.ts';

/** The generated backgrounds and drawn countdowns of this screen (design/32; LinkCore's part): which of them move, and where. */

/** What the host is told of generated backgrounds while there are none to move (`syncMotion`): not sent again. */
const MOTION_OFF = JSON.stringify({ t: 'motion', on: false, slots: [] });

export type GeneratedBackgroundsDeps = {
  ports: WorkerPorts;
  config: () => OutputConfigRes | undefined;
  timeZone: () => string;
  post: (m: LinkToMain) => void;
  requestSync: () => void;
};

export class GeneratedBackgrounds {
  /**
   * Generated backgrounds (design/32): the renderer slots their pictures come in, the slot generation each still was
   * last sent with, and what the host was last told.
   */
  readonly motionSlots = new MotionSlots();
  readonly stillGen = new Map<string, number>();
  private motionSent = MOTION_OFF;
  private motionTimer?: ReturnType<typeof setTimeout>;
  private readonly d: GeneratedBackgroundsDeps;

  constructor(deps: GeneratedBackgroundsDeps) {
    this.d = deps;
  }

  /**
   * Give the generated backgrounds of the live, armed and leaving cues their slots, and tell the host which of them
   * move (design/32 "Screens"). The slots are given out while the feature is on, moving or not: a still sent with a
   * slot that stays empty is just that still, so the operator's switch never sends a picture again.
   */
  syncMotion(live: FramePlan, armed: FramePlan | undefined, state: LiveState): void {
    const cfg = this.d.config()?.motion;
    // A countdown moves unless the operator wants no movement: then its time goes on, once a second.
    const calm = !!cfg?.enabled && !cfg.moving;
    if (this.d.ports.render) {
      const want = (f: FramePlan, fallbackCue: number | undefined, turn?: number): MotionWant => {
        const p = f.background;
        const spec = cfg?.enabled ? p.desc?.generated : undefined;
        const countdown = p.desc?.countdown;
        const cueIndex = f.slideCue >= 0 ? f.slideCue : fallbackCue;
        const cue = cueIndex !== undefined && cueIndex >= 0 ? state.cues[cueIndex] : undefined;
        return {
          key: p.key,
          spec,
          ...(countdown
            ? {
                countdown: {
                  spec: turn === undefined ? countdown : { ...countdown, seed: turn },
                  timeZone: this.d.timeZone(),
                  ...(calm ? { calm } : {}),
                },
              }
            : {}),
          at: p.at,
          fadeMs: p.fadeMs,
          ...(spec?.swell ? { level: swellLevel(cue?.sectionLabel) } : {}),
        };
      };
      const now = clock.now();
      // Each showing of a countdown is drawn differently; the next one's first picture is that of its own drawing.
      const turn = state.countdownTurn;
      const next = this.motionSlots.assign(
        want(live, state.live, turn),
        armed && want(armed, state.armed, turn === undefined ? undefined : nextCountdownTurn(turn, 0)),
        now,
        this.d.ports.gens.link,
      );
      clearTimeout(this.motionTimer);
      if (next !== undefined)
        this.motionTimer = setTimeout(() => this.d.requestSync(), Math.max(20, next - now + 10));
    }
    const backgrounds = !!cfg?.enabled && cfg.moving;
    const slots = this.motionSlots.list().filter((s) => backgrounds || s.countdown);
    const msg = { t: 'motion' as const, on: backgrounds || slots.length > 0, slots };
    const sig = JSON.stringify(msg);
    if (sig === this.motionSent) return;
    this.motionSent = sig;
    this.d.post(msg);
  }
}
