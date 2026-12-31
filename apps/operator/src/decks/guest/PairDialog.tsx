import { api, ApiFailure } from '@ordo/client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { controller } from '../../services/controller.ts';
import { presentOnPair } from '../../services/pairShow.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { presentHash } from '../route.ts';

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

const POLL_MS = 2000;

/**
 * Speaker modal for Bridge B5 ("Present on another computer"):
 * mints a short-lived 6-digit pairing code, polls for the room computer to connect,
 * and launches PresenterView driving the room computer's full live player as soon as it pairs.
 */
export function PairDialog({
  deckId,
  deckTitle,
  slideId,
  onClose,
}: {
  deckId: string;
  deckTitle: string;
  slideId?: string;
  onClose: () => void;
}) {
  const [created, setCreated] = useState<ActivePairing>();
  const [active, setActive] = useState<ActivePairing[]>([]);
  const [busy, setBusy] = useState(false);
  const launchedRef = useRef(false);

  const startLive = useCallback(
    async (pairId: string) => {
      if (launchedRef.current) return;
      const ctl = controller();
      if (!ctl) return;
      launchedRef.current = true;
      // Save any unsaved edits first so the room computer gets the latest slides and files.
      const unsaved = useUnsaved.getState().items[`pres:${deckId}`];
      let draft = unsaved?.draft?.();
      if (unsaved) {
        const saved = await unsaved.save().catch(() => false);
        if (saved) draft = undefined;
      }
      if (presentOnPair(ctl, pairId, deckId, slideId, false, draft)) {
        onClose();
        location.hash = presentHash(deckId);
      } else {
        launchedRef.current = false;
      }
    },
    [deckId, slideId, onClose],
  );

  const refresh = useCallback(async () => {
    try {
      const list = await api<ActivePairing[]>(`/pair/active?deckId=${encodeURIComponent(deckId)}`);
      setActive(list);
      setCreated((prev) => {
        if (!prev) return prev;
        const match = list.find((a) => a.id === prev.id);
        if (!match) return undefined;
        if (match.claimed) {
          void startLive(match.id);
          return undefined;
        }
        return prev;
      });
    } catch {
      /* ignore */
    }
  }, [deckId, startLive]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [refresh]);

  const mint = async () => {
    setBusy(true);
    try {
      const made = await api<ActivePairing>(`/presentations/${encodeURIComponent(deckId)}/pair`, {
        method: 'POST',
        json: {},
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
      if (e instanceof ApiFailure && e.status === 404) {
        if (created?.id === id) setCreated(undefined);
        toast('Room computer was already disconnected.', 'ok');
        await refresh();
        return;
      }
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
      <div
        className="card col"
        style={{ maxWidth: 440, width: '92vw', maxHeight: '90dvh', overflowY: 'auto', gap: 14, padding: 20 }}
      >
        <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Present on another computer</h3>
          <button type="button" className="ghost small" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Open Decks on the room computer, click <b>Open with presentation code</b>, and enter the code below.
          You will control “{deckTitle}” from this device while that computer shows the live slides.
        </p>

        {created ? (
          <div
            className="banner col"
            style={{ alignItems: 'center', gap: 6, padding: 16 }}
            data-pair-code-display
          >
            <span className="muted small">One-time 6-digit code</span>
            <strong style={{ fontSize: 34, letterSpacing: 8 }}>{created.code}</strong>
            <span className="muted small">
              Waiting for room computer… Expires at {new Date(created.expiresAt).toLocaleTimeString()}
            </span>
          </div>
        ) : (
          <div className="col" style={{ gap: 8 }}>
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
                style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
              >
                <span className="small">{a.claimed ? 'Connected room PC' : `Code ${a.code} (waiting)`}</span>
                <div className="row" style={{ gap: 6 }}>
                  {a.claimed && (
                    <button
                      type="button"
                      className="primary small"
                      data-pair-present={a.id}
                      onClick={() => void startLive(a.id)}
                    >
                      Present
                    </button>
                  )}
                  <button
                    type="button"
                    className="danger small"
                    data-pair-disconnect={a.id}
                    onClick={() => void disconnect(a.id)}
                  >
                    Disconnect
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
