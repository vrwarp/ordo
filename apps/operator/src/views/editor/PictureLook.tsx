import type { ImageObject } from '@ordo/domain';
import { useAppMode } from '../../components/appMode.ts';
import { withAlt } from './DeckDialogs.tsx';
import type { ObjectSectionContext } from './objectSections.ts';

const FIELDS = [
  ['brightness', 'Brightness'],
  ['contrast', 'Contrast'],
] as const;

/** A picture's brightness and contrast, and its description (Decks). */
export function PictureLook({ o, readOnly, set }: ObjectSectionContext) {
  const { decks } = useAppMode();
  if (!decks) return null;
  const picture = o.type === 'image' ? o : undefined;
  const now = picture?.adjust;
  const put = (key: 'brightness' | 'contrast' | 'all', v: number) =>
    set((x) => {
      if (x.type !== 'image') return x;
      const { adjust, ...rest } = x;
      const next =
        key === 'all' ? { brightness: 0, contrast: 0 } : { brightness: 0, contrast: 0, ...adjust, [key]: v };
      return (next.brightness || next.contrast ? { ...rest, adjust: next } : rest) as ImageObject;
    }, `adjust:${key}`);
  return (
    <>
      {picture && (
        <div className="col" data-ed-section="adjust">
          <div className="row">
            <strong className="grow small">Brightness and contrast</strong>
            <button
              type="button"
              className="small ghost"
              disabled={readOnly || !now}
              onClick={() => put('all', 0)}
            >
              Reset
            </button>
          </div>
          {FIELDS.map(([key, label]) => {
            const v = Math.round((now?.[key] ?? 0) * 100);
            return (
              <label key={key} className="field">
                <span>
                  {label} {v > 0 ? `+${v}` : v}
                </span>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={1}
                  value={v}
                  disabled={readOnly}
                  onChange={(e) => put(key, Number(e.target.value) / 100)}
                />
              </label>
            );
          })}
        </div>
      )}
      <label className="field">
        <span>Description for people who cannot see it</span>
        <textarea
          rows={2}
          maxLength={2000}
          defaultValue={o.alt ?? ''}
          key={`${o.id}:${o.alt ?? ''}`}
          disabled={readOnly}
          onBlur={(e) => {
            const text = e.target.value;
            if (text.trim() !== (o.alt ?? '')) set((x) => withAlt(x, text));
          }}
        />
      </label>
    </>
  );
}
