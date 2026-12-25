import type { Presentation } from '@ordo/domain';
import { useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { useLibrary } from '../../state/library.ts';
import { toast } from '../../state/toasts.ts';
import { change } from './editorStore.ts';
import { applyTheme, themeChangeCount } from './ops.ts';

/** The presentation's theme: choose one, then Apply… says how many slides it changes. */
export function ThemeControl({ p, readOnly }: { p: Presentation; readOnly: boolean }) {
  // The theme it has now is the choice again after Apply, undo or another presentation.
  return <ThemeChoice key={`${p.id}:${p.themeId ?? ''}`} p={p} readOnly={readOnly} />;
}

function ThemeChoice({ p, readOnly }: { p: Presentation; readOnly: boolean }) {
  const themes = useLibrary((s) => s.data.themes);
  const now = themes.some((t) => t.id === p.themeId) ? p.themeId! : '';
  const [chosen, setChosen] = useState(now);
  const apply = async () => {
    const t = themes.find((x) => x.id === chosen);
    if (!t) {
      change((q) => ({ ...q, themeId: undefined }));
      return;
    }
    const n = themeChangeCount(p, t);
    if (!n && t.id === p.themeId) {
      toast(`Every slide has the look of “${t.name}” already.`, 'ok');
      return;
    }
    const slides = n === 1 ? '1 slide' : `${n} slides`;
    const ok = await confirmDialog(
      'Apply theme',
      p.kind === 'song'
        ? `Apply “${t.name}” to this song? The lyrics of ${slides} change; what was set on a slide itself stays.`
        : `Apply “${t.name}” to this presentation? It restyles the main text of ${slides} and moves it to the theme's place; what was set on a slide itself stays.`,
      'Apply',
    );
    // Follow-up 0.17.0 item 2 (Q2): a deck-wide command changes locked objects too (`'deck'`).
    if (ok) change((q) => applyTheme(q, t), { lockExempt: 'deck' });
  };
  return (
    <div className="row" style={{ gap: 6 }}>
      <select
        aria-label="Theme"
        value={chosen}
        onChange={(e) => setChosen(e.target.value)}
        disabled={readOnly}
        className="grow"
        style={{ minWidth: 0 }}
      >
        <option value="">No theme</option>
        {themes.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
            {t.id === now ? ' (current)' : ''}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={`small${chosen === now ? '' : ' primary'}`}
        disabled={readOnly || (!chosen && !now)}
        title={
          chosen === now
            ? 'Give every slide the look of the theme again'
            : chosen
              ? 'Use this theme for the presentation'
              : 'Use no theme; the slides keep their look'
        }
        onClick={() => void apply()}
      >
        Apply…
      </button>
    </div>
  );
}
