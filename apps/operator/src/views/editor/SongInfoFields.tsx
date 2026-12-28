import type { Presentation } from '@ordo/domain';
import { NumberField, TextField } from '../../components/fields.tsx';
import { change } from './editorStore.ts';

/** The presentation's name; typing is one undo step wherever the name is edited. */
export function TitleField({ p, readOnly }: { p: Presentation; readOnly: boolean }) {
  return (
    <TextField
      label="Title"
      value={p.title}
      disabled={readOnly}
      onChange={(title) => change((q) => ({ ...q, title }), 'pres:title')}
    />
  );
}

const TEXTS = [
  ['author', 'Author / Artist'],
  ['ccli', 'CCLI Song #'],
  ['copyright', 'Copyright'],
  ['key', 'Key'],
] as const;

/** A song's details, as the Presentation panel and the Lyric Script edit them. */
export function SongInfoFields({ p, readOnly }: { p: Presentation; readOnly: boolean }) {
  const set = (k: keyof Presentation['meta'], v: string | number | undefined) =>
    change((q) => ({ ...q, meta: { ...q.meta, [k]: v || undefined } }), `meta:${k}`);
  return (
    <>
      {TEXTS.map(([k, label]) => (
        <TextField
          key={k}
          label={label}
          value={p.meta[k] ?? ''}
          disabled={readOnly}
          onChange={(v) => set(k, v)}
        />
      ))}
      <NumberField
        label="Tempo (BPM)"
        value={p.meta.tempo ?? 0}
        min={0}
        blankZero
        disabled={readOnly}
        onChange={(v) => set('tempo', v)}
      />
      <TextField
        label="Time signature"
        value={p.meta.time ?? ''}
        placeholder="4/4"
        disabled={readOnly}
        onChange={(v) => set('time', v.slice(0, 20))}
      />
    </>
  );
}
