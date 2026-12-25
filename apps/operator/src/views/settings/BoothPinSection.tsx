import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type BoothComputerRow, type BoothPinRes, type BoothPinRules } from '@ordo/protocol';
import { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useVenueLive } from '../../lib/venueLive.ts';
import { useLive } from '../../state/live.ts';
import { useSession } from '../../state/session.ts';
import { guardedLogout } from '../../state/signOut.ts';
import { toast, whyNot } from '../../state/toasts.ts';
import { copyText } from '../auth/links.ts';
import { seenWords } from './BoothComputersPage.tsx';

/** The two switches of the hub as the one question an admin has: where does the booth PIN open Booth? */
type Where = 'anywhere' | 'church' | 'booths';
export const whereOf = (r: BoothPinRules): Where =>
  r.anywhere ? 'anywhere' : r.churchNetwork ? 'church' : 'booths';
const RULES: Record<Where, BoothPinRules> = {
  anywhere: { anywhere: true, churchNetwork: true },
  church: { anywhere: false, churchNetwork: true },
  booths: { anywhere: false, churchNetwork: false },
};
const WHERE: readonly { value: Where; label: string; hint: string }[] = [
  {
    value: 'anywhere',
    label: 'Everywhere',
    hint: 'Whoever knows the PIN can open Booth, also from the internet.',
  },
  {
    value: 'church',
    label: 'On booth computers, and from the church network',
    hint: 'So that another computer at church can open Booth with the PIN, if a booth computer breaks or its browser is cleared.',
  },
  { value: 'booths', label: 'On booth computers only', hint: 'Nowhere else, also not at church.' },
];

/**
 * What to ask before the PIN counts in fewer places, or undefined. A booth computer keeps opening with the PIN wherever it is, so
 * one that somebody set up who only knew the PIN would stay a way in: the admin looks whether they know it.
 */
export function strangersQuestion(
  rows: readonly BoothComputerRow[],
): { title: string; text: string } | undefined {
  const byPin = rows.filter((r) => r.byPin);
  if (!byPin.length) return undefined;
  const lines = byPin.map((r) =>
    r.lastSeen ? `${r.name}, last opened ${seenWords(r.lastSeen)}` : `${r.name}, not opened yet`,
  );
  return {
    title: byPin.length === 1 ? 'Do you know this booth computer?' : 'Do you know these booth computers?',
    text: `${byPin.length === 1 ? 'It was' : 'They were'} set up with only the PIN, and will still open with it, wherever ${byPin.length === 1 ? 'it is' : 'they are'}:\n\n${lines.join('\n')}\n\nRetire a computer that is not the church’s under Booth computers.`,
  };
}

/** Whoever set ordo up is still here with the PIN, and an admin only with their account. */
function NotAdmin() {
  const pin = useSession((s) => !!s.me && !s.me.person);
  // Signing in with the account ends this session: not while a service may be run with it.
  const live = useLive((s) => s.state.mode === 'live');
  const venue = useVenueLive((s) => !!s.live);
  return (
    <div className="col" style={{ gap: 8, alignItems: 'flex-start' }} data-section="booth-pin">
      <span className="muted small">
        An admin chooses where the booth PIN works.
        {pin && ' If you are an admin, sign in with your account.'}
      </span>
      {pin && !live && !venue && (
        <button type="button" className="small" data-use-account onClick={() => void guardedLogout()}>
          Sign in with your account
        </button>
      )}
    </div>
  );
}

/** Settings → PINs, with accounts: where the booth PIN works, and how this visit looks to the hub (design/34 §5). */
export function BoothPinSection() {
  const admin = useSession((s) => s.me?.person?.admin === true);
  const [res, setRes] = useState<BoothPinRes>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState<Where>();
  const load = useCallback(
    () =>
      api<BoothPinRes>(ACCOUNT_ROUTES.boothPin).then(
        (r) => {
          setRes(r);
          setError(undefined);
        },
        (e: unknown) => setError(whyNot(e)),
      ),
    [],
  );
  useEffect(() => {
    if (admin) void load();
  }, [admin, load]);
  if (!admin) return <NotAdmin />;
  const choose = async (to: Where) => {
    if (!res || saving || to === whereOf(res)) return;
    if (
      to === 'booths' &&
      !res.booths &&
      !(await confirmDialog(
        'There is no booth computer yet',
        'The booth PIN would then open Booth nowhere, and only people with an account could run a service. Set up the booth computer first.',
        'Do it anyway',
        true,
      ))
    )
      return;
    setSaving(to);
    try {
      if (WHERE.findIndex((w) => w.value === to) > WHERE.findIndex((w) => w.value === whereOf(res))) {
        const ask = strangersQuestion(await api<BoothComputerRow[]>(ACCOUNT_ROUTES.boothComputers));
        if (ask && !(await confirmDialog(ask.title, ask.text, 'I know them, save'))) return;
      }
      setRes(await api<BoothPinRes>(ACCOUNT_ROUTES.boothPin, { method: 'PUT', json: RULES[to] }));
      toast('Saved', 'ok');
    } catch (e) {
      toast(whyNot(e), 'error', 8000);
    } finally {
      setSaving(undefined);
    }
  };
  return (
    <div className="col" style={{ gap: 10 }} data-section="booth-pin">
      <h2>Where the booth PIN works</h2>
      {error && (
        <div className="banner red row wrap" role="alert">
          <span className="grow">{error}</span>
          <button type="button" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {!res && !error && <span className="muted">Loading…</span>}
      {res && <BoothPinRulesView res={res} saving={saving} onChoose={(w) => void choose(w)} />}
    </div>
  );
}

export function BoothPinRulesView(props: { res: BoothPinRes; saving?: Where; onChoose: (w: Where) => void }) {
  const { res } = props;
  const now = props.saving ?? whereOf(res);
  return (
    <>
      <div role="radiogroup" aria-label="Where the booth PIN works" className="col" style={{ gap: 10 }}>
        {WHERE.map((w) => (
          <label
            key={w.value}
            style={{
              display: 'grid',
              gridTemplateColumns: 'auto minmax(0, 1fr)',
              gap: '1px 10px',
              cursor: 'pointer',
            }}
          >
            <input
              type="radio"
              name="booth-pin-where"
              checked={now === w.value}
              disabled={!!props.saving}
              style={{ margin: '1px 0 0' }}
              onChange={() => props.onChoose(w.value)}
            />
            <span>{w.label}</span>
            <span className="muted small" style={{ gridColumn: 2 }}>
              {w.hint}
            </span>
          </label>
        ))}
      </div>
      <span className="muted small">
        If you allow fewer places, computers elsewhere that were opened with the PIN are signed out at once.
        That has to wait while a service is running.
      </span>
      {!res.booths && (
        <span className="muted small">
          No booth computer is set up yet: <a href="#/settings/booths">Booth computers</a>.
        </span>
      )}
      <div className="card col" style={{ gap: 6 }} data-seen={res.seen.churchNetwork ? 'church' : 'outside'}>
        <span>
          The hub sees this visit as{' '}
          <b>{res.seen.churchNetwork ? 'from the church network' : 'from outside the church'}</b>{' '}
          <span className="muted">({res.seen.address})</span>.
        </span>
        <span className="muted small">
          Check this before you rely on the church network: connect a computer to the internet through the
          mobile data of a phone, and open this page there once. If it says "from the church network" there
          too, the hub cannot tell the two apart. Then choose "On booth computers only".
        </span>
      </div>
      {res.google && (
        <div className="col" style={{ gap: 6 }} data-return-addresses>
          <h2>Google's return addresses</h2>
          <span className="muted small">
            Whoever set up "Sign in with Google" enters these in Google's console, exactly like this. The last
            one is for signing in at the address without "op." or "decks.".
          </span>
          {res.google.returnAddresses.map((a) => (
            <div key={a} className="row">
              <input
                readOnly
                className="grow"
                aria-label="Return address"
                value={a}
                style={{ minWidth: 0 }}
              />
              <button
                type="button"
                aria-label={`Copy ${a}`}
                onClick={() =>
                  void copyText(a).then((ok) =>
                    ok ? toast('Copied', 'ok') : toast('Select the text and copy it yourself.', 'warn'),
                  )
                }
              >
                <Icon name="copy" /> Copy
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
