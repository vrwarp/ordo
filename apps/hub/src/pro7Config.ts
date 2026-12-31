import {
  type MidiCue,
  type MidiPreset,
  type Playlist,
  type Presentation,
  type SectionsOffer,
  servicePartsOf,
  type Slide,
  stageTimerLike,
  type TriggerAction,
  withOfferedSections,
} from '@ordo/domain';
import {
  type Pro7Config,
  type Pro7Macro,
  type Pro7MacroUse,
  type Pro7MidiUse,
  type Pro7MusicRef,
  type Pro7MusicUse,
  type Pro7Timer,
  type Pro7TimerUse,
  sha256Hex,
} from '@ordo/importers';
import type { Pro7LoopOffer } from '@ordo/protocol';
import type { Library } from './library.ts';
import { loopOffers, musicIdOf, showsNothing, slidesOf } from './pro7Music.ts';
import {
  deckIdOf,
  doesAny,
  groupBy,
  headingSections,
  itemActions,
  ofSlide,
  type Pro7Deck,
  type Pro7Unit,
  rowActions,
} from './pro7Sections.ts';

/** The most the settings keep (`SurfaceSettings.midiPresets`, `messagePresets`). */
const MIDI_PRESETS_MAX = 64;
const MESSAGES_MAX = 200;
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
 * are kept, so playlists imported then or later do what their macros did (`link`).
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
      const step = stepOf(m.name);
      midiPresets.push({ id: presetId(m.uuid), name: m.name, cues: m.cues, ...(step ? { step } : {}) });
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
   * What an import's slides did in ProPresenter, as triggers in its playlists (design/47 §8): a deck that was there for that
   * alone becomes a trigger row, and what the first slide of another deck did is what its item does. Two things are
   * somebody's to say, and only offered: the loops around the service, and headings as sections.
   */
  link(result: Pro7Linkable, maySet: boolean, log: (m: string) => void): Pro7Linked {
    const none: Pro7Linked = { loops: [], gone: new Set() };
    const uses = result.macroUses ?? [];
    const own = result.musicUses ?? [];
    const counts = result.timerUses ?? [];
    const midi = result.midiUses ?? [];
    if (!uses.length && !own.length && !counts.length && !midi.length) return none;
    const surfaces = this.lib.getSetting('surfaces');
    let presets = surfaces.midiPresets;
    const macros = this.lib.getInternal<Pro7Macro[]>(MACROS_KEY)?.map(withMusicOf);
    const looks = this.lib.getSetting('looks');
    /** The library's music playlist for one of ProPresenter's: what it is or will be under. */
    const lists = this.lib.getSetting('music') ?? [];
    const listOf = (ref: Pro7MusicRef): string | undefined => {
      const coming = result.music?.find((m) => (ref.uuid ? m.uuid === ref.uuid : same(m.name, ref.name)));
      const id = musicIdOf(ref.uuid || coming?.uuid || '');
      if (coming?.uuid || lists.some((l) => l.id === id)) return id;
      return lists.find((l) => same(l.name, ref.name))?.id;
    };
    /** A lighting preset for the MIDI that a slide sends by itself. */
    const presetOf = (cues: MidiCue[]): MidiPreset | undefined => {
      const says = (c: readonly MidiCue[]) =>
        JSON.stringify(c.map(({ channel, type, number, value }) => [channel, type, number, value]));
      const has = presets.find((p) => says(p.cues) === says(cues));
      if (has || !maySet || presets.length >= MIDI_PRESETS_MAX) return has;
      const name = `MIDI ${cues.map((c) => c.number).join(', ')}, channel ${cues[0]!.channel}`;
      const preset = { id: `pro7-midi-${sha256Hex(says(cues)).slice(0, 32)}`, name, cues };
      presets = [...presets, preset];
      this.lib.putSetting('surfaces', { ...surfaces, midiPresets: presets }, 'pro7-import');
      log(`added lighting preset(s): ${name}`);
      return preset;
    };

    const plays = new Map<string, Pro7MusicRef>();
    const clears = new Set<string>();
    const countdowns = new Map<string, string>();
    const stops = new Set<string>();
    const unknown = new Set<string>();
    const older = new Set<string>();
    const lost = new Map<string, string[]>();
    const lose = (name: string, what: string) => lost.set(name, [...(lost.get(name) ?? []), what]);
    /** Who starts music, for what is said when it is not known here. */
    const starters: { presentationId: string; by: string; name: string; done: boolean }[] = [];
    const late: string[] = [];
    const extra = new Set<string>();
    const by = <T extends { slideId: string }>(of: readonly T[]) => groupBy(of, (u) => u.slideId);
    const [macrosAt, musicAt, timersAt, midiAt] = [by(uses), by(own), by(counts), by(midi)];

    /** What one slide does, macro by macro, and then what it does without one. */
    const unitsOf = (p: Presentation, slide: Slide): Pro7Unit[] => {
      const out: Pro7Unit[] = [];
      const music = (by: string, ref: Pro7MusicRef | undefined, fades: boolean): TriggerAction[] => {
        const play = ref && listOf(ref);
        if (fades) clears.add(p.id);
        if (ref) {
          plays.set(p.id, ref);
          starters.push({ presentationId: p.id, by, name: ref.name, done: !!play });
        }
        // Starting some goes before fading what played.
        return play ? [{ do: 'music', play }] : fades ? [{ do: 'music' }] : [];
      };
      const timer = (t: Pro7Timer): TriggerAction => ({
        do: 'stageTimer',
        lengthMs: t.lengthMs,
        ...(t.overruns ? {} : { pastZero: false as const }),
        ...(p.kind === 'song' ? {} : { warn: true as const }),
      });
      for (const use of macrosAt.get(slide.id) ?? []) {
        const macro = macros?.find((m) => m.uuid === use.uuid) ?? macros?.find((m) => same(m.name, use.name));
        const preset = presetFor(presets, use);
        const name = macro?.name || use.name || use.uuid;
        const unit: Pro7Unit = { id: use.uuid || name, name, actions: [] };
        out.push(unit);
        if (preset) unit.actions.push({ do: 'lights', presetId: preset.id });
        if (!macro) {
          if (!preset) {
            unknown.add(name);
            unit.unknown = true;
          }
          continue;
        }
        for (const l of macro.lost) if (!lost.get(name)?.includes(l)) lose(name, l);
        if (macro.cues.length && !preset) lose(name, 'its lighting preset, which was deleted');
        if (macro.clearsBackground) {
          if (!slide.backgroundMediaId) slide.clearBackground = true;
          unit.actions.push({ do: 'clear', what: 'background' });
        }
        if (macro.clearsMessages) {
          stops.add(p.id);
          unit.actions.push({ do: 'clear', what: 'messages' });
        }
        if (macro.stageLook) {
          const { id, name: look } = macro.stageLook;
          if (looks.some((l) => l.id === id)) unit.actions.push({ do: 'stageLook', lookId: id });
          else lose(name, `stage layout "${look}", which is not in ordo`);
        }
        unit.actions.push(...music(`macro "${name}"`, macro.plays, macro.clearsMusic === true));
        if (macro.timer) unit.actions.push(timer(macro.timer));
        if (macro.countdownTo)
          unit.actions.push({
            do: 'countdown',
            timer: { kind: 'countdownTo', timeOfDay: macro.countdownTo },
          });
        // Kept by an ordo before 0.45.0, which did not read how long its timers are.
        if (macro.lost.some((l) => l.startsWith('timer "'))) older.add(name);
      }
      const bare: TriggerAction[] = [];
      for (const m of midiAt.get(slide.id) ?? []) {
        const preset = presetOf(m.cues);
        if (preset) bare.push({ do: 'lights', presetId: preset.id });
        else log(`[warn] ${p.title}: the MIDI of a slide was not imported: it needs a lighting preset`);
      }
      for (const m of musicAt.get(slide.id) ?? []) bare.push(...music('a slide', m.plays, m.clears === true));
      for (const t of timersAt.get(slide.id) ?? []) bare.push(timer(t.timer));
      if (bare.length) out.push({ id: `slide ${JSON.stringify(bare)}`, name: '', actions: bare });
      return out;
    };

    const decks = new Map<string, Pro7Deck>();
    for (const p of result.presentations) {
      const deck: Pro7Deck = { units: [], song: p.kind === 'song', trigger: false };
      const slides = slidesOf(p);
      const at = slides.map((s) => unitsOf(p, s));
      // Of a trigger deck, the slide that does something is the one.
      const first = showsNothing(p)
        ? Math.max(
            0,
            at.findIndex((u) => u.length > 0),
          )
        : 0;
      deck.units = at[first] ?? [];
      deck.trigger = showsNothing(p) && deck.units.length > 0;
      if (deck.trigger && slides[first]!.clearBackground && !doesAny(deck.units, 'clear'))
        deck.units.push({ id: 'clear', name: '', actions: [{ do: 'clear', what: 'background' }] });
      at.forEach((units, i) => {
        if (i === first || !units.length) return;
        const timers = units.flatMap((u) => u.actions.filter((a) => a.do === 'stageTimer'));
        // The timer is the deck's, so it begins with it. Everything else would happen at the wrong time.
        if (timers.length && !doesAny(deck.units, 'stageTimer') && !deck.timer && !deck.trigger) {
          deck.timer = timers[0]!;
          extra.add(`"${p.title}": its stage timer starts with the item, not at slide ${i + 1}`);
        }
        const names = units.filter((u) => u.actions.some((a) => a.do !== 'stageTimer' && !ofSlide(a)));
        for (const u of names)
          late.push(`${u.name ? `macro "${u.name}"` : 'what it does'} on slide ${i + 1} of "${p.title}"`);
      });
      const to = deck.units.flatMap((u) => u.actions).find((a) => a.do === 'countdown');
      if (to?.timer.kind === 'countdownTo') countdowns.set(p.id, to.timer.timeOfDay);
      const timers = deck.units.flatMap((u) =>
        u.actions.flatMap((a) => (a.do === 'stageTimer' ? [a.lengthMs] : [])),
      );
      if (new Set(timers).size > 1)
        extra.add(`"${p.title}" starts ${timers.length} timers at once: only the first is imported`);
      decks.set(p.id, deck);
    }

    // Before anything is a row: a loop is found by its decks.
    const imported = new Map(result.presentations.map((p) => [p.id, p]));
    const looped = new Set<string>();
    const loops = result.playlists.flatMap((pl) =>
      loopOffers(pl, (id) => imported.get(id), { plays, clears, countdowns }).map((o) => {
        for (const id of [...o.take, ...o.drop]) looped.add(deckIdOf(pl.items.find((x) => x.id === id)));
        return { playlistId: pl.id, ...o };
      }),
    );
    // The timers before the countdowns, so that an item keeps the timer that is its own.
    let timed = 0;
    let counted = 0;
    let lit = 0;
    const gone = new Set<string>();
    const rows = new Map<string, Pro7Unit[]>();
    for (const pl of result.playlists) {
      for (const it of pl.items) {
        const deck = decks.get(deckIdOf(it));
        // Imported playlists have no loops of their own (design/37): a deck here is always an item.
        if (it.kind !== 'presentation' || !deck || deck.trigger) continue;
        const timer = deck.timer ?? deck.units.flatMap((u) => u.actions).find((a) => a.do === 'stageTimer');
        if (timer) {
          const { do: _d, ...spec } = timer;
          it.stageTimer = spec;
          timed++;
        }
      }
      counted += addCountdowns(
        pl,
        (id) => (decks.get(id)?.trigger ? undefined : countdowns.get(id)),
        (id) => stops.has(id) || countdowns.has(id),
      );
      pl.items = pl.items.map((it) => {
        const deck = decks.get(deckIdOf(it));
        if (it.kind !== 'presentation' || !deck?.units.length) return it;
        if (doesAny(deck.units, 'lights')) lit++;
        if (deck.trigger) {
          gone.add(it.presentationId);
          rows.set(it.id, deck.units);
          const title =
            deck.units.flatMap((u) => u.name || []).join(', ') || imported.get(it.presentationId)!.title;
          return {
            id: it.id,
            kind: 'trigger',
            title: title.slice(0, 200),
            actions: rowActions(deck.units),
            ...(it.skipped ? { skipped: true } : {}),
          };
        }
        const trigger = itemActions(deck.units);
        return trigger.length ? { ...it, trigger } : it;
      });
    }
    const sections = headingSections(
      result.playlists,
      decks,
      servicePartsOf(this.lib.getSetting('serviceParts')),
      rows,
    );
    const steps = presets.flatMap((p) => {
      const step = p.step ? undefined : stepOf(p.name);
      const used = sections?.offer.parts.some((x) => x.presetId === p.id);
      return step && used ? [{ presetId: p.id, step }] : [];
    });
    // What somebody agreed to once is not asked again.
    if (sections && !sections.ask) {
      result.playlists.forEach((pl, i) => {
        const to = sections.offer.playlists.find((x) => x.playlistId === pl.id);
        const next = to && withOfferedSections(pl, to);
        if (next) result.playlists[i] = next;
      });
      log('the headings are sections, as in the import before');
    }

    if (!result.playlists.length && [...decks.values()].some((d) => d.units.length > 0))
      log(
        '[info] what these slides set off (macros, MIDI, music, timers) belongs to a playlist in ordo: import that to have it',
      );
    if (lit) log(`${lit} playlist item(s) send a lighting preset, as in ProPresenter`);
    if (lit && !surfaces.midiEnabled)
      log('[warn] MIDI is off, so no lighting is sent. Turn it on in Settings → MIDI.');
    if (gone.size) log(`${gone.size} deck(s) without anything to show are trigger rows in the playlist`);
    if (counted) log(`${counted} playlist item(s) show a countdown, as a ProPresenter macro did`);
    if (timed) log(`${timed} playlist item(s) have a stage timer, as in ProPresenter`);
    for (const l of extra) log(`[info] ${l}`);
    if (late.length)
      log(
        `[info] not imported, as in ordo this happens when an item starts: ${late.slice(0, 20).join('; ')}${late.length > 20 ? ` and ${late.length - 20} more` : ''}`,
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
    return { loops, gone, ...(sections?.ask ? { sections: { ...sections.offer, steps } } : {}) };
  }
}

/** What an import has to say about its slides and playlists. */
export type Pro7Linkable = {
  presentations: Presentation[];
  playlists: Playlist[];
  macroUses?: Pro7MacroUse[];
  musicUses?: Pro7MusicUse[];
  timerUses?: Pro7TimerUse[];
  midiUses?: Pro7MidiUse[];
  /** The music playlists that this import brings. */
  music?: readonly { uuid: string; name: string }[];
};
export type Pro7Linked = {
  loops: Pro7LoopOffer[];
  sections?: SectionsOffer;
  /** The decks that are trigger rows now: they are not saved. */
  gone: ReadonlySet<string>;
};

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

/** Whether a macro's name says that it moves the lights one on or back (design/47 §5). A note does not say it. */
function stepOf(name: string): MidiPreset['step'] {
  const word = /\b(next|previous|prev)\b/i.exec(name)?.[1]?.toLowerCase();
  return word === 'next' ? 'next' : word ? 'prev' : undefined;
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

/**
 * ProPresenter leaves a countdown on the screens until something clears its messages; ordo takes it off with the item
 * that started it. So the items up to the one that clears it get it too; where nothing does, the next item only.
 */
function addCountdowns(
  pl: Playlist,
  starts: (presentationId: string) => string | undefined,
  ends: (presentationId: string) => boolean,
): number {
  let n = 0;
  const at = (i: number) => {
    const it = pl.items[i];
    return it?.kind === 'presentation' ? it : undefined;
  };
  pl.items.forEach((_, start) => {
    const to = starts(at(start)?.presentationId ?? '');
    if (!to) return;
    let end = start + 1;
    while (end < pl.items.length && !ends(at(end)?.presentationId ?? '')) end++;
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
