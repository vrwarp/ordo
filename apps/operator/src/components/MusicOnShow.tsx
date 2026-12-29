import type { OnShow } from '@ordo/domain';
import { useLibrary } from '../state/library.ts';
import { Select } from './fields.tsx';
import { Icon } from './Icons.tsx';

/** Whether the setting is worth its place: there is a music playlist to start, or something is set. */
export const useMusicOnShow = (value: OnShow | undefined): boolean =>
  useLibrary((s) => !!s.data.settings.music?.length) || !!value?.music;

/** What a slide or an item does to the music as it comes up (design/41 §7). */
export function MusicOnShowSelect(props: {
  value: OnShow | undefined;
  disabled: boolean;
  onChange: (on: OnShow | undefined) => void;
}) {
  const lists = useLibrary((s) => s.data.settings.music) ?? [];
  const act = props.value?.music;
  return (
    <Select
      value={!act ? '' : 'play' in act ? `play:${act.play}` : 'fade'}
      disabled={props.disabled}
      ariaLabel="Music"
      missing="Deleted music playlist"
      options={[
        { value: '', label: 'Leave as it is' },
        ...lists.map((l) => ({ value: `play:${l.id}`, label: `Play “${l.name}”` })),
        { value: 'fade', label: 'Fade out' },
      ]}
      onChange={(v) => {
        const { music: _m, ...rest } = props.value ?? {};
        const music = v === 'fade' ? ({ fade: true } as const) : v ? { play: v.slice(5) } : undefined;
        const next: OnShow = music ? { ...rest, music } : rest;
        props.onChange(Object.keys(next).length ? next : undefined);
      }}
    />
  );
}

/** The same in words, for a row or a slide; undefined: nothing. */
export function useMusicWords(value: OnShow | undefined): string | undefined {
  const lists = useLibrary((s) => s.data.settings.music);
  const act = value?.music;
  if (!act) return undefined;
  if ('fade' in act) return 'Fades out the music';
  const name = lists?.find((l) => l.id === act.play)?.name;
  return name ? `Starts the music “${name}”` : 'Its music playlist was deleted';
}

export function MusicTag({ value }: { value: OnShow | undefined }) {
  const words = useMusicWords(value);
  if (!words) return null;
  const act = value?.music;
  return (
    <span className="tag xs" style={{ gap: 3 }} title={words} data-music-tag>
      <Icon name={act && 'fade' in act ? 'volumeMute' : 'music'} size={9} />
      {act && 'fade' in act ? 'fades music' : 'music'}
    </span>
  );
}
