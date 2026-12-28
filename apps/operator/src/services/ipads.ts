import { JsonStore } from '@ordo/cache';
import { canPair, newPeerId, newPeerKey, PeerLink, type PeerWho, readCode } from '@ordo/client/peerLink.ts';
import type { PairSignal } from '@ordo/protocol';
import { type Ipad, type SeenIpad, useIpads } from '../state/ipads.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import type { Controller } from './controller.ts';
import { log } from './log.ts';

/**
 * The iPads that follow this computer without the hub (design/42 step 12). Each is let in once, by a press, while the hub
 * is there to introduce the two; this computer gives it a key. From then on the two connect by themselves whenever the
 * hub is there, and the connection stays when it goes. The core treats an iPad as it does a stage window, but for two
 * things: it is not one of this computer's screens, and nothing it says changes what is shown.
 */
type Kept = { booth: string; ipads: Record<string, Ipad> };
const KEY = 'ipads';
/** Ask again who is there while one that is known does not follow. */
const ASK_MS = 5000;

export class Ipads {
  private kept: Kept = { booth: newPeerId(), ipads: {} };
  private store = new JsonStore('ordo-ipads');
  private links = new Map<string, PeerLink>();
  /** Offers on their way through the hub, by device. */
  private asked = new Map<string, { link: PeerLink; at: number }>();
  private shown?: PeerLink;
  private answerAsk?: (key: string | undefined) => void;
  private timer: ReturnType<typeof setInterval>;
  private offLive: () => void;
  private ctl: Controller;

  constructor(ctl: Controller) {
    this.ctl = ctl;
    ctl.hooks.onPair = (m) => m.pair && void this.onSignal(m.from, m.pair);
    ctl.hooks.onCore = () => {
      for (const [device, link] of this.links) this.give(device, link);
    };
    void this.load();
    this.timer = setInterval(() => this.ask(), ASK_MS);
    this.offLive = useLive.subscribe((s, was) => {
      if (s.hubConnected === was.hubConnected) return;
      if (s.hubConnected) this.ask(true);
      else useIpads.setState({ strangers: {} });
    });
  }

  dispose(): void {
    clearInterval(this.timer);
    this.offLive();
    this.ctl.hooks.onPair = undefined;
    this.ctl.hooks.onCore = undefined;
    for (const l of [...this.links.values(), ...[...this.asked.values()].map((a) => a.link)]) l.close();
    this.shown?.close();
  }

  private async load(): Promise<void> {
    const kept = await this.store.get<Kept>(KEY).catch(() => undefined);
    if (kept?.booth) this.kept = kept;
    else await this.save();
    useIpads.setState({ known: this.kept.ipads });
    this.ask(true);
  }

  private async save(): Promise<void> {
    useIpads.setState({ known: { ...this.kept.ipads } });
    await this.store.set(KEY, this.kept).catch((e) => log('warn', `iPads not kept: ${String(e)}`));
  }

  private send(to: string, pair: PairSignal): void {
    this.ctl.core.hubSend({ t: 'rtc.signal', to, pair });
  }

  /** Every stage page of the hub's that no window of this computer is. */
  private ask(always = false): void {
    if (!useLive.getState().hubConnected) return;
    if (!always && Object.keys(this.kept.ipads).every((d) => this.links.get(d)?.state === 'on')) return;
    for (const o of useLibrary.getState().data.settings.outputs)
      if (o.kind === 'stage') this.send(o.id, { k: 'who' });
  }

  /** The dialog is open: who else is there. */
  look(): void {
    this.ask(true);
  }

  private async onSignal(from: string, p: PairSignal): Promise<void> {
    if (!canPair() || !p.device) return;
    if (p.k === 'here') {
      const seen: SeenIpad = { device: p.device, outputId: from, ...(p.view ? { lectern: true } : {}) };
      const known = this.kept.ipads[p.device];
      if (!known) {
        useIpads.setState((s) => ({ strangers: { ...s.strangers, [seen.device]: seen } }));
        return;
      }
      if (known.outputId !== from || !!known.lectern !== !!seen.lectern) {
        this.kept.ipads[p.device] = { ...seen, key: known.key };
        await this.save();
      }
      if (this.links.get(p.device)?.state === 'on') return;
      await this.introduce(this.kept.ipads[p.device]!, !p.booths?.includes(this.kept.booth));
    } else if (p.k === 'answer' && p.booth === this.kept.booth && p.code) {
      const code = readCode(p.code);
      if (code) await this.asked.get(p.device)?.link.accept(code);
    }
  }

  /** "Let it follow": this iPad may, from now on. */
  async letFollow(device: string): Promise<void> {
    const seen = useIpads.getState().strangers[device];
    if (!seen) return;
    this.kept.ipads[device] = { ...seen, key: newPeerKey() };
    useIpads.setState((s) => ({
      strangers: Object.fromEntries(Object.entries(s.strangers).filter(([d]) => d !== device)),
    }));
    await this.save();
    await this.introduce(this.kept.ipads[device]!, true);
  }

  async forget(device: string): Promise<void> {
    const i = this.kept.ipads[device];
    if (!i) return;
    delete this.kept.ipads[device];
    this.links.get(device)?.close();
    this.links.delete(device);
    this.ctl.core.peerGone(device);
    this.send(i.outputId, { k: 'forget', device, booth: this.kept.booth });
    await this.save();
    this.look();
  }

  /** Through the hub. */
  private async introduce(i: Ipad, withKey: boolean): Promise<void> {
    const before = this.asked.get(i.device);
    if (before && Date.now() - before.at < ASK_MS) return;
    if (before && !before.link.proven) before.link.close();
    const link = this.link();
    this.asked.set(i.device, { link, at: Date.now() });
    const code = await link.offer();
    this.send(i.outputId, {
      k: 'offer',
      device: i.device,
      booth: this.kept.booth,
      code,
      ...(withKey ? { key: i.key } : {}),
    });
  }

  /** "May it follow?": the person's answer. The key goes over the connection, which is with the iPad whose code was read. */
  async letIn(yes: boolean): Promise<void> {
    const { asking } = useIpads.getState();
    const answer = this.answerAsk;
    this.answerAsk = undefined;
    useIpads.setState({ asking: undefined });
    if (!asking || !answer) return;
    if (!yes) return answer(undefined);
    const { number: _, ...seen } = asking;
    const key = newPeerKey();
    this.kept.ipads[seen.device] = { ...seen, key };
    await this.save();
    answer(key);
  }

  private link(byCode = false): PeerLink {
    const link: PeerLink = new PeerLink({
      me: this.kept.booth,
      keyOf: async (d) => this.kept.ipads[d]?.key,
      ...(byCode
        ? {
            ask: (device: string, who: PeerWho, number: string) =>
              new Promise<string | undefined>((answer) => {
                if (this.shown !== link) return answer(undefined);
                this.answerAsk = answer;
                useIpads.setState({ asking: { device, ...who, number }, codeError: undefined });
              }),
          }
        : {}),
      onState: (s) => {
        // It went away before anybody had answered.
        if (s === 'off' && this.shown === link && useIpads.getState().asking) void this.letIn(false);
        if (link.other && this.links.get(link.other) === link) this.tell();
      },
      onProven: (device) => {
        const old = this.links.get(device);
        this.links.set(device, link);
        this.give(device, link);
        old?.close();
        if (this.shown !== link) return;
        useIpads.setState({ met: device });
        void this.showCode();
      },
      onStranger: () => {
        if (this.shown !== link) return;
        useIpads.setState({ codeError: 'That iPad was not let in.' });
        void this.showCode();
      },
    });
    return link;
  }

  private give(device: string, link: PeerLink): void {
    const ch = new MessageChannel();
    link.attach(ch.port1);
    this.ctl.core.peer(device, ch.port2);
  }

  private tell(): void {
    useIpads.setState({ state: Object.fromEntries([...this.links].map(([d, l]) => [d, l.state])) });
  }

  // ---- by code, with no hub to introduce them ----

  /** A code for the next iPad: each is good for one. */
  async showCode(): Promise<void> {
    if (this.shown && !this.shown.proven) this.shown.close();
    const link = this.link(true);
    this.shown = link;
    const code = await link.offer();
    if (this.shown === link) useIpads.setState({ code });
  }

  hideCode(): void {
    if (this.shown && !this.shown.proven) this.shown.close();
    this.shown = undefined;
    void this.letIn(false);
    useIpads.setState({ code: undefined, codeError: undefined, met: undefined });
  }

  /** What this computer's camera read off an iPad, or its microphone heard. True: it is the answer, and the two connect. */
  async read(text: string): Promise<boolean> {
    const code = readCode(text);
    if (!code?.to || !this.shown) return false;
    if (await this.shown.accept(code)) {
      useIpads.setState({ codeError: undefined });
      return true;
    }
    useIpads.setState({
      codeError: 'That was the answer to an earlier code. Hold the iPad to this one again.',
    });
    return false;
  }

  /** Tests: the connection is gone, as when the router is switched off. */
  cut(): void {
    for (const l of this.links.values()) l.close();
  }
}

let current: Ipads | undefined;
export const ipads = (): Ipads | undefined => current;

export function installIpads(ctl: Controller): () => void {
  const mine = new Ipads(ctl);
  current = mine;
  return () => {
    mine.dispose();
    if (current === mine) current = undefined;
  };
}
