import { JsonStore } from '@ordo/cache';
import { canPair, newPeerId, PeerLink, readCode } from '@ordo/client/peerLink.ts';
import type { PairSignal } from '@ordo/protocol';

/**
 * A stage page on an iPad that follows the booth without the hub (design/42 step 12). It is paired once, through the hub:
 * the booth gives it a key. From then on the two connect by themselves whenever the hub is there to introduce them, and
 * the connection stays when the hub goes. Without the hub a page that was reloaded is introduced with a code each way.
 */
type Kept = { device: string; booths: Record<string, string> };
const KEY = 'follow';

export type CodeAnswer = { code: string } | { error: string };

export class Follow {
  private kept: Kept = { device: newPeerId(), booths: {} };
  private loaded: Promise<void>;
  private links = new Map<string, PeerLink>();
  /** The latest answer to each booth: the ones before it wait for nobody. */
  private answered = new Map<string, PeerLink>();
  private store = new JsonStore('ordo-stage-follow');
  private o: {
    on: boolean;
    send: (p: PairSignal) => void;
    port: (booth: string, port: MessagePort) => void;
    changed: () => void;
    lectern: () => boolean;
    outputId: () => string;
  };

  /** The booth's person is asked whether this page may follow; the number is on both screens. */
  asking?: string;
  /** They said no. */
  refused = false;

  constructor(o: Follow['o']) {
    this.o = { ...o, on: o.on && canPair() };
    this.loaded = this.load();
  }

  /** A booth has paired with this page: from then on it is expected to follow one. */
  get paired(): boolean {
    return this.o.on && Object.keys(this.kept.booths).length > 0;
  }

  /** This page could follow a booth: it is not one of a booth's own windows, and the browser can do it. */
  get able(): boolean {
    return this.o.on;
  }

  private async load(): Promise<void> {
    if (!this.o.on) return;
    const kept = await this.store.get<Kept>(KEY).catch(() => undefined);
    if (kept?.device) this.kept = kept;
    else await this.save();
    this.o.changed();
  }

  private async save(): Promise<void> {
    await this.store.set(KEY, this.kept).catch(() => undefined);
    this.o.changed();
  }

  /** The hub is there: tell the booths. */
  hello(): void {
    if (!this.o.on) return;
    void this.loaded.then(() =>
      this.o.send({
        k: 'here',
        device: this.kept.device,
        booths: Object.keys(this.kept.booths),
        ...(this.o.lectern() ? { view: 'lectern' as const } : {}),
      }),
    );
  }

  /** From a booth, through the hub, which only lets those in who may run the service. */
  async onSignal(p: PairSignal): Promise<void> {
    if (!this.o.on) return;
    await this.loaded;
    if (p.k === 'who') return this.hello();
    if (p.device !== this.kept.device || !p.booth) return;
    if (p.k === 'forget') {
      delete this.kept.booths[p.booth];
      this.links.get(p.booth)?.close();
      return this.save();
    }
    if (p.k !== 'offer' || !p.code) return;
    if (p.key) {
      this.kept.booths[p.booth] = p.key;
      await this.save();
    }
    const a = await this.answer(p.code);
    if ('code' in a) this.o.send({ k: 'answer', device: this.kept.device, booth: p.booth, code: a.code });
  }

  /** The answer to a booth's code: sent through the hub, shown to the booth's camera, or said to its microphone. `inPerson`: somebody
   * holds this page to the booth's computer, which may then let it in although the two never met. */
  async answer(text: string, inPerson = false): Promise<CodeAnswer> {
    await this.loaded;
    const offer = readCode(text);
    if (!offer || offer.to) return { error: 'This is not a code from Booth.' };
    if (!inPerson && !this.kept.booths[offer.from])
      return {
        error:
          'This iPad is not paired with that computer. Pair them where the hub is, in “Run without the hub”.',
      };
    const link = new PeerLink({
      me: this.kept.device,
      keyOf: async (b) => (b === offer.from ? this.kept.booths[b] : undefined),
      onState: (s) => {
        if (s === 'off' && this.answered.get(offer.from) === link) this.asking = undefined;
        this.o.changed();
      },
      ...(inPerson
        ? {
            take: {
              who: { outputId: this.o.outputId(), ...(this.o.lectern() ? { lectern: true } : {}) },
              onAsking: (number: string) => {
                this.asking = number;
                this.refused = false;
                this.o.changed();
              },
              onKey: async (booth: string, key: string) => {
                this.asking = undefined;
                this.kept.booths[booth] = key;
                await this.save();
              },
              onRefused: () => {
                this.refused = true;
              },
            },
          }
        : {}),
      onProven: (booth) => {
        const old = this.links.get(booth);
        this.links.set(booth, link);
        this.give(booth, link);
        old?.close();
      },
    });
    const before = this.answered.get(offer.from);
    if (before && !before.proven) before.close();
    this.answered.set(offer.from, link);
    this.asking = undefined;
    this.refused = false;
    try {
      return { code: await link.answer(offer) };
    } catch (e) {
      link.close();
      console.warn('[ordo stage] pairing', e);
      return { error: 'The code could not be used. Try again.' };
    }
  }

  /** A new link worker has none of the connections the one before it had. */
  connect(): void {
    for (const [booth, link] of this.links) this.give(booth, link);
  }

  private give(booth: string, link: PeerLink): void {
    if (link.state === 'off' && !link.proven) return;
    const ch = new MessageChannel();
    link.attach(ch.port1);
    this.o.port(booth, ch.port2);
  }

  /** Tests: anything at all, straight to the booth. */
  say(m: object): void {
    for (const l of this.links.values()) l.say(m);
  }

  /** Tests: the connection is gone, as when the router is switched off. */
  cut(): void {
    for (const l of this.links.values()) l.close();
  }
}
