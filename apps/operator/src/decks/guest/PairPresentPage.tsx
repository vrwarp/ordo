import { api, ApiFailure, setFilesBase } from '@ordo/client';
import type { Font, Media, Slide } from '@ordo/domain';
import { useCallback, useEffect, useState } from 'react';
import { Toasts } from '../../components/Toasts.tsx';
import { drawSlide } from '../../services/slidePictures.ts';
import { thumbs } from '../../services/thumbs.ts';
import { errorText } from '../../state/toasts.ts';

type PairedDeck = {
  title: string;
  expiresAt: string;
  rev: number;
  slides: Slide[];
  backgroundMediaId?: string;
  pictures: Record<string, string>;
  fonts: Font[];
};

const POLL_MS = 5000;

/**
 * Ephemeral "Present on another computer" room receiver (`#/pair`, Bridge B5).
 * Enters a 6-digit pairing code minted by a trusted speaker, receives read-only access to ONLY
 * that one deck (no Google cookie, no library), presents full-screen with clicker/arrow keys,
 * and auto-wipes immediately if disconnected remotely or closed.
 */
export function PairPresentPage() {
  const [code, setCode] = useState('');
  const [pairId, setPairId] = useState<string>();
  const [deck, setDeck] = useState<PairedDeck>();
  const [index, setIndex] = useState(0);
  const [black, setBlack] = useState(false);
  const [slideUrl, setSlideUrl] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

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
      setFilesBase(`/api/v1/pair/${encodeURIComponent(res.id)}/files/`);
      const d = await api<PairedDeck>(`/pair/${encodeURIComponent(res.id)}`);
      thumbs.setFonts(d.fonts);
      setPairId(res.id);
      setDeck(d);
      setIndex(0);
    } catch (e) {
      setErr(e instanceof ApiFailure ? e.message : errorText(e));
    } finally {
      setBusy(false);
    }
  };

  // Poll to stay synced and auto-wipe immediately when the trusted speaker clicks Disconnect.
  useEffect(() => {
    if (!pairId) return;
    let alive = true;
    const t = setInterval(() => {
      void api<PairedDeck>(`/pair/${encodeURIComponent(pairId)}`)
        .then((d) => {
          // The same deck read again is not drawn again.
          if (alive) setDeck((was) => (JSON.stringify(was) === JSON.stringify(d) ? was : d));
        })
        .catch((e) => {
          if (alive && e instanceof ApiFailure && e.status === 404) {
            setDeck(undefined);
            setPairId(undefined);
            setSlideUrl(undefined);
            setErr('The speaker ended this presentation session. Slides have been cleared.');
          }
        });
    }, POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [pairId]);

  const currentSlide = deck?.slides[index];

  // Render active slide via thumb worker.
  useEffect(() => {
    if (!deck || !currentSlide) return;
    let alive = true;
    let made: string | undefined;
    const media = (id: string): Media | undefined => {
      const hash = deck.pictures[id];
      if (!hash) return undefined;
      const ref = { hash, bytes: 0, mime: 'image/png', path: hash };
      return {
        id,
        rev: 1,
        name: id,
        kind: 'image',
        state: 'ready',
        original: ref,
        delivery: ref,
        tags: [],
        loop: false,
        isBackground: false,
      };
    };
    void drawSlide(currentSlide, { id: 'pair', backgroundMediaId: deck.backgroundMediaId }, media, 1280)
      .then((blob) => {
        if (!alive) return;
        made = URL.createObjectURL(blob);
        setSlideUrl(made);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [deck, currentSlide]);

  const step = useCallback(
    (delta: number) => {
      if (!deck) return;
      setBlack(false);
      setIndex((i) => Math.max(0, Math.min(deck.slides.length - 1, i + delta)));
    },
    [deck],
  );

  useEffect(() => {
    if (!deck) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
        e.preventDefault();
        step(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        step(-1);
      } else if (e.key === 'b' || e.key === 'B' || e.key === '.') {
        e.preventDefault();
        setBlack((b) => !b);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deck, step]);

  if (!deck) {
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
            Enter the 6-digit code from the speaker’s device. Nothing is saved to this computer and no sign-in
            is needed.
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
            {busy ? 'Connecting…' : 'Open presentation'}
          </button>
          <a className="ghost small" href="#/" style={{ textAlign: 'center' }}>
            Back to sign in
          </a>
        </form>
        <Toasts all />
      </div>
    );
  }

  return (
    <div
      data-pair-presenting
      style={{
        position: 'fixed',
        inset: 0,
        background: '#000',
        color: '#fff',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          overflow: 'hidden',
        }}
        onClick={() => step(1)}
      >
        {black ? null : slideUrl ? (
          <img
            src={slideUrl}
            alt={`Slide ${index + 1}`}
            style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
          />
        ) : (
          <span className="muted">Rendering slide {index + 1}…</span>
        )}
      </div>
      <footer
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '8px 16px',
          background: 'rgba(20,20,24,0.92)',
          borderTop: '1px solid rgba(255,255,255,0.12)',
        }}
      >
        <b style={{ fontSize: 13 }}>{deck.title}</b>
        <span className="muted small">
          Slide {index + 1} of {deck.slides.length} · Ephemeral session (not saved here)
        </span>
        <span className="spacer" />
        <button type="button" className="ghost small" onClick={() => step(-1)} disabled={index === 0}>
          Prev
        </button>
        <button
          type="button"
          className="ghost small"
          onClick={() => step(1)}
          disabled={index >= deck.slides.length - 1}
        >
          Next
        </button>
        <button type="button" className="ghost small" onClick={() => setBlack((b) => !b)}>
          {black ? 'Unblank' : 'Black (B)'}
        </button>
        <button
          type="button"
          className="danger small"
          onClick={() => {
            // Ended on the hub too: whoever sits down here next cannot open it again.
            if (pairId)
              void api(`/pair/${encodeURIComponent(pairId)}/end`, { method: 'POST' }).catch(() => undefined);
            setDeck(undefined);
            setPairId(undefined);
            setSlideUrl(undefined);
            location.hash = '#/';
          }}
        >
          End
        </button>
      </footer>
      <Toasts all />
    </div>
  );
}
