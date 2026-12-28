import type { InvitationMade, InvitationReq, PersonAccess, PersonRow, TeamRow } from '@ordo/protocol';
import { type FormEvent, useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Field } from '../../components/fields.tsx';
import { QrCode } from '../../components/QrCode.tsx';
import { Radios } from '../../components/Radios.tsx';
import { useSession } from '../../state/session.ts';
import { whyNot } from '../../state/toasts.ts';
import { APP_NAME, appUrl } from '../auth/links.ts';
import { invite, loadPeople } from './data.ts';
import { AccessFields, CopyField, TeamPicks } from './parts.tsx';
import { dayWords, opensNothing } from './words.ts';

type Kind = InvitationReq['kind'];

const HOW: Record<Kind, { label: string; noun?: string; hint: string; go: string }> = {
  address: {
    label: 'Address',
    hint: 'You know the address of their Google account. Only that account gets in.',
    go: 'Invite',
  },
  link: {
    label: 'Link',
    noun: 'link',
    hint: 'You do not know the address. Whoever opens the link first gets in, once, in the next 14 days.',
    go: 'Make the link',
  },
  qr: {
    label: 'QR code',
    noun: 'QR code',
    hint: 'For someone standing next to you. They scan the code with their phone within 10 minutes.',
    go: 'Show the code',
  },
};

/**
 * Invites someone: by the address of their Google account, or with a link or QR code that works once. `person`: one more
 * Google account for someone who is here already, who keeps their access.
 */
export function InviteDialog(props: { teams: TeamRow[]; person?: PersonRow; onClose: () => void }) {
  const { person } = props;
  const google = useSession((s) => s.me?.accounts?.google !== false);
  const [kind, setKind] = useState<Kind>('address');
  const [email, setEmail] = useState('');
  const [access, setAccess] = useState<PersonAccess>({ decks: true, booth: 'none', admin: false });
  const [teams, setTeams] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [made, setMade] = useState<InvitationMade>();
  const nothing = !person && opensNothing(access);
  const ready = !busy && !nothing && (kind !== 'address' || !!email.trim());

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(undefined);
    try {
      const has = person ?? access;
      setMade(
        await invite({
          kind,
          ...(kind === 'address' ? { email: email.trim() } : {}),
          decks: has.decks,
          booth: has.booth,
          admin: has.admin,
          teams: person ? [] : teams,
          ...(person ? { person: person.id } : {}),
        }),
      );
      void loadPeople();
    } catch (err) {
      setError(whyNot(err));
    } finally {
      setBusy(false);
    }
  };

  if (made) return <Invited key={made.id} made={made} onClose={props.onClose} again={() => void send()} />;
  return (
    <Dialog
      title={person ? `One more account for ${person.name}` : 'Invite someone'}
      width={560}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" form="invite" className="primary" disabled={!ready}>
            {HOW[kind].go}
          </button>
        </>
      }
    >
      <form id="invite" className="people-form" onSubmit={(e) => void send(e)} data-invite>
        {!google && (
          <div className="banner">
            Signing in with Google is not set up on this hub, so nobody can accept an invitation yet.
          </div>
        )}
        {person && (
          <p>
            {person.name} can then sign in with either Google account. Both open the same decks, and what they
            can open stays as it is.
          </p>
        )}
        <div className="col" style={{ gap: 6 }}>
          <Radios
            label="How to invite"
            bar
            value={kind}
            options={(Object.keys(HOW) as Kind[]).map((value) => ({ value, label: HOW[value].label }))}
            onChange={setKind}
          />
          <span className="invite-hints muted small">
            {(Object.keys(HOW) as Kind[]).map((k) => (
              <span key={k} style={{ visibility: k === kind ? undefined : 'hidden' }}>
                {HOW[k].hint}
              </span>
            ))}
          </span>
        </div>
        {/* There for every way to invite: choosing one does not move the window. */}
        <Field label="Address of their Google account">
          <input
            type="email"
            autoFocus
            autoComplete="off"
            placeholder={kind === 'address' ? 'name@example.org' : `Not needed for a ${HOW[kind].noun}`}
            disabled={kind !== 'address'}
            value={kind === 'address' ? email : ''}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        {!person && (
          <>
            <AccessFields value={access} onChange={setAccess} />
            <TeamPicks teams={props.teams} value={teams} onChange={setTeams} />
          </>
        )}
        {!person && (
          <span className="muted" style={{ visibility: nothing ? undefined : 'hidden' }}>
            Choose what this person can open.
          </span>
        )}
        {error && (
          <div className="banner red" role="alert">
            {error}
          </div>
        )}
      </form>
    </Dialog>
  );
}

/** What to do next: ordo sends no mail, so the person who invites tells them. */
function Invited(props: { made: InvitationMade; again: () => void; onClose: () => void }) {
  const { made } = props;
  const app = made.decks || made.admin ? 'decks' : 'booth';
  const [url] = useState(() => new URL(appUrl(app), location.href).href);
  const footer = (
    <button type="button" className="primary" onClick={props.onClose}>
      Done
    </button>
  );
  if (made.kind === 'address')
    return (
      <Dialog title={`${made.email} is invited`} width={520} onClose={props.onClose} footer={footer}>
        <div className="people-form" data-invited="address">
          <p>
            ordo doesn’t send email. Tell them to open {APP_NAME[app]} at this address and choose{' '}
            <b>Continue with Google</b> with the account {made.email}.
          </p>
          <CopyField label={`Address of ${APP_NAME[app]}`} text={url} />
          <span className="muted small">The invitation ends on {dayWords(made.expiresAt)}.</span>
        </div>
      </Dialog>
    );
  if (made.kind === 'link') return <LinkInvite {...props} />;
  return <QrInvite {...props} footer={footer} />;
}

/** The link, shown this once: closing asks first while it has not been copied. */
function LinkInvite({ made, onClose }: { made: InvitationMade; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const close = async () => {
    if (
      copied ||
      (await confirmDialog(
        'Have you copied the link?',
        'It is not shown again. Without it, withdraw the invitation and make a new one.',
        'Close',
      ))
    )
      onClose();
  };
  return (
    <Dialog
      title="Send them this link"
      width={560}
      onClose={() => void close()}
      footer={
        <button type="button" className="primary" onClick={() => void close()}>
          Done
        </button>
      }
    >
      <div className="people-form" data-invited="link">
        <CopyField label="Invitation link" text={made.url ?? ''} onCopied={() => setCopied(true)} />
        <p>
          <b>Copy it now; it won’t be shown again.</b> It works once, until {dayWords(made.expiresAt)}.
          Whoever opens it first gets in, so send it to that person only.
        </p>
      </div>
    </Dialog>
  );
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const ASK_MS = 3000;

function QrInvite(props: {
  made: InvitationMade;
  again: () => void;
  onClose: () => void;
  footer: React.ReactNode;
}) {
  const { made } = props;
  // The hub's time to live, counted on this computer's clock: the two may differ by minutes.
  const [end] = useState(() => Date.now() + Date.parse(made.expiresAt) - Date.parse(made.createdAt));
  const [left, setLeft] = useState(() => end - Date.now());
  /** Who came in; '' when the code is gone and nobody is new (another admin withdrew it). */
  const [who, setWho] = useState<string>();
  const over = left <= 0;
  const waiting = who === undefined && !over;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => setLeft(end - Date.now()), 500);
    return () => clearInterval(t);
  }, [waiting, end]);
  // Someone has come in when the invitation is no longer in the list; who it was is whoever is new in it.
  useEffect(() => {
    if (!waiting) return;
    let gone = false;
    let before: Set<string> | undefined;
    const ask = async () => {
      const d = await loadPeople();
      if (gone || !d) return;
      before ??= new Set(d.people.map((p) => p.id));
      if (d.invitations.some((i) => i.id === made.id)) return;
      setWho(made.person?.name ?? d.people.find((p) => !before?.has(p.id))?.name ?? '');
    };
    void ask();
    const t = setInterval(() => void ask(), ASK_MS);
    return () => {
      gone = true;
      clearInterval(t);
    };
  }, [waiting, made.id, made.person?.name]);
  return (
    <Dialog title="Scan this code" width={440} onClose={props.onClose} footer={props.footer}>
      <div className="people-qr" data-invited="qr" role="status">
        {who ? (
          <p className="banner green">{who} has joined.</p>
        ) : over || who === '' ? (
          <>
            <p>{over ? 'The code has expired.' : 'The code was used or withdrawn. It no longer works.'}</p>
            <button type="button" onClick={props.again}>
              Show a new code
            </button>
          </>
        ) : (
          <>
            <QrCode text={made.url ?? ''} label="QR code with the invitation link" />
            <p>Have them scan it with their phone’s camera and sign in with Google.</p>
            <span className="muted small" aria-live="off">
              Works once; expires in {clock(left)}.
            </span>
          </>
        )}
      </div>
    </Dialog>
  );
}
