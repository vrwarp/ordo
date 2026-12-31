import {
  actionsOf,
  formatClock,
  type HeaderItem,
  type ItemAction,
  ItemAction as ItemActionSchema,
  lightSteps,
  type LiveState,
  type Look,
  type MidiPreset,
  type MusicPlaylist,
  newId,
  partActions,
  type partSettings,
  type Playlist,
  type PlaylistItem,
  SERVICE_PART_KINDS,
  type ServicePart,
  servicePartsOf,
  type TriggerAction,
  type TriggerItem,
} from '@ordo/domain';

/*
 * Sections and triggers in words (design/47): what a heading, a trigger row or an item does as it begins, and what of it
 * cannot be done. Pure.
 */

/** What the actions name, by its id. In a service these are the service's own. */
export type TriggerNames = {
  presets: readonly Pick<MidiPreset, 'id' | 'name' | 'color'>[];
  looks: readonly Pick<Look, 'id' | 'name' | 'kind'>[];
  music: readonly Pick<MusicPlaylist, 'id' | 'name'>[];
};

export type ActionWords = { text: string /** What it names was deleted: it does nothing. */; gone?: true };

const nameOf = (list: readonly { id: string; name: string }[], id: string) =>
  list.find((x) => x.id === id)?.name;

const CLEARS = {
  background: 'Clears the background',
  messages: 'Dismisses the stage messages',
  words: 'Clears the words',
  all: 'Clears everything',
} as const;

/** One action in words. */
export function actionWords(a: TriggerAction, of: TriggerNames): ActionWords {
  const named = (what: string, name: string | undefined, gone: string): ActionWords =>
    name === undefined ? { text: gone, gone: true } : { text: `${what}: ${name}` };
  switch (a.do) {
    case 'lights':
      return named('Lights', nameOf(of.presets, a.presetId), 'Deleted lighting preset');
    case 'stageLook':
      return named('Stage', nameOf(of.looks, a.lookId), 'Deleted stage layout');
    case 'music':
      return a.play === undefined
        ? { text: 'Fades out the music' }
        : named('Music', nameOf(of.music, a.play), 'Deleted music playlist');
    case 'clear':
      return { text: CLEARS[a.what] };
    case 'stageTimer':
      return { text: `Stage timer: ${minutesText(a.lengthMs)}` };
    case 'countdown':
      return {
        text:
          a.timer.kind === 'countdownTo'
            ? `Countdown to ${a.timer.timeOfDay}`
            : a.timer.kind === 'countdownFor'
              ? `Countdown: ${minutesText(a.timer.lengthMs)}`
              : 'Elapsed timer',
      };
    case 'screen':
      return { text: a.what === 'logo' ? 'Shows the logo' : 'Goes to black' };
  }
}

const minutesText = (ms: number): string => {
  const min = Math.floor(ms / 60_000);
  const sec = Math.round((ms % 60_000) / 1000);
  return sec ? `${min}:${String(sec).padStart(2, '0')} min` : `${min} min`;
};

/** What a heading says of its section: what is set of it, and the countdown. The rest its kind does every time. */
export const partWords = (actions: readonly TriggerAction[], of: TriggerNames): ActionWords[] =>
  (['lights', 'stageLook', 'stageTimer', 'music', 'countdown'] as const).flatMap((k) =>
    actions
      .filter((a) => a.do === k && !(a.do === 'music' && a.play === undefined))
      .map((a) => (a.do === 'stageTimer' ? { text: minutesText(a.lengthMs) } : actionWords(a, of))),
  );

/** What a kind of section does by itself, as one sentence; '' for nothing. */
export function kindWords(kind: ServicePart['kind']): string {
  const says = SERVICE_PART_KINDS[kind].does.map(
    (d) =>
      ({
        countdown: 'counts down to the service’s time',
        fade: 'fades out the music',
        messages: 'dismisses the stage messages',
        background: 'clears the background',
      })[d],
  );
  return says.length ? `By itself it ${says.join(' and ')}.` : '';
}

export type PartOf = { part: ServicePart; actions: TriggerAction[] };

/** The section of the heading at `index` and what it does; undefined: it is a plain heading. */
export function partOf(
  playlist: Pick<Playlist, 'items' | 'serviceTime'>,
  index: number,
  stored: readonly ServicePart[] | undefined,
): PartOf | undefined {
  const it = playlist.items[index];
  const parts = servicePartsOf(stored);
  const part = it?.kind === 'header' && it.part ? parts.find((p) => p.id === it.part!.typeId) : undefined;
  return part && { part, actions: partActions(playlist, index, parts) };
}

/** Whether a playlist sends lights at all. */
export const playlistSendsLights = (
  playlist: Pick<Playlist, 'items' | 'serviceTime'>,
  stored: readonly ServicePart[] | undefined,
): boolean =>
  playlist.items.some((it, i) => {
    const actions =
      it.kind === 'header'
        ? partOf(playlist, i, stored)?.actions
        : it.skipped
          ? []
          : it.kind === 'trigger'
            ? it.actions
            : it.trigger;
    return actions?.some((a) => a.do === 'lights');
  });

/** A heading that begins this section, with its name. */
export const newSection = (part: ServicePart): HeaderItem => ({
  id: newId(),
  kind: 'header',
  title: part.name,
  part: { typeId: part.id },
});

export const newTrigger = (): TriggerItem => ({ id: newId(), kind: 'trigger', title: '', actions: [] });

/** The heading as another section, or as a plain one. One with its section's name or none takes the new name. */
export function withSection(
  it: HeaderItem,
  to: ServicePart | undefined,
  parts: readonly ServicePart[],
): HeaderItem {
  const { part: was, ...rest } = it;
  if (!to) return rest;
  const old = parts.find((p) => p.id === was?.typeId);
  const title = !it.title.trim() || it.title === 'Header' || it.title === old?.name ? to.name : it.title;
  return { ...rest, title, part: { typeId: to.id } };
}

export type PartValue = ReturnType<typeof partSettings>;

/** Whether an item can do it as it begins: a row alone can put something else in the place of what the item shows. */
export const itemCan = (a: TriggerAction): a is ItemAction => ItemActionSchema.safeParse(a).success;

/** The item after a trigger row that could do what the row does. */
export function itemAfter(items: readonly PlaylistItem[], id: string): PlaylistItem | undefined {
  const next = items[items.findIndex((it) => it.id === id) + 1];
  return next && next.kind !== 'header' && next.kind !== 'trigger' ? next : undefined;
}

/** The row's actions on the item after it, and the row gone; undefined when that cannot be. */
export function rowOntoItem(items: readonly PlaylistItem[], id: string): PlaylistItem[] | undefined {
  const row = items.find((it) => it.id === id);
  const to = itemAfter(items, id);
  if (row?.kind !== 'trigger' || !to || !row.actions.every(itemCan)) return undefined;
  const had = 'trigger' in to ? (to.trigger ?? []) : [];
  const trigger = [...row.actions.filter(itemCan), ...had];
  if (trigger.length > 8) return undefined;
  return items.flatMap((it) =>
    it.id === id ? [] : it.id === to.id ? [{ ...it, trigger } as PlaylistItem] : [it],
  );
}

/** What an item does as it begins, as a row of its own before it. */
export function itemOntoRow(items: readonly PlaylistItem[], id: string, title: string): PlaylistItem[] {
  return items.flatMap((it) => {
    if (it.id !== id || it.kind === 'header' || it.kind === 'trigger' || !it.trigger?.length) return [it];
    const { trigger, ...rest } = it;
    return [{ ...newTrigger(), title: title.slice(0, 200), actions: trigger }, rest as PlaylistItem];
  });
}

/** When a heading, row or item ran, for the running service: "Ran 9:31". */
export function ranWords(
  s: Pick<LiveState, 'ran'>,
  id: string,
  clock: { timeZone: string; clock24h: boolean },
): string {
  const at = s.ran?.by[id]?.at;
  return at ? `Ran ${formatClock(at, clock.timeZone, clock.clock24h)}` : '';
}

/** The headings and rows before what is live that would have moved the lights a scene, and did not run. */
export function scenesJumpedOver(s: LiveState): string[] {
  if (s.live === undefined) return [];
  return (s.resolved?.playlist.items ?? [])
    .slice(0, (s.cues[s.live]?.itemIndex ?? -1) + 1)
    .filter((it) => !it.skipped && !s.ran?.by[it.id] && lightSteps(actionsOf(it), s.resolved?.midiPresets))
    .flatMap((it) => (it.kind === 'header' || it.kind === 'trigger' ? it.title : []));
}

/** What to say of the lights and what is live, when ordo has sent too few or too many scenes. */
export function lightsWords(behind: number): string {
  if (!behind) return '';
  const n = Math.abs(behind);
  const what = n === 1 ? '1 light change' : `${n} light changes`;
  return behind > 0 ? `${what} not sent` : `Lights are ${what} ahead`;
}
