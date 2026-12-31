import { api } from '@ordo/client';
import type { Presentation } from '@ordo/domain';
import { useCallback, useEffect, useState } from 'react';
import { useHistoryLayer } from '../../lib/useHistoryLayer.ts';
import { upsertLocal } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { dropoffUrl, editHash } from '../route.ts';
import { SubmissionReview } from './SubmissionReview.tsx';

type DropoffLink = {
  id: string;
  title: string;
  sponsorName: string;
  targetBooth: boolean;
  expiresAt: string;
  submissions: number;
};

export type Submission = {
  id: string;
  dropoffId: string;
  dropoffTitle: string;
  guestName: string;
  deckTitle: string;
  slideCount: number;
  rev: number;
  status: 'pending' | 'accepted' | 'dismissed';
  acceptedPresentationId?: string;
  targetBooth: boolean;
  updatedAt: string;
};

/**
 * Trusted Drop-off & Guest Submissions Inbox modal (Bridges B1 & B3).
 * Lets trusted users mint time-boxed drop-off links, look at quarantined guest decks (`SubmissionReview`), and accept
 * new decks or proposed revisions into their library / Booth.
 */
export function DropoffInbox({ onClose }: { onClose: () => void }) {
  const [links, setLinks] = useState<DropoffLink[]>([]);
  const [subs, setSubs] = useState<Submission[]>([]);
  const [title, setTitle] = useState('Sunday Guest Slides');
  const [days, setDays] = useState(7);
  const [targetBooth, setTargetBooth] = useState(true);
  const [createdUrl, setCreatedUrl] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** The submission whose slides are shown in place of the inbox. */
  const [looking, setLooking] = useState<string>();
  useHistoryLayer(!!looking, () => setLooking(undefined));

  const load = useCallback(async () => {
    try {
      const r = await api<{ links: DropoffLink[]; submissions: Submission[] }>('/dropoffs');
      setLinks(r.links);
      setSubs(r.submissions);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setBusy(true);
    try {
      const made = await api<DropoffLink & { secret: string }>('/dropoffs', {
        method: 'POST',
        json: { title: title.trim() || 'Guest Slides', days, targetBooth },
      });
      const url = dropoffUrl(made.id, made.secret);
      setCreatedUrl(url);
      await navigator.clipboard?.writeText(url).catch(() => undefined);
      toast('Drop-off link created and copied.', 'ok');
      await load();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    try {
      await api(`/dropoffs/${encodeURIComponent(id)}`, { method: 'DELETE' });
      toast('Drop-off link ended.', 'ok');
      await load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const accept = async (sub: Submission, shareWithBooth: boolean) => {
    setBusy(true);
    try {
      const res = await api<{ presentation: Presentation; updatedExisting: boolean }>(
        `/dropoffs/submissions/${encodeURIComponent(sub.id)}/accept`,
        { method: 'POST', json: { shareWithBooth, rev: sub.rev } },
      );
      upsertLocal('presentations', res.presentation);
      toast(
        res.updatedExisting
          ? `Updated “${res.presentation.title}” with guest revision ${sub.rev}.`
          : `Accepted “${res.presentation.title}” into your decks.`,
        'ok',
      );
    } finally {
      setBusy(false);
      // Also after a refusal: somebody else took it, or the guest sent another version.
      await load();
    }
  };

  const dismiss = async (sub: Submission) => {
    setBusy(true);
    try {
      await api(`/dropoffs/submissions/${encodeURIComponent(sub.id)}?rev=${sub.rev}`, { method: 'DELETE' });
    } finally {
      setBusy(false);
      await load();
    }
  };
  const told = (p: Promise<void>) => void p.catch((e) => toast(errorText(e), 'error'));

  if (looking)
    return (
      <SubmissionReview
        id={looking}
        busy={busy}
        onAccept={(s) => accept(s, s.targetBooth)}
        onDismiss={dismiss}
        onBack={() => setLooking(undefined)}
      />
    );

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Guest drop-off inbox"
      data-dropoff-inbox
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
        style={{ maxWidth: 640, width: '94vw', maxHeight: '86vh', overflowY: 'auto', gap: 16, padding: 20 }}
      >
        <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0 }}>Guest slide drop-off</h3>
          <button type="button" className="ghost small" onClick={onClose}>
            Close
          </button>
        </div>

        <section className="col" style={{ gap: 8 }}>
          <b>Create a drop-off link</b>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="grow"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Sunday Dec 28 guest speaker"
              data-dropoff-create-title
            />
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={1}>1 day</option>
              <option value={7}>7 days</option>
              <option value={14}>14 days</option>
              <option value={30}>30 days</option>
            </select>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void create()}
              data-dropoff-create-btn
            >
              Create link
            </button>
          </div>
          <label className="check">
            <input type="checkbox" checked={targetBooth} onChange={(e) => setTargetBooth(e.target.checked)} />
            <span className="small">Share accepted decks with Booth by default</span>
          </label>
          {createdUrl && (
            <div className="banner col" style={{ gap: 6 }} data-dropoff-created-url>
              <span className="small">Send this link to your guest speaker (shown once):</span>
              <code style={{ wordBreak: 'break-all', fontSize: 12 }}>{createdUrl}</code>
            </div>
          )}
        </section>

        <section className="col" style={{ gap: 8 }}>
          <b>Guest submissions inbox ({subs.filter((s) => s.status === 'pending').length} pending)</b>
          {subs.length === 0 ? (
            <span className="muted small">No guest submissions yet.</span>
          ) : (
            subs.map((s) => (
              <div key={s.id} className="card col" style={{ gap: 6, padding: 12 }} data-submission-id={s.id}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <b>{s.deckTitle}</b>{' '}
                    <span className="muted small">
                      by {s.guestName} · {s.slideCount} slides · rev {s.rev}
                    </span>
                  </div>
                  <span className="small" style={{ fontWeight: 600 }}>
                    {s.status === 'pending'
                      ? s.acceptedPresentationId
                        ? 'Updated version'
                        : 'Pending review'
                      : 'Accepted'}
                  </span>
                </div>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={s.status === 'pending' ? 'primary small' : 'small'}
                    onClick={() => setLooking(s.id)}
                    data-look-submission
                  >
                    Look at the slides
                  </button>
                  {s.status === 'pending' && (
                    <button
                      type="button"
                      className="small"
                      disabled={busy}
                      onClick={() => told(accept(s, s.targetBooth))}
                      data-accept-submission
                    >
                      {s.acceptedPresentationId ? `Accept update (rev ${s.rev})` : 'Accept into My decks'}
                    </button>
                  )}
                  {s.acceptedPresentationId && (
                    <a className="btn small" href={editHash(s.acceptedPresentationId)} onClick={onClose}>
                      Open deck
                    </a>
                  )}
                  <button
                    type="button"
                    className="ghost small"
                    disabled={busy}
                    onClick={() => told(dismiss(s))}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))
          )}
        </section>

        {links.length > 0 && (
          <section className="col" style={{ gap: 6 }}>
            <b>Active drop-off links ({links.length})</b>
            {links.map((l) => (
              <div
                key={l.id}
                className="row"
                style={{ justifyContent: 'space-between', alignItems: 'center' }}
              >
                <span className="small">
                  <b>{l.title}</b> · {l.submissions} sent · ends {new Date(l.expiresAt).toLocaleDateString()}
                </span>
                <button type="button" className="danger small" onClick={() => void revoke(l.id)}>
                  End link
                </button>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
