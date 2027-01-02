import type { Presentation } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { useAppMode } from '../../components/appMode.ts';
import { accessTo } from '../../lib/access.ts';
import { useLibrary } from '../../state/library.ts';
import type { Closed } from './deckAccess.ts';
import { selectSlide } from './editorStore.ts';
import { editLayouts } from './LayoutsPanel.tsx';

/**
 * Over a template in Decks' editor (design/50 §4.3): what it is and who else has it, with the way out for somebody who came
 * to write a deck of their own first.
 */
export function TemplateBar({
  p,
  closed,
  layouts,
  locked,
}: {
  p: Presentation;
  closed: Closed | undefined;
  /** Its layouts are open. */
  layouts: boolean;
  locked: boolean;
}) {
  const t = useAppMode().template;
  const access = useLibrary((s) => accessTo(s.data, 'presentations', p.id));
  const [busy, setBusy] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as it is when it opens, and not after a change
  useEffect(() => {
    const made = t?.opened(p);
    if (made && !locked) editLayouts();
    // Opened again, it shows what people get, wherever it was left.
    else if (layouts) selectSlide(p.sections.flatMap((s) => s.slides)[0]?.id);
  }, [p.id]);
  if (!t) return null;
  const others = t.others(access);
  const use = async () => {
    setBusy(true);
    await t.use(p);
    setBusy(false);
  };
  const useIt = (
    <button
      type="button"
      className={others ? 'primary' : 'small'}
      disabled={busy}
      title="Start a new deck from this template"
      onClick={() => void use()}
    >
      Use template
    </button>
  );
  return (
    <div className="banner row wrap template-bar" role="status" data-template-bar={closed ?? 'edit'}>
      <span className="grow" style={{ flexBasis: 260 }}>
        <b>Template.</b>{' '}
        {closed ? 'You can use it, but not change it.' : 'Changes show in decks made from now on.'} {others}
      </span>
      {others && useIt}
      {!closed && !layouts && (
        <button type="button" className="small" disabled={locked} onClick={() => editLayouts()}>
          Edit layouts
        </button>
      )}
      <button type="button" className="small" onClick={() => t.saveAs(p.id)}>
        Save as new template
      </button>
      {!others && useIt}
    </div>
  );
}
