import { api } from '@ordo/client';
import { useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Check, SegmentedControl } from '../../components/fields.tsx';
import { PageHost } from '../../components/PageHost.tsx';
import { serviceRuns } from '../../lib/venueLive.ts';
import { saveSettings, useLibrary } from '../../state/library.ts';
import { useSession } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { BOOTH_PIN } from './peopleChunk.ts';

/** What the Phones switch says it does (design/28 §9, owner question 5: off by default). */
export const PHONES_HELP =
  'When this is on, videos and other slow jobs uploaded during a service wait until it ends, and the hub accepts changes only from ordo pages that are up to date: reload any ordo tab left open. Phones can sign in either way: they can look at everything, but not change anything or run a service.';

/**
 * What changing a PIN does (design/28 §3.2, §4): the operate PIN signs out the sessions and phones that signed in
 * with it; the edit PIN signs out the sessions that signed in with it and every phone.
 */
const SIGNED_OUT = {
  operatePin: 'Sessions that signed in with it, phones included, are signed out.',
  editPin: 'Sessions that signed in with it and every phone are signed out.',
} as const;
type Which = keyof typeof SIGNED_OUT;
export const pinChangedText = (which: Which): string =>
  `${which === 'operatePin' ? 'Operate' : 'Edit'} PIN changed. ${SIGNED_OUT[which]}`;

/** The same with accounts on, where the operate PIN is called the booth PIN (design/34 §5). */
const SIGNED_OUT_ACCOUNTS: Record<Which, string> = {
  operatePin: 'Computers and phones that were opened with it are signed out.',
  editPin:
    'Whoever signed in with it and every phone opened with a PIN are signed out, and deck links created with a PIN stop working.',
};
export const pinChangedAccounts = (which: Which): string =>
  `${which === 'operatePin' ? 'Booth' : 'Edit'} PIN changed. ${SIGNED_OUT_ACCOUNTS[which]}`;

/** With accounts the booth PIN opens the booth computer, which asks for the new one within a minute, also in a service. */
export async function mayChangeNow(which: 'operatePin' | 'editPin'): Promise<boolean> {
  if (which !== 'operatePin' || !(await serviceRuns())) return true;
  return confirmDialog(
    'A service is running',
    'The booth computer will ask for the new PIN at once, and nobody can run the service there until it’s entered. The screens keep running as they are.',
    'Change PIN',
    true,
  );
}

/** The switch as drawn: the hub's value, or the one being saved. */
export function PhonesSwitch(props: { enabled: boolean; saving?: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="col" style={{ gap: 8 }} data-section="phones">
      <h2>Phones</h2>
      <Check
        label="Phones are used during services"
        value={props.enabled}
        disabled={props.saving}
        onChange={props.onChange}
      />
      <span className="muted small">{PHONES_HELP}</span>
    </div>
  );
}

/**
 * The Phones switch (`settings.phones.enabled`, design/24 "Feature flags are settings"): read from the library
 * store, saved with PUT /settings/phones like the PIN form saves. The store follows the hub's settings delta.
 */
export function PhonesSection() {
  const enabled = useLibrary((s) => s.data.settings.phones?.enabled === true);
  const [pending, setPending] = useState<boolean | undefined>(undefined);
  const save = async (next: boolean) => {
    setPending(next);
    try {
      await api('/settings/phones', { method: 'PUT', json: { enabled: next } });
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setPending(undefined);
    }
  };
  return (
    <PhonesSwitch
      enabled={pending ?? enabled}
      saving={pending !== undefined}
      onChange={(v) => void save(v)}
    />
  );
}

/** What each PIN is for once people have accounts. */
const PIN_IS_FOR = {
  operatePin: 'Opens Booth to run services, without an account.',
  editPin:
    'Still lets someone without an account prepare songs, media and playlists, from anywhere. When everyone who helps has an account, change it and tell nobody.',
};

const lowerFirst = (s: string) => s[0]!.toLowerCase() + s.slice(1);

export function PinsPage() {
  const accounts = useSession((s) => !!s.me?.accounts);
  const [which, setWhich] = useState<Which>('operatePin');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [busy, setBusy] = useState(false);
  const problem = !/^\d{6,12}$/.test(a)
    ? 'PINs are 6 to 12 digits.'
    : a !== b
      ? 'The PINs do not match.'
      : undefined;
  const submit = async () => {
    setBusy(true);
    try {
      if (accounts && !(await mayChangeNow(which))) return;
      await api('/auth/pins', { method: 'PUT', json: { [which]: a } });
      toast((accounts ? pinChangedAccounts : pinChangedText)(which), 'ok', 8000);
      setA('');
      setB('');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="col" style={{ gap: 12, maxWidth: 420 }}>
      <h2>PINs</h2>
      <SegmentedControl
        ariaLabel="Which PIN"
        value={which}
        options={[
          { value: 'operatePin', label: accounts ? 'Booth PIN' : 'Operate PIN' },
          { value: 'editPin', label: 'Edit PIN' },
        ]}
        onChange={(next) => {
          setWhich(next);
          setA('');
          setB('');
        }}
      />
      {accounts && <span className="muted small">{PIN_IS_FOR[which]}</span>}
      <input
        type="password"
        inputMode="numeric"
        aria-label="New PIN"
        placeholder="New PIN"
        value={a}
        onChange={(e) => setA(e.target.value.replace(/\D/g, ''))}
      />
      <input
        type="password"
        inputMode="numeric"
        aria-label="Repeat new PIN"
        placeholder="Repeat new PIN"
        value={b}
        onChange={(e) => setB(e.target.value.replace(/\D/g, ''))}
      />
      <span className="muted small" role="status">
        {a && problem
          ? problem
          : `When it changes: ${lowerFirst((accounts ? SIGNED_OUT_ACCOUNTS : SIGNED_OUT)[which])}`}
      </span>
      <button type="button" className="primary" disabled={!!problem || busy} onClick={() => void submit()}>
        Change {which === 'editPin' ? 'edit' : accounts ? 'booth' : 'operate'} PIN
      </button>
      {accounts && <PageHost name="booth-pin" chunk={BOOTH_PIN} props={{}} />}
      <PhonesSection />
      <GuestDecksSection />
    </div>
  );
}

/**
 * Guest Decks toggle (`settings.guests.enabled`, off by default): admin-only when accounts are enabled
 * (matching BoothPinSection.tsx:78).
 */
export function GuestDecksSection() {
  const me = useSession((s) => s.me);
  const enabled = useLibrary((s) => s.data.settings.guests?.enabled === true);
  const [pending, setPending] = useState<boolean | undefined>(undefined);
  if (me?.accounts && !me.person?.admin) return null;
  const save = async (next: boolean) => {
    setPending(next);
    try {
      await saveSettings('guests', { enabled: next }, { enabled });
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setPending(undefined);
    }
  };
  return (
    <div className="col" style={{ gap: 8 }} data-section="guests">
      <h2>Guest Decks</h2>
      <Check
        label="Allow guests to use Decks without signing in"
        value={pending ?? enabled}
        disabled={pending !== undefined}
        onChange={(v) => void save(v)}
      />
      <span className="muted small">
        Visitors on Decks can create, import, and present decks saved only in their browser. They see nothing
        on this hub and cannot upload to it unless you invite them or share a drop-off link.
      </span>
    </div>
  );
}
