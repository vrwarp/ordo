import { actionsOf, type LiveState, type MidiCue, type MidiPreset } from '@ordo/domain';

export type MidiCueDispatch = { cue: MidiCue; source: string };

/**
 * Where a MIDI message goes and what it sets there, for the narrower trigger that takes the place of the broader one.
 * Messages of one trigger are never dropped for each other.
 */
export function midiDestinationKey(c: Pick<MidiCue, 'deviceName' | 'channel' | 'type' | 'number'>): string {
  const dev = (c.deviceName ?? '').trim().toLowerCase();
  if (c.type === 'programChange') return `${dev}|${c.channel}|programChange`;
  return `${dev}|${c.channel}|${c.type}|${c.number}`;
}

/**
 * The lights as the live state has them (design/47 §7): every run of a trigger is sent once. The booth shows a GO before the
 * hub has answered, and may take it back and show it again; `sent` has how often each trigger was sent for. What
 * ran before this window looked, or while it was away from the hub, is not sent afterwards: a scene moved on late is wrong.
 */
export class TriggerLights {
  private sent = new Map<string, number>();
  private since: number | undefined;

  /** What to send as `prev` becomes `next`: a section's before its item's. `catchUp`: `next` is a first or a new look. */
  onChange(prev: LiveState, next: LiveState, catchUp = false): MidiCueDispatch[] {
    const { ran } = next;
    if (!ran || ran === prev.ran) return [];
    if (this.since !== ran.since) this.sent.clear();
    this.since = ran.since;
    const same = prev.ran?.since === ran.since;
    const fresh = Object.entries(ran.by)
      .flatMap(([id, r]) => {
        const had = prev.ran?.by[id];
        // A rehearsal that ends keeps what is on, which has been sent.
        const known = had && (same || (had.n === r.n && had.at === r.at)) ? had.times : 0;
        const before = Math.max(this.sent.get(id) ?? 0, known);
        this.sent.set(id, Math.max(before, r.times));
        // Several in one look: somebody pressed Next twice.
        const times = r.times - before;
        return times > 0 && r.presets.length ? [{ id, r, times }] : [];
      })
      .sort((a, b) => a.r.n - b.r.n);
    if (catchUp || !fresh.length) return [];
    const presets = next.resolved?.midiPresets ?? [];
    const groups = fresh.map(({ id, r, times }) => {
      const name = nameOf(next, id);
      return r.presets.flatMap((presetId) => {
        const p = presets.find((x) => x.id === presetId);
        const once = (p?.cues ?? []).map((cue) => ({
          cue,
          source: name ? `${name}: ${p!.name}` : p!.name,
          step: p!.step,
        }));
        return p?.step ? Array.from({ length: times }, () => once).flat() : once;
      });
    });
    return groups.flatMap((g, i) => {
      const narrower = new Set(groups.slice(i + 1).flatMap((x) => x.map((d) => midiDestinationKey(d.cue))));
      // A scene on is not the same as the next one on: both count.
      return g
        .filter((d) => d.step || !narrower.has(midiDestinationKey(d.cue)))
        .map(({ cue, source }) => ({ cue, source }));
    });
  }
}

/** What runs, for the log in Settings > MIDI. */
function nameOf(s: LiveState, id: string): string {
  const it = s.resolved?.playlist.items.find((x) => x.id === id);
  if (it?.kind === 'header' || it?.kind === 'trigger') return it.title;
  return s.cues.find((c) => c.itemId === id)?.label ?? '';
}

/** Whether a service sends any lights, for the warnings while MIDI is off. */
export const sendsLights = (s: LiveState): boolean =>
  !!s.resolved?.playlist.items.some((it) => !it.skipped && actionsOf(it).some((a) => a.do === 'lights'));

/** Whether moving the lights by hand sends this preset: the live state then knows of it (`lights.step`). */
export const isLiveStep = (s: LiveState, p: MidiPreset): boolean =>
  s.mode === 'live' && !!p.step && s.resolved?.midiPresets?.find((x) => x.step === p.step)?.id === p.id;
