import { createPortal } from 'react-dom';
import { dismissToast, useToasts } from '../state/toasts.ts';
import { Icon } from './Icons.tsx';
import { useCoarsePointer } from './pointer.ts';

/** `all`: a page without Booth's status bar (Decks) shows the routine confirmations here too. */
export function Toasts({ all = false }: { all?: boolean }) {
  const list = useToasts((s) => s.list);
  const place = useToasts((s) => s.place);
  const coarse = useCoarsePointer();
  // On desktop (fine pointer), routine ok/info confirmations render inline in StatusBar;
  // floating HUD alerts are reserved for warnings, errors, and sticky notices.
  const visible =
    coarse || all ? list : list.filter((t) => t.kind === 'warn' || t.kind === 'error' || t.sticky || t.act);
  if (visible.length === 0) return null;
  const notices = visible.map((t) => (
    <div key={t.id} className={`toast ${t.kind}`}>
      <span className="grow" style={{ whiteSpace: 'pre-line' }}>
        {t.text}
      </span>
      {t.act && (
        <button
          type="button"
          className="small toast-act"
          onClick={() => {
            dismissToast(t.id);
            t.act!.run();
          }}
        >
          {t.act.label}
        </button>
      )}
      <button
        type="button"
        className="ghost small"
        aria-label="Close message"
        title="Close message"
        onClick={() => dismissToast(t.id)}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  ));
  return place ? createPortal(notices, place) : <div className="toasts no-print">{notices}</div>;
}
