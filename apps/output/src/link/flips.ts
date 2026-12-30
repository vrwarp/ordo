import type { LiveState } from '@ordo/domain';
import { type FramePlan, type FromRender, LAYER_INDEX, type LayerPlan } from '@ordo/renderer';
import type { LinkTrace } from '../link-trace.ts';
import type { ArmFailures } from './arm-failures.ts';
import type { Arming } from './arming.ts';
import { PLAN_LAYERS, type PlanLayer, type Plans } from './plans.ts';
import type { WorkerPorts } from './worker-ports.ts';

/**
 * The flips told to the render worker (LinkCore's part): the last one of each layer, so none is sent twice, where the
 * live slide is among its clicks, and the layers that ride a pictured cue's flip.
 */

export type FlipsDeps = {
  ports: WorkerPorts;
  plans: Readonly<Plans>;
  arming: Arming;
  failures: ArmFailures;
  trace: LinkTrace;
  /** The hold covers the screen until a rebuilt renderer has the live content again: nothing fades under it. */
  covering: () => boolean;
};

export class Flips {
  private stepSent = '';
  flips: { key: string; at: number; fadeMs: number; cue: number }[] = [];
  /** B1 rule g: the other layers that rode a pictured cue's first flipCue (its seq), undone by a 'missing' ack. */
  private companionFlip?: { seq: number; layers: { layer: number; key: string }[] };
  private readonly d: FlipsDeps;

  constructor(deps: FlipsDeps) {
    this.d = deps;
  }

  /**
   * B1 rule g: the live pictured cue's other layers whose flip would change, so its first flipCue
   * moves every layer on one frame. `seq` undefined: all of them (the expectFlip protects their keys). `seq` given:
   * those held (or '') ride flipCue `seq`; they are recorded flipped exactly as `sendFlip` would record them, so
   * the base loop sends nothing more for them. One not held keeps the base flip.
   */
  companions(cue: number, seq: number | undefined): { layer: number; key: string }[] {
    const live = this.d.plans.live;
    if (!live || live.slideCue !== cue) return [];
    const out: { layer: number; key: string }[] = [];
    for (const name of PLAN_LAYERS) {
      if (name === 'slide') continue;
      const lp = live[name] as LayerPlan<{ key: string }>;
      const key = this.d.failures.shown(lp.key);
      const at = lp.at;
      const fadeMs = this.d.covering() ? 0 : lp.fadeMs;
      const layer = LAYER_INDEX[name];
      const prev = this.flips[layer];
      if (prev && prev.key === key && prev.at === at && prev.fadeMs === fadeMs && prev.cue === -1) continue;
      if (seq !== undefined && key !== '' && !this.d.arming.heldSet.has(key)) continue;
      out.push({ layer, key });
      if (seq !== undefined) this.flips[layer] = { key, at, fadeMs, cue: -1 };
    }
    if (seq !== undefined && out.length) this.companionFlip = { seq, layers: out };
    return out;
  }

  /**
   * Where the live slide is among its clicks (design/36). What starts by itself begins once the slide has come in.
   * Sent before the slide's flip, so its first frame has nothing on it that is still to come.
   */
  sendStep(live: FramePlan, state: LiveState): void {
    if (!this.d.ports.render || !live.slide.desc?.moves || !state.step) return;
    const { n, at } = state.step;
    const cue = live.slideCue;
    const from = n === 0 && at > 0 ? Math.max(at, live.slide.at) + live.slide.fadeMs : at;
    const sig = `${cue}|${n}|${from}`;
    if (sig === this.stepSent) return;
    this.stepSent = sig;
    this.d.ports.postRender({ t: 'step', cue, n, at: from });
  }

  sendFlip(name: PlanLayer, key: string, at: number, fadeMs: number, cue: number, fx?: number): void {
    if (!this.d.ports.render) return;
    const layer = LAYER_INDEX[name];
    const prev = this.flips[layer];
    if (prev && prev.key === key && prev.at === at && prev.fadeMs === fadeMs && prev.cue === cue) return;
    this.flips[layer] = { key, at, fadeMs, cue };
    this.d.ports.postRender({
      t: 'flip',
      layer,
      key,
      at,
      fadeMs,
      cueIndex: name === 'slide' ? cue : undefined,
      ...(fx ? { fx } : {}),
    });
    // Test mode: the base path's slide flip is traced at its send (go 0, what 'other'), so arm H splits a plain
    // GO's hold into the link's part (receipt to send) and the renderer's (send to the ring's presented flip).
    if (name === 'slide' && cue >= 0)
      this.d.trace.emit({ kind: 'flip', key, cue, go: 0, what: 'other', flipSeq: 0 });
  }

  /**
   * Rule g: a flipCue not done ('missing': no layer flipped; 'unsupported') leaves its other layers to be
   * flipped again: forget them as flipped, so the next flip (or the base flip) carries them. True: it did.
   */
  companionsLost(m: Extract<FromRender, { t: 'flipAck' }>): boolean {
    const c = this.companionFlip;
    if (!c || c.seq !== m.seq) return false;
    this.companionFlip = undefined;
    if (m.outcome === 'ok') return false;
    for (const l of c.layers) if (this.flips[l.layer]?.key === l.key) delete this.flips[l.layer];
    return true;
  }

  /** A new render worker shows nothing. */
  renderReplaced(): void {
    this.flips = [];
    this.stepSent = '';
  }
}
