import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type BoothPinRes, type BoothPinRules } from '@ordo/protocol';
import { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useSession } from '../../state/session.ts';
import { toast, whyNot } from '../../state/toasts.ts';
import { copyText } from '../auth/links.ts';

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

/** Settings → PINs, with accounts: where the booth PIN works, and how this visit looks to the hub (design/32 §5). */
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
  if (!admin)
    return (
      <span className="muted small" data-section="booth-pin">
        An admin chooses where the booth PIN works.
      </span>
    );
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
            Whoever set up "Sign in with Google" enters these two in Google's console, exactly like this.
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
