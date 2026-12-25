import { createPortal } from 'react-dom';
import { useHasOwners } from '../../lib/access.ts';
import { buildChecklist } from '../../lib/checklist.ts';
import { useLibrary } from '../../state/library.ts';

/** The service checklist made from the settings (prd/08): the steps, with a box to tick when they are printed. */
export function ChecklistView({ boxes = false }: { boxes?: boolean }) {
  const settings = useLibrary((s) => s.data.settings);
  const accounts = useHasOwners();
  return (
    <div className="checklist">
      {buildChecklist(settings, `${location.origin}${location.pathname}`, accounts).map((s) => {
        const List = s.ordered ? 'ol' : 'ul';
        return (
          <section key={s.title}>
            <h3>{s.title}</h3>
            <List>
              {s.items.map((it) => (
                <li key={it}>
                  {boxes && s.ordered && <span className="box" />}
                  {it}
                </li>
              ))}
            </List>
          </section>
        );
      })}
    </div>
  );
}

/** What the page it is on prints: the checklist alone, black on white, in place of the app (styles.css "print"). */
export function ChecklistSheet() {
  const venue = useLibrary((s) => s.data.settings.general.venueName);
  return createPortal(
    <div className="print-sheet">
      <h1>{venue || 'ordo'}: service checklist</h1>
      <p>Printed {new Date().toLocaleDateString()}. Keep it beside the presentation computer.</p>
      <ChecklistView boxes />
    </div>,
    document.body,
  );
}
