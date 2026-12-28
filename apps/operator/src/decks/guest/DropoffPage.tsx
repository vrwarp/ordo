import { api, ApiFailure } from '@ordo/client';
import { drawnMediaIds, newId, type Presentation, slideMediaIds } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { Toasts } from '../../components/Toasts.tsx';
import { errorText, toast } from '../../state/toasts.ts';
import { listGuestDecks } from './store.ts';

type DropoffInfo = {
  id: string;
  title: string;
  sponsorName: string;
  targetBooth: boolean;
  expiresAt: string;
};

type SubmitRes = {
  submission: {
    id: string;
    deckTitle: string;
    slideCount: number;
    rev: number;
    status: string;
  };
  receipt?: string;
};

const receiptKey = (id: string) => `ordo.dropoff.receipt:${id}`;

/** Does this deck show pictures or clips? They stay in this browser: a drop-off takes the slides only. */
export const namesMedia = (p: Presentation): boolean =>
  !!p.backgroundMediaId ||
  p.sections.some((sec) =>
    sec.slides.some((s) => !!s.backgroundMediaId || [...drawnMediaIds(s), ...slideMediaIds(s)].length > 0),
  );

/**
 * Untrusted guest drop-off page (`#/dropoff/<id>.<secret>`, Bridges B1 & B3).
 * Lets a visiting speaker submit a local Guest Deck (or quick slides) into the church's
 * quarantined intake without needing an account, and later send an updated revision using their receipt.
 */
export function DropoffPage({ id, secret }: { id: string; secret: string }) {
  const at = `/dropoff/${encodeURIComponent(id)}`;
  const [info, setInfo] = useState<DropoffInfo>();
  const [problem, setProblem] = useState('');
  const [guestName, setGuestName] = useState('');
  const [guestDecks, setGuestDecks] = useState<Presentation[]>([]);
  const [chosenDeckId, setChosenDeckId] = useState<string>('custom');
  const [deckTitle, setDeckTitle] = useState('Sunday Message');
  const [slideText, setSlideText] = useState('Welcome!\n\n---\n\nMain Point\nGrace and peace to you');
  const [receipt, setReceipt] = useState<string | undefined>(() => {
    try {
      return localStorage.getItem(receiptKey(id)) ?? undefined;
    } catch {
      return undefined;
    }
  });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<SubmitRes['submission']>();

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        await api(`${at}/open`, { method: 'POST', json: { secret } });
        const d = await api<DropoffInfo>(at);
        if (alive) setInfo(d);
      } catch (e) {
        if (alive) setProblem(e instanceof ApiFailure ? e.message : errorText(e));
      }
    })();
    void listGuestDecks().then((list) => {
      if (alive) {
        setGuestDecks(list);
        if (list.length > 0) setChosenDeckId(list[0]!.id);
      }
    });
    return () => {
      alive = false;
    };
  }, [at, secret]);

  const buildSections = (): { title: string; sections: Presentation['sections'] } => {
    if (chosenDeckId !== 'custom') {
      const picked = guestDecks.find((d) => d.id === chosenDeckId);
      if (picked) return { title: picked.title, sections: picked.sections };
    }
    const chunks = slideText
      .split(/\n---+\n/g)
      .map((s) => s.trim())
      .filter(Boolean);
    const slides = (chunks.length ? chunks : ['Slide 1']).map((text) => ({
      id: newId(),
      objects: [
        {
          id: newId(),
          type: 'text' as const,
          text,
          box: { x: 120, y: 220, w: 1680, h: 640, rotation: 0 },
          opacity: 1,
          style: {
            fontFamily: 'Inter',
            fontSizePx: 64,
            fontWeight: 600,
            fontStyle: 'normal' as const,
            color: { r: 255, g: 255, b: 255, a: 1 },
            align: 'center' as const,
            valign: 'middle' as const,
            lineHeight: 1.25,
            letterSpacing: 0,
            padding: 0,
            transform: 'none' as const,
          },
        },
      ],
    }));
    return {
      title: deckTitle.trim() || 'Guest Deck',
      sections: [{ id: newId(), label: 'Slides', short: 'S', slides }],
    };
  };

  const submit = async (asUpdate: boolean) => {
    if (!guestName.trim()) {
      toast('Please enter your name so the team knows who sent these slides.', 'warn');
      return;
    }
    setBusy(true);
    try {
      const { title, sections } = buildSections();
      const res = await api<SubmitRes>(`${at}/submit`, {
        method: 'POST',
        json: {
          guestName: guestName.trim(),
          title,
          sections,
          ...(asUpdate && receipt ? { receipt } : {}),
        },
      });
      if (res.receipt) {
        setReceipt(res.receipt);
        try {
          localStorage.setItem(receiptKey(id), res.receipt);
        } catch {
          /* ignore */
        }
      }
      setSent(res.submission);
      toast(
        asUpdate
          ? `Sent updated version (rev ${res.submission.rev}) for review.`
          : 'Slides sent to the church inbox for review.',
        'ok',
      );
    } catch (e) {
      toast(`Could not submit slides: ${errorText(e)}`, 'error', 8000);
    } finally {
      setBusy(false);
    }
  };

  const picked = guestDecks.find((d) => d.id === chosenDeckId);
  const pictures = !!picked && namesMedia(picked);

  if (!info)
    return (
      <div className="center">
        <div className="card col" style={{ maxWidth: 420 }}>
          {problem ? (
            <span data-dropoff-problem>{problem}</span>
          ) : (
            <span className="muted">Opening drop-off…</span>
          )}
        </div>
        <Toasts all />
      </div>
    );

  return (
    <div className="center" style={{ padding: 24 }} data-dropoff-page>
      <div className="card col" style={{ maxWidth: 540, width: '100%', gap: 14, padding: 24 }}>
        <div>
          <span className="muted small">Sponsored slide drop-off · {info.sponsorName}</span>
          <h2 style={{ margin: '4px 0 0' }}>{info.title}</h2>
          <p className="muted small" style={{ margin: '4px 0 0' }}>
            No account needed. Your slides go into a review inbox and never appear on screens until accepted.
            Open until {new Date(info.expiresAt).toLocaleDateString()}.
          </p>
        </div>

        <label className="field">
          <span>Your name</span>
          <input
            type="text"
            placeholder="e.g. Pastor Alex"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            data-dropoff-name
          />
        </label>

        {guestDecks.length > 0 && (
          <label className="field">
            <span>Deck to send</span>
            <select
              value={chosenDeckId}
              onChange={(e) => setChosenDeckId(e.target.value)}
              data-dropoff-select
            >
              {guestDecks.map((d) => (
                <option key={d.id} value={d.id}>
                  Local guest deck: {d.title} ({d.sections.reduce((n, s) => n + s.slides.length, 0)} slides)
                </option>
              ))}
              <option value="custom">Write quick slides here…</option>
            </select>
          </label>
        )}

        {pictures && (
          <div className="banner" role="note" data-dropoff-no-pictures>
            Only the words and shapes of this deck are sent. Send its pictures and clips to {info.sponsorName}{' '}
            another way, for example as a downloaded deck file by email.
          </div>
        )}

        {chosenDeckId === 'custom' && (
          <>
            <label className="field">
              <span>Deck title</span>
              <input
                type="text"
                value={deckTitle}
                onChange={(e) => setDeckTitle(e.target.value)}
                data-dropoff-title
              />
            </label>
            <label className="field">
              <span>Slides (separate slides with ---)</span>
              <textarea
                rows={6}
                value={slideText}
                onChange={(e) => setSlideText(e.target.value)}
                data-dropoff-slides
              />
            </label>
          </>
        )}

        {sent && (
          <div className="banner" role="status" data-dropoff-sent>
            <b>Sent “{sent.deckTitle}”</b> ({sent.slideCount} slides · revision {sent.rev}). Waiting for{' '}
            {info.sponsorName} to accept.
          </div>
        )}

        <div className="row" style={{ gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {receipt && (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void submit(true)}
              data-dropoff-update
            >
              {busy ? 'Sending…' : 'Send updated version'}
            </button>
          )}
          <button
            type="button"
            className={receipt ? 'ghost' : 'primary'}
            disabled={busy}
            onClick={() => void submit(false)}
            data-dropoff-submit
          >
            {busy ? 'Sending…' : receipt ? 'Send as new deck' : 'Send slides'}
          </button>
        </div>
      </div>
      <Toasts all />
    </div>
  );
}
