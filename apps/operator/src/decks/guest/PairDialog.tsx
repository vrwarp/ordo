import { api } from '@ordo/client';
import { useCallback, useEffect, useState } from 'react';
import { errorText, toast } from '../../state/toasts.ts';

type ActivePairing = {
  id: string;
  deckId: string;
  deckTitle: string;
  code: string;
  claimed: boolean;
  notes: boolean;
  createdAt: string;
  expiresAt: string;
};

/**
 * Trusted speaker modal for Bridge B5 ("Present on another computer"):
 * mints a short-lived 6-digit pairing code and lets the speaker see/disconnect active room PCs.
 */
export function PairDialog({
  deckId,
  deckTitle,
  onClose,
}: {
  deckId: string;
  deckTitle: string;
  onClose: () => void;
}) {
  const [notes, setNotes] = useState(false);
  const [created, setCreated] = useState<ActivePairing>();
  const [active, setActive] = useState<ActivePairing[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const list = await api<ActivePairing[]>(`/pair/active?deckId=${encodeURIComponent(deckId)}`);
      setActive(list);
    } catch {
      /* ignore */
    }
  }, [deckId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const mint = async () => {
    setBusy(true);
    try {
      const made = await api<ActivePairing>(`/presentations/${encodeURIComponent(deckId)}/pair`, {
        method: 'POST',
        json: { notes },
      });
      setCreated(made);
      await refresh();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async (id: string) => {
    try {
      await api(`/pair/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (created?.id === id) setCreated(undefined);
      toast('Disconnected room computer.', 'ok');
      await refresh();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Present on another computer"
      data-pair-dialog
      style={{
        position: 'fixed',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        background: 'rgba(15, 23, 42, 0.45)',
        zIndex: 1000,
        padding: 20,
      }}
    >
      <div className="card col" style={{ maxWidth: 440, width: '92vw', gap: 14, padding: 20 }}>
        <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Present on another computer</h3>
          <button type="button" className="ghost small" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Open Decks on the room computer, click <b>Open with presentation code</b>, and enter the code below.
          No sign-in is required on that computer, and it can only view “{deckTitle}”.
        </p>

        {created ? (
          <div
            className="banner col"
            style={{ alignItems: 'center', gap: 6, padding: 16 }}
            data-pair-code-display
          >
            <span className="muted small">One-time 6-digit code</span>
            <strong style={{ fontSize: 34, letterSpacing: 8 }}>{created.code}</strong>
            <span className="muted small">Expires at {new Date(created.expiresAt).toLocaleTimeString()}</span>
          </div>
        ) : (
          <div className="col" style={{ gap: 8 }}>
            <label className="check">
              <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} />
              <span className="small">Include speaker notes</span>
            </label>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void mint()}
              data-pair-mint
            >
              {busy ? 'Generating code…' : 'Generate 6-digit code'}
            </button>
          </div>
        )}

        {active.length > 0 && (
          <div className="col" style={{ gap: 6 }}>
            <b className="small">Active codes & room sessions</b>
            {active.map((a) => (
              <div
                key={a.id}
                className="row"
                style={{ justifyContent: 'space-between', alignItems: 'center' }}
              >
                <span className="small">{a.claimed ? 'Connected room PC' : `Code ${a.code} (waiting)`}</span>
                <button
                  type="button"
                  className="danger small"
                  data-pair-disconnect={a.id}
                  onClick={() => void disconnect(a.id)}
                >
                  Disconnect
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
