import {
  type ActionId,
  MANUAL_ELAPSED_TIMER_ID,
  type Playlist,
  SERVICE_COUNTDOWN_TIMER_ID,
  STAGE_TIMER_ID,
  type SurfaceSettings,
  type TimerSpec,
  timerTitle,
} from '@ordo/domain';
import { type Action, COUNTS_FROM_ZERO, NUMBERED_ACTIONS } from '@ordo/surfaces';
import { ACTION_LABELS } from '../../lib/actionLabels.ts';
import { useLibrary } from '../../state/library.ts';

export { ACTION_LABELS };

export const ACTION_OPTIONS = (Object.keys(ACTION_LABELS) as ActionId[]).map((value) => ({
  value,
  label: ACTION_LABELS[value],
}));

/** What an action needs to know besides itself, or undefined. */
export type ArgKind = 'number' | 'message' | 'timer' | 'lighting';
export function argKind(id: ActionId): ArgKind | undefined {
  if (id === 'messagePreset') return 'message';
  if (id === 'midiPreset') return 'lighting';
  if (id === 'timerStart' || id === 'timerStop' || id === 'timerReset') return 'timer';
  return NUMBERED_ACTIONS.has(id) ? 'number' : undefined;
}

/** What the number of a 'number' action is called. */
export const NUMBER_LABELS: Partial<Record<ActionId, string>> = {
  goToSection: 'Section',
  goToSlide: 'Slide',
  goToItem: 'Item',
  goToSlideItem: 'Slide',
};

/** The number people see for an action, counted from 1; a missing one means the first. */
export function shownNumber({ id, arg }: Action): number {
  const first = COUNTS_FROM_ZERO.has(id) ? 0 : 1;
  const n = Number(arg ?? first);
  return (Number.isFinite(n) ? n : first) + 1 - first;
}

/** The action with a number counted from 1, stored as the action counts. */
export function withNumber(id: ActionId, n: number): Action {
  const at = Math.max(1, Math.round(n));
  return { id, arg: COUNTS_FROM_ZERO.has(id) ? at - 1 : at };
}

const timerName = (t: TimerSpec) => t.label ?? (t.kind === 'elapsed' ? 'Elapsed time' : timerTitle(t));

/** The timers an action can name: the two of the stage tools, then those of the playlists. '' is the elapsed time. */
export function timerOptions(playlists: readonly Playlist[]): { value: string; label: string }[] {
  const items = playlists.flatMap((p) =>
    p.items.flatMap((it) => {
      const label = (t: TimerSpec) => `${timerName(t)} (${p.name})`;
      if (it.kind === 'timer') return [{ value: it.id, label: label(it.timer) }];
      if ((it.kind === 'presentation' || it.kind === 'loop') && it.countdownTimer)
        return [{ value: `${it.id}-timer`, label: label(it.countdownTimer) }];
      return [];
    }),
  );
  return [
    { value: '', label: 'Elapsed time' },
    { value: SERVICE_COUNTDOWN_TIMER_ID, label: 'Countdown to the service' },
    { value: STAGE_TIMER_ID, label: 'Stage timer' },
    ...items,
  ];
}

export function timerValue(arg: Action['arg']): string {
  return arg === undefined || arg === MANUAL_ELAPSED_TIMER_ID ? '' : String(arg);
}

/** The lighting preset an action names, by id or, as older key maps do, by name. */
export function presetOf(presets: SurfaceSettings['midiPresets'], arg: Action['arg']) {
  const key = String(arg ?? '').toLowerCase();
  return presets?.find((p) => p.id.toLowerCase() === key || p.name.toLowerCase() === key);
}

/** An action in words: “Go to section 3”, “Send saved message: Wrap up”. */
export function actionText(a: Action | undefined): string {
  if (!a) return '—';
  const { settings, playlists } = useLibrary.getState().data;
  const label = ACTION_LABELS[a.id];
  const named = (what: string | undefined) => (what ? `${label}: ${what}` : label);
  switch (argKind(a.id)) {
    case 'number':
      return a.arg === undefined ? label : `${label} ${shownNumber(a)}`;
    case 'message':
      return named(settings.surfaces.messagePresets[shownNumber(a) - 1]);
    case 'timer':
      return named(timerOptions(playlists).find((t) => t.value === timerValue(a.arg))?.label);
    case 'lighting':
      return named(presetOf(settings.surfaces.midiPresets, a.arg)?.name);
    default:
      return label;
  }
}
