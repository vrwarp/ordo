import { api, ApiFailure, BandTalk, demoHubMode, demoWithoutHub, hubPath } from '@ordo/client';
import {
  BAND_CHANNEL,
  type BandBundle,
  type BandDoc,
  type BandKind,
  type BandPut,
  type BandWho,
  type BandWord,
  type BandWrong,
  bandLiveOf,
  changedBand,
  dataOf,
  isTitleSectionId,
  newId,
  type BandSaid,
  type SongItem,
  songOf,
  wasOf,
} from '@ordo/domain';
import { BAND_ROUTES, type BandLeft } from '@ordo/protocol';
import { useBand } from '../state/band.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { toast } from '../state/toasts.ts';
import { useSession } from '../state/session.ts';
import { watchEnd } from './afterEnd.ts';
import { controller } from './controller.ts';
import { log } from './log.ts';

/*
 * Booth among the devices of the band (design/44 §4). It hears what they say and says it on. When it runs the service itself,
 * without the hub or in the demo, it is Booth that tells them where the band is and takes the changes that somebody says for
 * everyone.
 */

/** Not the band page's own name: both may be open in one browser, and one is not the other. */
const DEVICE = 'ordo.band.booth';
const KEY = 'ordo.band.key';
const LOOK_AGAIN_MS = 60_000;

/** This computer's name in the talk; the page of the band on the same computer is another one. */
export function boothDevice(): string {
  let id = localStorage.getItem(DEVICE);
  if (!id?.startsWith('booth')) {
    id = `booth${newId().replace(/\W/g, '').slice(0, 11)}`;
    localStorage.setItem(DEVICE, id);
  }
  return id;
}

/** Booth decides here: no hub does. */
const decides = (): boolean => demoWithoutHub() || useLive.getState().authority !== 'hub';

let taking: ((w: Extract<BandWord, { k: 'change' }>) => void) | undefined;

/** Booth changes a song of the running service for everyone, as an iPad does: everybody reads who it was (LIVE-3). */
export function changeForBand(item: string, change: BandSaid): void {
  const { talk } = useBand.getState();
  const { state } = useLive.getState();
  const plan = state.mode === 'live' ? state.resolved?.playlist : undefined;
  const it = plan?.items.find((x) => x.id === item);
  if (!talk || !plan || it?.kind !== 'presentation') return;
  const w = talk.say({
    k: 'change',
    run: plan.id,
    item,
    change: change as never,
    was: wasOf(it as SongItem, change) as never,
  });
  if (w.k === 'change') taking?.(w);
}

/** Another order in the running service, also of the song that is on: what is up has to be in it (LIVE-3). */
export function arrangeLive(item: string, sections: string[] | null): void {
  const { state } = useLive.getState();
  const cue = state.live === undefined ? undefined : state.cues[state.live];
  if (sections && cue?.itemId === item && cue.sectionId && !isTitleSectionId(cue.sectionId)) {
    if (!sections.includes(cue.sectionId)) {
      toast('That section is on the screens now. It can be taken out once another one is up.', 'warn');
      return;
    }
  }
  if (useBand.getState().talk) changeForBand(item, { sections });
  else controller()?.arrangeItem(item, sections);
}

let toRehearse: string | undefined;
/** This plan goes live as a rehearsal (REH-1): it is one before anything is put on. */
export function rehearseNext(plan: string | undefined): void {
  toRehearse = plan;
}

let running: (() => void) | undefined;
let asking: Promise<void> | undefined;

/** Notes, marks and what was played, as they are now. */
export function refreshBand(): Promise<void> {
  asking ??= ask().finally(() => {
    asking = undefined;
  });
  return asking;
}
async function ask(put: BandPut[] = []): Promise<void> {
  const songs = Object.fromEntries(
    useLibrary
      .getState()
      .data.presentations.filter((p) => p.kind === 'song')
      .map((p) => [p.id, p.rev]),
  );
  try {
    const b = await api<BandBundle>(BAND_ROUTES.sync, {
      method: 'POST',
      json: { songs, put, device: boothDevice() },
    });
    useBand.setState((s) => ({ docs: b.docs, played: b.played, v: s.v + 1 }));
  } catch (e) {
    // Away, or this sign-in is not the band's: it is asked again.
    if (put.length) throw e;
    if (!(e instanceof ApiFailure)) log('warn', `the band's notes could not be read: ${String(e)}`);
  }
}
/** What practices and services have left to decide (REH-3, AFTER-1). */
export async function refreshLeft(): Promise<void> {
  try {
    useBand.setState({ left: await api<BandLeft[]>(BAND_ROUTES.records) });
  } catch {
    // Away: asked again with the rest.
  }
}
/** Writes a note, a mark or "wrong here" for everyone. */
export const putBand = (p: Pick<BandPut, 'kind' | 'id' | 'data'> & { who?: BandWho; gone?: boolean }) =>
  ask([
    {
      kind: p.kind,
      id: p.id,
      who: p.who ?? 'all',
      base: useBand.getState().docs.find((d) => d.kind === p.kind && d.id === p.id)?.rev ?? 0,
      data: p.data,
      ...(p.gone ? { gone: true } : {}),
    },
  ]);
export const wrongHere = (docs: readonly BandDoc[], song: string): { doc: BandDoc; data: BandWrong }[] =>
  docs.flatMap((doc) => {
    const data = doc.gone ? undefined : dataOf(doc, 'wrong' as BandKind);
    return data && (data as BandWrong).song === song ? [{ doc, data: data as BandWrong }] : [];
  });

export function startBand(): () => void {
  if (running) return () => undefined;
  let over = false;
  let talk: BandTalk | undefined;
  let last = '';
  let due = false;
  const tell = () => {
    due = false;
    if (over || !talk || !decides()) return;
    const { state, stateKnown } = useLive.getState();
    if (!stateKnown && !demoWithoutHub()) return;
    const live = bandLiveOf(state);
    const text = JSON.stringify(live);
    if (text === last) return;
    // A Booth that runs nothing has nothing to say of a service that another computer may run.
    if (!last && !live.from) return;
    last = text;
    talk.say({ k: 'live', seq: state.seq, live });
  };
  /** After the GO is out: a chart is never what a screen waits for (ALL-10). */
  const look = () => {
    if (due) return;
    due = true;
    setTimeout(tell, 0);
  };
  const take = (w: Extract<BandWord, { k: 'change' }>) => {
    const { state } = useLive.getState();
    const plan = state.mode === 'live' ? state.resolved?.playlist : undefined;
    if (!talk || !decides() || plan?.id !== w.run || talk.room.tookOf(w.id)) return;
    const it = plan.items.find((x) => x.id === w.item);
    const c = controller();
    if (it?.kind !== 'presentation' || !c)
      return void talk.say({ k: 'took', of: w.id, no: 'This song is not in the service.' });
    const { sections, skipped, ...said } = w.change;
    if (Object.keys(said).length) c.bandItem(w.item, changedBand(it.band, said) ?? null);
    if (sections !== undefined) c.arrangeItem(w.item, sections);
    if (skipped !== undefined) c.skipItem(w.item, skipped);
    talk.say({ k: 'took', of: w.id });
  };
  taking = take;
  const heard = (words: readonly BandWord[]) => {
    for (const w of words) {
      if (w.k === 'change') take(w);
      if (w.k === 'want') {
        const p = songById(w.song);
        if (p && p.rev >= w.rev) talk?.say({ k: 'song', song: songOf(p) });
      }
    }
  };
  const bump = () => {
    if (talk) useBand.setState((s) => ({ v: s.v + 1, now: talk!.room.now(Date.now()) }));
  };
  const make = (legacy: boolean) => {
    if (over) return;
    const me = boothDevice();
    const channel = legacy ? new BroadcastChannel(BAND_CHANNEL) : undefined;
    talk = new BandTalk({
      me,
      by: () => useSession.getState().me?.person?.name ?? 'Booth',
      hub: (h) => {
        if (!channel) return hubPath(h, me);
        channel.onmessage = (ev) => {
          const m = ev.data as { words?: unknown[]; ask?: true; poke?: true };
          if (m.words) h.onWords(m.words);
          if (m.poke) h.onPoke();
          // Somebody opened the band's page: they hear all there is.
          if (m.ask && talk) channel.postMessage({ words: talk.room.all() });
        };
        queueMicrotask(() => h.onHello({ words: [], hub: Date.now() }));
        return {
          send: async (words) => {
            channel.postMessage({ words });
            return true;
          },
          close: () => channel.close(),
        };
      },
      key: localStorage.getItem(KEY) ?? undefined,
      onKey: (k) => localStorage.setItem(KEY, k),
      onChange: bump,
      onHeard: heard,
      onPoke: () => void refreshBand(),
      onHub: (hub) => {
        useBand.setState({ hub });
        if (hub) {
          void refreshBand();
          void refreshLeft();
        }
      },
      links: !legacy,
    });
    useBand.setState({ talk });
    look();
  };
  void demoHubMode().then((m) => make(m === 'legacy' && demoWithoutHub()));
  const off = useLive.subscribe((s, was) => {
    // The hub writes down what was played once the service has ended.
    if (was.state.mode === 'live' && s.state.mode !== 'live') setTimeout(() => void refreshLeft(), 1500);
    if (toRehearse && s.state.mode === 'live' && s.state.resolved?.playlist.id === toRehearse) {
      toRehearse = undefined;
      controller()?.rehearse(true);
    }
    if (s.state !== was.state || s.authority !== was.authority) look();
  });
  // For who runs services here; an iPad that only prepares has no Live page either.
  const offEnd = controller()?.role === 'operate' ? watchEnd() : undefined;
  const again = setInterval(() => void refreshBand(), LOOK_AGAIN_MS);
  running = () => {
    over = true;
    taking = undefined;
    off();
    offEnd?.();
    clearInterval(again);
    talk?.close();
    useBand.setState({ talk: undefined, hub: false });
    running = undefined;
  };
  return () => running?.();
}

/** A song as the running service has it, else as the library has it. */
function songById(id: string) {
  const p =
    useLive.getState().state.resolved?.presentations[id] ??
    useLibrary.getState().data.presentations.find((x) => x.id === id);
  return p?.kind === 'song' ? p : undefined;
}
