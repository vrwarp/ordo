import { api, ApiFailure, DEMO } from '@ordo/client';
import {
  ACCOUNT_ROUTES,
  type AuthPinReq,
  type AuthPinRes,
  type MeBoothComputer,
  ROUTES,
} from '@ordo/protocol';
import { type ReactNode, useState } from 'react';
import { useDemoWho } from '../../components/DemoPeople.tsx';
import { Icon } from '../../components/Icons.tsx';
import { PageHost } from '../../components/PageHost.tsx';
import { t } from '../../i18n/index.ts';
import { thisIsPhone, useCurrentLayout } from '../../lib/layout.ts';
import { serviceRuns } from '../../lib/venueLive.ts';
import {
  hubGrants,
  readResignFlag,
  finishSignOut,
  refreshSession,
  thisApp,
  useSession,
  writeResignFlag,
} from '../../state/session.ts';
import { errorText, toast, whyNot } from '../../state/toasts.ts';
import { SIGN_IN } from './chunks.ts';
import { phoneSignIn, safariNotInstalled, signInError } from './phoneSignIn.ts';

/**
 * The sign-in. On a hub with accounts (design/34 §3) the booth computer opens with its PIN, and everywhere else a person
 * signs in with Google (SignIn.tsx, a chunk of its own). On a hub without, and for "Use a PIN":
 * PIN login with a large keypad and "remember this device" (prd/09). `autoFocus` is off when the card sits
 * beside a running service (design/15 "Session expiry"): a focused PIN field would take the GO key. A phone
 * gets its own form (design/28 §2.2 "Sign-in"); every other device today's, nothing autofocused on the compact
 * layout (an iPad in a narrow Split View).
 */
export function LoginView({
  autoFocus = true,
  phone = thisIsPhone(),
  over = false,
  onGuest,
  onPair,
}: {
  autoFocus?: boolean;
  /** It lies over a page that must stay as it is: a running service or show, unsaved work. */
  over?: boolean;
  /**
   * This device is a phone (design/28 §3.2: from the screen, so Request Desktop Website still is one). The
   * default is the page's one decision (lib/layout.ts thisIsPhone), so the sign-in and the page agree: an iPad
   * whose `screen` follows a window shrunk by the keyboard never signs in capped (review of P0). Tests set it.
   */
  phone?: boolean;
  /** Decks only: enter browser-local Guest Mode (when enabled by admin and !over). */
  onGuest?: () => void;
  /** Decks only: open an ephemeral 6-digit room pairing code (Phase 4). */
  onPair?: () => void;
} = {}) {
  const compact = useCurrentLayout() === 'compact';
  const me = useSession((s) => s.me);
  const error = useSession((s) => s.error);
  const [own, setOwn] = useState(false);
  const focus = autoFocus && !compact;
  if (me?.accounts) {
    const booth = thisApp() === 'booth' ? me.boothComputer : undefined;
    if (booth && !own)
      return (
        <BoothComputerLogin booth={booth} autoFocus={focus} phone={phone} onAccount={() => setOwn(true)} />
      );
    return (
      <PageHost
        name="signin"
        chunk={SIGN_IN}
        props={{
          autoFocus: focus,
          phone,
          over,
          ...(booth ? { onBack: () => setOwn(false) } : {}),
          ...(!over && onGuest ? { onGuest } : {}),
          ...(!over && onPair ? { onPair } : {}),
        }}
      />
    );
  }
  // The booth computer, signed out, starts while the hub is away (App.tsx): there is nothing to check a PIN with.
  if (!me && error)
    return (
      <div className="center">
        <span className="muted" role="status" data-connecting>
          {error}
        </span>
      </div>
    );
  const guestFoot =
    !over && (onGuest || onPair) ? (
      <div className="col" style={{ gap: 6, width: '100%', alignItems: 'center' }}>
        {onGuest && (
          <button type="button" className="ghost small" data-guest-decks onClick={onGuest}>
            Continue as guest (saved on this computer)
          </button>
        )}
        {onPair && (
          <button type="button" className="ghost small" data-pair-open onClick={onPair}>
            Open with presentation code
          </button>
        )}
      </div>
    ) : undefined;
  if (phone) return <PhoneLoginView foot={guestFoot} />;
  return <RegularLoginView autoFocus={focus} foot={guestFoot} />;
}

/** The booth computer (design/34 §5): the keypad under its name, or one button where the PIN is switched off. */
function BoothComputerLogin(props: {
  booth: MeBoothComputer;
  autoFocus: boolean;
  phone: boolean;
  onAccount: () => void;
}) {
  const { booth } = props;
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const account = (
    <>
      {DEMO && booth.pin && <DemoPin />}
      <button type="button" className="ghost small" data-use-account onClick={props.onAccount}>
        Sign in with your account
      </button>
    </>
  );
  if (booth.pin)
    return (
      <PinLogin
        autoFocus={props.autoFocus}
        phone={props.phone}
        title={booth.name}
        prompt="Enter the booth PIN"
        foot={account}
      />
    );
  const open = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      await finishSignOut();
      await api(ACCOUNT_ROUTES.booth, { method: 'POST', json: props.phone ? { cap: 'light' } : {} });
      await refreshSession();
    } catch (e) {
      setErr(whyNot(e));
      // An admin may have switched the PIN on again meanwhile: the page asks what this computer is now.
      void refreshSession();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="center">
      <div className="card col" style={CARD} data-booth-open>
        <h2 style={NAME}>{booth.name}</h2>
        <button type="button" className="primary big" disabled={busy} onClick={() => void open()}>
          {busy ? 'Opening…' : 'Open Booth'}
        </button>
        {err && (
          <div className="banner red" role="alert">
            {err}
          </div>
        )}
        {account}
      </div>
    </div>
  );
}

/** The demo's PIN is no secret: whoever tried "Lock now" there must get in again. */
function DemoPin() {
  const pin = useDemoWho()?.pin;
  return pin ? (
    <span className="muted small" data-demo-pin>
      The demo PIN is {pin}
    </span>
  ) : null;
}

const CARD = { alignItems: 'center', gap: 14, padding: 28 } as const;
/** A name someone typed: as wide as the keypad, over as many lines as it needs. */
const NAME = { maxWidth: 260, margin: 0, textAlign: 'center', overflowWrap: 'anywhere' } as const;

const EDIT_PIN =
  'This is the edit PIN: you can prepare, but not run the service. To run it, lock Booth and enter the booth PIN.';
/** The booth computer opens with the edit PIN too, without Live: while a service runs, whoever typed it is told why. */
export async function sayEditPin(): Promise<void> {
  const { me } = useSession.getState();
  if (thisApp() === 'booth' && me?.boothComputer && !me.person && me.role === 'edit' && (await serviceRuns()))
    toast(EDIT_PIN, 'warn', 20_000);
}

/** What the keypad says when it is not the whole sign-in: a hub with accounts names its PINs, and leads elsewhere too. */
export type PinWords = { title?: string; prompt?: string; foot?: ReactNode };

/** The keypad of this device: a phone's own, or the regular one. */
export function PinLogin({ phone, autoFocus, ...words }: PinWords & { phone: boolean; autoFocus: boolean }) {
  return phone ? <PhoneLoginView {...words} /> : <RegularLoginView {...words} autoFocus={autoFocus} />;
}

function RegularLoginView({
  autoFocus,
  title,
  prompt = 'Enter the operate or edit PIN',
  foot,
}: PinWords & { autoFocus: boolean }) {
  const [pin, setPin] = useState('');
  const [remember, setRemember] = useState(true);
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (pin.length < 6 || busy) return;
    setBusy(true);
    setErr(undefined);
    try {
      // Of whoever left while the hub was away: afterwards it would end this one.
      await finishSignOut();
      const req: AuthPinReq = { pin, remember };
      await api<AuthPinRes>(ROUTES.pin, { method: 'POST', json: req });
      await refreshSession();
      void sayEditPin();
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 429)
        setErr(e.message || 'Too many attempts. Try again in 15 minutes.');
      else if (e instanceof ApiFailure && e.status === 401) setErr('Wrong PIN.');
      else setErr(useSession.getState().me?.accounts ? whyNot(e) : errorText(e));
      setPin('');
    } finally {
      setBusy(false);
    }
  };
  const press = (d: string) => setPin((p) => (p.length < 12 ? p + d : p));
  return (
    <div className="center">
      <form
        className="card col"
        style={{ alignItems: 'center', gap: 14, padding: 28 }}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2 style={title ? NAME : undefined}>{title ?? 'ordo'}</h2>
        <span className="muted">{prompt}</span>
        <input
          className="pin"
          type="password"
          inputMode="numeric"
          autoComplete="current-password"
          autoFocus={autoFocus}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
        />
        <Keypad pin={pin} busy={busy} setPin={setPin} press={press} />
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember this device (12 hours)
        </label>
        {err && <div className="banner red">{err}</div>}
        {foot}
      </form>
    </div>
  );
}

function Keypad(props: {
  pin: string;
  busy: boolean;
  setPin: (f: (p: string) => string) => void;
  press: (d: string) => void;
}) {
  const { pin, busy, setPin, press } = props;
  return (
    <div className="keypad">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
        <button key={d} type="button" onClick={() => press(d)}>
          {d}
        </button>
      ))}
      <button type="button" aria-label="Backspace" onClick={() => setPin((p) => p.slice(0, -1))}>
        <Icon name="backspace" size={18} />
      </button>
      <button type="button" onClick={() => press('0')}>
        0
      </button>
      <button type="submit" className="primary" disabled={pin.length < 6 || busy}>
        OK
      </button>
    </div>
  );
}

/** The phone's notes under the keypad: as wide as the keypad, centred. */
const NOTE = { maxWidth: 260, margin: 0, textAlign: 'center' } as const;

/**
 * A phone's sign-in (design/28 §2.2 "Sign-in", §3.2): the keypad as today, never remembered (no checkbox), the
 * cap asked for when the hub grants it, the venue it signs in to, one line on what a phone may do, Safari's
 * home-screen note, nothing focused on open, and a lockout's end in the phone's own time. After the one
 * sign-out of a pre-upgrade session it says why (state/session.ts).
 */
function PhoneLoginView({ title, prompt = t('signin.prompt'), foot }: PinWords) {
  const me = useSession((s) => s.me);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [resigned] = useState(() => readResignFlag() === 'signed-out');
  const host = typeof location === 'undefined' ? '' : location.host;
  const submit = async () => {
    if (pin.length < 6 || busy) return;
    setBusy(true);
    setErr(undefined);
    try {
      await phoneSignIn(pin, hubGrants(me, 'light'));
      if (resigned) writeResignFlag('done');
      await refreshSession();
    } catch (e) {
      setErr(signInError(e, Date.now()));
      setPin('');
    } finally {
      setBusy(false);
    }
  };
  const press = (d: string) => setPin((p) => (p.length < 12 ? p + d : p));
  return (
    <div className="center">
      <form
        className="card col"
        style={{ alignItems: 'center', gap: 14, padding: 28 }}
        data-phone-signin
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2 style={title ? NAME : undefined}>{title ?? 'ordo'}</h2>
        <span className="muted" data-signin-host>
          {t('signin.host', { host })}
        </span>
        {resigned && (
          <div className="banner" data-signin-again>
            {t('signin.reSignIn')}
          </div>
        )}
        <span className="muted">{prompt}</span>
        <input
          className="pin"
          type="password"
          inputMode="numeric"
          autoComplete="current-password"
          aria-label={prompt}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
        />
        <Keypad pin={pin} busy={busy} setPin={setPin} press={press} />
        {err && (
          <div className="banner red" role="alert" data-signin-error>
            {err}
          </div>
        )}
        <p className="muted small" style={NOTE} data-signin-phone>
          {t('signin.phoneLine')}
        </p>
        {safariNotInstalled() && (
          <p className="muted small" style={NOTE} data-signin-home>
            {t('signin.homeScreen')}
          </p>
        )}
        {foot}
      </form>
    </div>
  );
}
