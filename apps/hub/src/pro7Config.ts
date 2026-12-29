import {
  decksOf,
  type MidiPreset,
  newId,
  type Playlist,
  type Presentation,
  type Slide,
  stageTimerLike,
} from '@ordo/domain';
import type {
  Pro7Config,
  Pro7Macro,
  Pro7MacroUse,
  Pro7MusicRef,
  Pro7MusicUse,
  Pro7Timer,
  Pro7TimerUse,
} from '@ordo/importers';
import type { Pro7LoopOffer } from '@ordo/protocol';
import type { Library } from './library.ts';
import { loopOffers, musicIdOf } from './pro7Music.ts';

/** The most the settings keep (`SurfaceSettings.midiPresets`, `messagePresets`) and a trigger's cues. */
const MIDI_PRESETS_MAX = 64;
const MESSAGES_MAX = 200;
const CUES_MAX = 8;
/** The internal settings row with the macros of the last imported Configuration (not part of the API). */
const MACROS_KEY = 'pro7-macros';

const presetId = (uuid: string) => `pro7-macro-${uuid}`;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export type Pro7Added = {
  lightingPresets: string[];
  stageLooks: string[];
  messages: string[];
  ccliLicense?: true;
};

/**
 * ProPresenter's Configuration in ordo: what it has a place for goes into the settings (`apply`), and its macros
 * are kept, so slides imported then or later do what their macros did (`link`).
 */
export class Pro7Configuration {
  private lib: Library;
  constructor(lib: Library) {
    this.lib = lib;
  }

  /** Adds to the settings only: what is there already, by id or name, keeps the venue's changes. */
  apply(config: Pro7Config, maySet: boolean, log: (m: string) => void): Pro7Added | undefined {
    if (!maySet) {
      log(
        "[warn] ProPresenter's Configuration was not taken over: it changes the settings, which needs someone signed in to run services",
      );
      return undefined;
    }
    const added: Pro7Added = { lightingPresets: [], stageLooks: [], messages: [] };
    if (config.macros.length) this.lib.putInternal(MACROS_KEY, config.macros);

    const surfaces = this.lib.getSetting('surfaces');
    const midiPresets = [...surfaces.midiPresets];
    const messagePresets = [...surfaces.messagePresets];
    const full: string[] = [];
    for (const m of config.macros) {
      if (!m.cues.length || presetFor(midiPresets, m)) continue;
      if (midiPresets.length >= MIDI_PRESETS_MAX) {
        full.push(m.name);
        continue;
      }
      midiPresets.push({ id: presetId(m.uuid), name: m.name, cues: m.cues });
      added.lightingPresets.push(m.name);
    }
    for (const text of config.messages) {
      if (messagePresets.some((x) => same(x, text))) continue;
      if (messagePresets.length >= MESSAGES_MAX) {
        full.push(text);
        continue;
      }
      messagePresets.push(text);
      added.messages.push(text);
    }
    if (added.lightingPresets.length || added.messages.length)
      this.lib.putSetting('surfaces', { ...surfaces, midiPresets, messagePresets }, 'pro7-import');
    if (full.length) log(`[warn] not added, the list in Settings is full: ${full.join(', ')}`);

    const looks = this.lib.getSetting('looks');
    const fresh = config.stageLooks.filter((l) => !looks.some((x) => x.id === l.id));
    if (fresh.length) {
      this.lib.putSetting('looks', [...looks, ...fresh], 'pro7-import');
      added.stageLooks = fresh.map((l) => l.name);
    }

    const general = this.lib.getSetting('general');
    if (config.ccliLicense && !general.ccliLicense) {
      this.lib.putSetting('general', { ...general, ccliLicense: config.ccliLicense }, 'pro7-import');
      added.ccliLicense = true;
    }

    if (added.lightingPresets.length) log(`added lighting preset(s): ${added.lightingPresets.join(', ')}`);
    if (added.stageLooks.length) log(`added stage look(s): ${added.stageLooks.join(', ')}`);
    if (added.messages.length) log(`added ${added.messages.length} message(s)`);
    if (added.ccliLicense) log('added the CCLI license number');
    if (midiPresets.length && !surfaces.midiEnabled && config.macros.some((m) => m.cues.length))
      log('[warn] MIDI is off, so no lighting is sent. Turn it on in Settings → MIDI.');
    return added;
  }

  /**
   * Give the slides and playlist items of an import what their macros did in ProPresenter. What plays music around the
   * service can become a loop, which is somebody's to say: those are the offers.
   */
  link(
    result: {
      presentations: Presentation[];
      playlists: Playlist[];
      macroUses?: Pro7MacroUse[];
      musicUses?: Pro7MusicUse[];
      timerUses?: Pro7TimerUse[];
      /** The music playlists that this import brings. */
      music?: readonly { uuid: string; name: string }[];
    },
    log: (m: string) => void,
  ): Pro7LoopOffer[] {
    const uses = result.macroUses ?? [];
    const own = result.musicUses ?? [];
    const counts = result.timerUses ?? [];
    if (!uses.length && !own.length && !counts.length) return [];
    const surfaces = this.lib.getSetting('surfaces');
    const presets = surfaces.midiPresets;
    const macros = this.lib.getInternal<Pro7Macro[]>(MACROS_KEY)?.map(withMusicOf);
    const slides = new Map<string, Slide>();
    const first = new Map<string, string>();
    for (const p of result.presentations)
      for (const s of p.sections)
        for (const slide of s.slides) {
          slides.set(slide.id, slide);
          if (!first.has(p.id)) first.set(p.id, slide.id);
        }

    const plays = new Map<string, Pro7MusicRef>();
    const clears = new Set<string>();
    /** The library's music playlist for one of ProPresenter's: what it is or will be under. */
    const lists = this.lib.getSetting('music') ?? [];
    const listOf = (ref: Pro7MusicRef): string | undefined => {
      const coming = result.music?.find((m) => (ref.uuid ? m.uuid === ref.uuid : same(m.name, ref.name)));
      const id = musicIdOf(ref.uuid || coming?.uuid || '');
      if (coming?.uuid || lists.some((l) => l.id === id)) return id;
      return lists.find((l) => same(l.name, ref.name))?.id;
    };
    /** A slide does to the music what it did there. Starting some goes before fading what played. */
    const toMusic = (slideId: string, ref: Pro7MusicRef | undefined, fades: boolean): void => {
      const slide = slides.get(slideId);
      const play = ref && listOf(ref);
      if (!slide) return;
      if (play) slide.onShow = { music: { play } };
      else if (fades && !slide.onShow?.music) slide.onShow = { music: { fade: true } };
    };
    /** Who starts it, for what is said when it is not known here. */
    const starters: { presentationId: string; by: string; name: string; done: boolean }[] = [];
    for (const u of own) {
      toMusic(u.slideId, u.plays, u.clears === true);
      if (u.clears) clears.add(u.presentationId);
      if (!u.plays) continue;
      plays.set(u.presentationId, u.plays);
      starters.push({
        presentationId: u.presentationId,
        by: 'a slide',
        name: u.plays.name,
        done: !!listOf(u.plays),
      });
    }
    /** By presentation: its stage timer, from the first slide of it that starts one. */
    const timers = new Map<string, { slideId: string; timer: Pro7Timer }>();
    const order = new Map([...slides.keys()].map((id, i) => [id, i]));
    const starts = (u: { presentationId: string; slideId: string }, timer: Pro7Timer) => {
      const has = timers.get(u.presentationId);
      if (!has || order.get(u.slideId)! < order.get(has.slideId)!)
        timers.set(u.presentationId, { slideId: u.slideId, timer });
    };
    const started = counts.filter((u) => slides.has(u.slideId)).map((u) => ({ ...u, by: 'a slide' }));
    const countdowns = new Map<string, string>();
    const stops = new Set<string>();
    const unknown = new Set<string>();
    const older = new Set<string>();
    const lost = new Map<string, string[]>();
    let lit = 0;
    for (const use of uses) {
      const slide = slides.get(use.slideId);
      if (!slide) continue;
      const macro = macros?.find((m) => m.uuid === use.uuid) ?? macros?.find((m) => same(m.name, use.name));
      const preset = presetFor(presets, use);
      if (preset) {
        addTrigger(slide, preset, presets);
        lit++;
      }
      if (!macro) {
        if (!preset) unknown.add(use.name || use.uuid);
        continue;
      }
      const missing = [...macro.lost];
      if (macro.cues.length && !preset) missing.push('its lighting preset, which was deleted');
      if (macro.clearsBackground && !slide.backgroundMediaId) slide.clearBackground = true;
      if (macro.clearsMessages) stops.add(use.presentationId);
      toMusic(use.slideId, macro.plays, macro.clearsMusic === true);
      if (macro.clearsMusic) clears.add(use.presentationId);
      if (macro.plays) {
        plays.set(use.presentationId, macro.plays);
        starters.push({
          presentationId: use.presentationId,
          by: `macro "${macro.name}"`,
          name: macro.plays.name,
          done: !!listOf(macro.plays),
        });
      }
      if (macro.timer)
        started.push({
          presentationId: use.presentationId,
          slideId: use.slideId,
          timer: macro.timer,
          by: `macro "${macro.name}"`,
        });
      // Kept by an ordo before 0.45.0, which did not read how long its timers are.
      if (missing.some((l) => l.startsWith('timer "'))) older.add(macro.name);
      if (macro.countdownTo) {
        // An item's countdown starts as the item is entered, so only its first slide's macro is one.
        if (first.get(use.presentationId) === use.slideId)
          countdowns.set(use.presentationId, macro.countdownTo);
        else missing.push(`the countdown to ${macro.countdownTo}, which is not on the first slide`);
      }
      if (missing.length) lost.set(macro.name, missing);
    }

    for (const u of started) starts(u, u.timer);
    const extra = new Set<string>();
    for (const u of started) {
      const has = timers.get(u.presentationId)!.timer;
      if (has.lengthMs !== u.timer.lengthMs || has.overruns !== u.timer.overruns)
        extra.add(
          `${u.by} starts the timer "${u.timer.name}": not imported, as "${has.name}" starts before it`,
        );
    }
    // Before the countdowns, so that an item keeps the timer that is its own.
    let timed = 0;
    for (const pl of result.playlists)
      for (const it of pl.items) {
        const t = timers.get(decksOf(it)[0]?.presentationId ?? '');
        if (!t) continue;
        // Imported playlists have no loops of their own (design/37): this deck is the item.
        if (it.kind !== 'presentation') continue;
        const song = result.presentations.find((p) => p.id === it.presentationId)?.kind === 'song';
        it.stageTimer = {
          lengthMs: t.timer.lengthMs,
          ...(first.get(it.presentationId) !== t.slideId ? { startSlideId: t.slideId } : {}),
          ...(t.timer.overruns ? {} : { pastZero: false as const }),
          ...(song ? {} : { warn: true as const }),
        };
        timed++;
      }
    let counted = 0;
    for (const pl of result.playlists) counted += addCountdowns(pl, countdowns, stops);
    if (lit) log(`${lit} slide(s) send a lighting preset, as their ProPresenter macro did`);
    if (lit && !surfaces.midiEnabled)
      log('[warn] MIDI is off, so no lighting is sent. Turn it on in Settings → MIDI.');
    if (counted) log(`${counted} playlist item(s) show a countdown, as a ProPresenter macro did`);
    if (timed) log(`${timed} playlist item(s) have a stage timer, as in ProPresenter`);
    for (const l of extra) log(`[info] ${l}`);
    const imported = new Map(result.presentations.map((p) => [p.id, p]));
    const looped = new Set<string>();
    const offers = result.playlists.flatMap((pl) =>
      loopOffers(pl, (id) => imported.get(id), { plays, clears, countdowns }).map((o) => {
        for (const id of [...o.take, ...o.drop]) looped.add(at(pl, id));
        return { playlistId: pl.id, ...o };
      }),
    );
    for (const s of new Map(
      starters.filter((s) => !s.done && !looped.has(s.presentationId)).map((s) => [`${s.by} ${s.name}`, s]),
    ).values())
      log(
        `[info] ${s.by} starts the music "${s.name}": not imported. For that, the file Audio of ProPresenter's Playlists folder is needed first`,
      );
    for (const [name, what] of lost) log(`[info] macro "${name}": not imported: ${what.join(', ')}`);
    if (older.size)
      log(
        `[warn] timers not imported: ${[...older].map((n) => `"${n}"`).join(', ')}. Import a .zip of ProPresenter's Configuration folder again, then this again.`,
      );
    if (unknown.size) {
      const names = [...unknown].slice(0, 20).map((n) => `"${n}"`);
      log(
        `[warn] macros not imported: ${names.join(', ')}${unknown.size > 20 ? ' and more' : ''}. ${
          macros ? 'Import' : 'ordo does not know what they do: import'
        } a .zip of ProPresenter's${macros ? ' current' : ''} Configuration folder, then this again.`,
      );
    }
    return offers;
  }
}

/** The presentation an item shows; '' for one that shows none. */
function at(pl: Playlist, itemId: string): string {
  const it = pl.items.find((x) => x.id === itemId);
  return (it && decksOf(it)[0]?.presentationId) ?? '';
}

/** A macro kept by an ordo before 0.42.0 has what it does to the music in words only. */
function withMusicOf(m: Pro7Macro): Pro7Macro {
  const played = m.lost.map((l) => /^audio playlist "(.+)"$/.exec(l)?.[1]).find((n) => n !== undefined);
  const cleared = m.lost.some((l) => l === 'clearing audio' || l === 'clearing all');
  if (!played && !cleared) return m;
  return {
    ...m,
    ...(played && !m.plays ? { plays: { uuid: '', name: played } } : {}),
    ...(cleared ? { clearsMusic: true } : {}),
    lost: m.lost.filter((l) => l !== 'clearing audio' && !l.startsWith('audio playlist "')),
  };
}

/** The lighting preset of a macro: the one made from it, else one the venue gave its name. */
function presetFor(
  presets: readonly MidiPreset[],
  m: { uuid: string; name: string },
): MidiPreset | undefined {
  return (
    presets.find((p) => !!m.uuid && p.id === presetId(m.uuid)) ??
    presets.find((p) => !!m.name && same(p.name, m.name))
  );
}

/** A slide has one trigger: with a second macro, or MIDI of its own, it holds the commands of both. */
function addTrigger(slide: Slide, preset: MidiPreset, presets: readonly MidiPreset[]): void {
  const has = slide.midi;
  if (!has) {
    slide.midi = { kind: 'preset', presetId: preset.id };
    return;
  }
  const before = has.kind === 'cues' ? has.cues : (presets.find((p) => p.id === has.presetId)?.cues ?? []);
  const cues = [...before, ...preset.cues].map((c) => ({ ...c, id: newId() }));
  slide.midi = { kind: 'cues', cues: cues.slice(0, CUES_MAX) };
}

/**
 * ProPresenter leaves a countdown on the screens until something clears its messages; ordo takes it off with the item
 * that started it. So the items up to the one that clears it get it too; where nothing does, the next item only.
 */
function addCountdowns(pl: Playlist, countdowns: Map<string, string>, stops: Set<string>): number {
  let n = 0;
  // Imported playlists have no loops of their own (design/37): a deck here is always an item.
  const at = (i: number) => {
    const it = pl.items[i];
    return it?.kind === 'presentation' ? it : undefined;
  };
  pl.items.forEach((_, start) => {
    const to = countdowns.get(at(start)?.presentationId ?? '');
    if (!to) return;
    let end = start + 1;
    const ends = (i: number) => {
      const id = at(i)?.presentationId;
      return !!id && (stops.has(id) || countdowns.has(id));
    };
    while (end < pl.items.length && !ends(end)) end++;
    if (end === pl.items.length) {
      end = start + 1;
      while (end < pl.items.length && !at(end)) end++;
      end++;
    }
    for (let i = start; i < end; i++) {
      const it = at(i);
      if (!it || it.countdownTimer) continue;
      it.countdownTimer = { kind: 'countdownTo', timeOfDay: to };
      it.stageTimer ??= stageTimerLike(it.countdownTimer);
      n++;
    }
  });
  return n;
}
