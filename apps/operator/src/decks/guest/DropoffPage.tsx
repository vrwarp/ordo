import { api, ApiFailure } from '@ordo/client';
import { type Media, newId, type Presentation } from '@ordo/domain';
import { useEffect, useMemo, useState } from 'react';
import { Toasts } from '../../components/Toasts.tsx';
import { errorText, toast } from '../../state/toasts.ts';
import { deckToSend, sendPictures, type ToSend } from './pictures.ts';
import { listGuestDecks, loadGuestDoc, readGuestFile } from './store.ts';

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

const leftWords = (n: number) => (n === 1 ? 'One picture or clip was' : `${n} pictures and clips were`);

/** What the guest is told before sending: which pictures go along, and what they have to send another way. */
export function picturesWords(t: Pick<ToSend, 'pictures' | 'left'>, church: string): string {
  const n = t.pictures.length;
  const go = n
    ? `${n === 1 ? 'The picture' : `The ${n} pictures`} of this deck ${n === 1 ? 'is' : 'are'} sent too.`
    : '';
  if (!t.left) return go;
  const stay = t.left === 1 ? 'One clip or large picture stays' : `${t.left} clips or large pictures stay`;
  return `${go} ${stay} here. Send ${t.left === 1 ? 'it' : 'them'} to ${church} another way, for example as a downloaded deck file by email.`.trim();
}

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
  const [guestMedia, setGuestMedia] = useState<Media[]>([]);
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
  /** What is being sent, while pictures are. */
  const [step, setStep] = useState('');
  /** How many pictures and clips of what was sent stayed behind. */
  const [behind, setBehind] = useState(0);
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
    void Promise.all([listGuestDecks(), loadGuestDoc()]).then(([list, doc]) => {
      if (alive) {
        setGuestMedia(doc.media);
        setGuestDecks(list);
        if (list.length > 0) setChosenDeckId(list[0]!.id);
      }
    });
    return () => {
      alive = false;
    };
  }, [at, secret]);

  const picked = guestDecks.find((d) => d.id === chosenDeckId);
  const chosen = useMemo(() => (picked ? deckToSend(picked, guestMedia) : undefined), [picked, guestMedia]);

  const toSend = (): ToSend & { title: string } => {
    if (picked && chosen) return { title: picked.title, ...chosen };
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
      pictures: [],
      left: 0,
    };
  };

  const submit = async (asUpdate: boolean) => {
    if (!guestName.trim()) {
      toast('Please enter your name so the team knows who sent these slides.', 'warn');
      return;
    }
    setBusy(true);
    try {
      const { title, sections, pictures, left } = toSend();
      const arrived = await sendPictures(at, pictures, readGuestFile, (n) =>
        setStep(`Sending picture ${n} of ${pictures.length}…`),
      );
      setStep('');
      const res = await api<SubmitRes>(`${at}/submit`, {
        method: 'POST',
        json: {
          guestName: guestName.trim(),
          title,
          sections,
          ...(arrived.length ? { pictures: arrived.map(({ id, hash, name }) => ({ id, hash, name })) } : {}),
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
      setBehind(left + pictures.length - arrived.length);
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
      setStep('');
    }
  };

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

        {!!chosen && (chosen.pictures.length > 0 || chosen.left > 0) && (
          <div className="banner" role="note" data-dropoff-pictures={chosen.pictures.length}>
            {picturesWords(chosen, info.sponsorName)}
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
            {behind > 0 && ` ${leftWords(behind)} not sent.`}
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
              {busy ? step || 'Sending…' : 'Send updated version'}
            </button>
          )}
          <button
            type="button"
            className={receipt ? 'ghost' : 'primary'}
            disabled={busy}
            onClick={() => void submit(false)}
            data-dropoff-submit
          >
            {busy ? step || 'Sending…' : receipt ? 'Send as new deck' : 'Send slides'}
          </button>
        </div>
      </div>
      <Toasts all />
    </div>
  );
}
