import { api, ApiFailure, SHOW_MOVING, showWindowUrl } from '@ordo/client';
import { useEffect, useState } from 'react';
import { Toasts } from '../../components/Toasts.tsx';
import { errorText } from '../../state/toasts.ts';

/**
 * Ephemeral "Present on another computer" room receiver (`#/pair`, Bridge B5).
 * Enters a 6-digit pairing code minted by a speaker, receives a path-scoped HttpOnly cookie for
 * ONLY that deck, and launches the full live output player driven remotely by the speaker's
 * PresenterView (live countdowns, motion backgrounds, videos, transitions, and clicker relay).
 */
export function PairPresentPage() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (location.hash.includes('ended=1')) {
      setErr('The speaker ended this presentation session. Slides have been cleared.');
      history.replaceState(null, '', '#/pair');
    }
  }, []);

  const claim = async () => {
    const clean = code.replace(/\D/g, '');
    if (clean.length !== 6) {
      setErr('Enter the 6-digit code shown on the speaker’s device.');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const res = await api<{ id: string }>('/pair/claim', { method: 'POST', json: { code: clean } });
      const back = location.pathname || '/';
      const url = `${showWindowUrl(`pair-${res.id}`)}&pair=${encodeURIComponent(res.id)}&where=other&${SHOW_MOVING}=1&back=${encodeURIComponent(back)}`;
      location.href = url;
    } catch (e) {
      setErr(e instanceof ApiFailure ? e.message : errorText(e));
      setBusy(false);
    }
  };

  return (
    <div className="center" style={{ padding: 24 }} data-pair-entry>
      <form
        className="card col"
        style={{ maxWidth: 400, width: '100%', gap: 14, padding: 24 }}
        onSubmit={(e) => {
          e.preventDefault();
          void claim();
        }}
      >
        <h2 style={{ margin: 0 }}>Present on this computer</h2>
        <p className="muted small" style={{ margin: 0 }}>
          Enter the 6-digit code from the speaker’s device to use this screen as the live presentation
          display. Nothing is saved to this computer and no sign-in is needed.
        </p>
        <input
          type="text"
          inputMode="numeric"
          maxLength={6}
          placeholder="000000"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          style={{ fontSize: 28, textAlign: 'center', letterSpacing: 6 }}
          data-pair-code-input
        />
        {err && (
          <div className="banner red" role="alert" data-pair-error>
            {err}
          </div>
        )}
        <button type="submit" className="primary big" disabled={busy || code.length !== 6} data-pair-submit>
          {busy ? 'Connecting…' : 'Connect screen'}
        </button>
        <a className="ghost small" href="#/" style={{ textAlign: 'center' }}>
          Back to sign in
        </a>
      </form>
      <Toasts all />
    </div>
  );
}
