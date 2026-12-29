import '../../i18n/accountStrings.ts';
import { DEMO } from '@ordo/client';
import type { AuthMeRes } from '@ordo/protocol';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useCoarsePointer } from '../../components/pointer.ts';
import { DemoPeople } from '../../components/DemoPeople.tsx';
import { type MessageKey, t } from '../../i18n/index.ts';
import { showGoesOn, showsRunning } from '../../state/copies.ts';
import { journalReadAll, setDraftScope } from '../../state/draftJournal.ts';
import {
  type LastPerson,
  pageOwner,
  refreshSession,
  runsShow,
  thisApp,
  useSession,
} from '../../state/session.ts';
import { guardedLogout } from '../../state/signOut.ts';
import { hasAnyPendingWork } from '../../state/unsaved.ts';
import { forBand } from '../../lib/toBand.ts';
import { keepChoice, rememberKeep, rememberPlace, WINDOW_HASH } from './arrival.ts';
import { type PinWords, PinLogin } from './LoginView.tsx';
import { googleHref, inAppBrowser, signInWith } from './google.ts';
import { APP_NAME, appUrl, copyText, opens, otherApp } from './links.ts';
import { safariNotInstalled } from './phoneSignIn.ts';
import './signin.css';

/** The card of every page here. `focus`: its first control gets the focus, for whoever came here with the keys. */
export function AuthCard(props: { title: string; children: ReactNode; name?: string; focus?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const { focus } = props;
  useEffect(() => {
    if (focus) box.current?.querySelector<HTMLElement>('a[href], button')?.focus();
  }, [focus]);
  return (
    <div className="center">
      <div ref={box} className="card auth-card" data-auth={props.name}>
        <h2>{props.title}</h2>
        {props.children}
      </div>
    </div>
  );
}

/** Copies something and says so on the button; where the browser does not let it, the text is there to select. */
export function CopyButton({ text, label = t('acc.copy') }: { text: string; label?: string }) {
  const [said, setSaid] = useState(false);
  const [byHand, setByHand] = useState(false);
  return (
    <>
      <button
        type="button"
        className="small"
        onClick={() =>
          void copyText(text).then((ok) => {
            setSaid(ok);
            setByHand(!ok);
          })
        }
      >
        <span aria-live="polite">{said ? t('acc.copied') : label}</span>
      </button>
      {byHand && <code className="auth-byhand">{text}</code>}
    </>
  );
}

/** Google refuses the browsers inside other apps: said beside the button, which stays, since this is a guess. */
export function InAppNote({ link }: { link?: string }) {
  if (!inAppBrowser()) return null;
  return (
    <div className="banner auth-note" data-in-app>
      <span>{t('acc.inApp')}</span>
      <CopyButton text={link ?? location.href} label={t('acc.copyLink')} />
    </div>
  );
}

/**
 * "Keep me signed in", as it was chosen on the way to Google and back; else off, also when the sign-in that ended had it:
 * whoever sits here now may be somebody else. On a musician's iPad, on the way to the band's page, it starts on: signed
 * out in twelve hours, the iPad would ask on Sunday morning what it was told on Saturday (design/44 §2).
 */
export function useKeep(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => keepChoice() ?? forBand());
  return [
    on,
    (v) => {
      rememberKeep(v);
      setOn(v);
    },
  ];
}
export function KeepTick(props: { on: boolean; set: (on: boolean) => void; phone: boolean }) {
  // Touch without a mouse: an iPad and its like.
  const tablet = useCoarsePointer();
  const device = t(props.phone ? 'acc.device.phone' : tablet ? 'acc.device.tablet' : 'acc.device.computer');
  return (
    <div className="auth-keep">
      <label className="check">
        <input
          type="checkbox"
          checked={props.on}
          aria-describedby="auth-keep-hint"
          onChange={(e) => props.set(e.target.checked)}
        />
        {t('acc.keep', { device })}
      </label>
      <p id="auth-keep-hint" className="muted small">
        {props.on ? t('acc.keepHint', { device }) : t('acc.keepOffHint')}
      </p>
    </div>
  );
}

/** Why it asks again: the sign-in ran out, or was ended elsewhere. */
export function endedWords(p: LastPerson, now = Date.now()): string {
  const { name } = p;
  // A few minutes for a computer whose clock is behind the hub's.
  if (Date.parse(p.until) > now + 5 * 60_000) return t('acc.endedOther', { name });
  return t(p.keep === false ? 'acc.ended12' : 'acc.ended90', { name });
}

export type SignInProps = {
  phone: boolean;
  autoFocus?: boolean;
  /** Over a page that must stay (LoginView.tsx). */
  over?: boolean;
  /** Back to the booth computer's PIN. */
  onBack?: () => void;
  /** What went wrong before this, in place of why it asks again. */
  notice?: ReactNode;
  /** The Google button's words, when not "Continue with Google". */
  again?: MessageKey;
  /** The words of a second way to Google below it. */
  orElse?: MessageKey;
  /** Decks only: enter browser-local Guest Mode (when enabled by admin and !over). */
  onGuest?: () => void;
  /** Decks only: open an ephemeral 6-digit presentation pairing code. */
  onPair?: () => void;
};

/** What a person loses here: a show, and what they (by name) typed and did not save. */
export type Loses = { show: boolean; unsaved?: string };

/**
 * Asked before a PIN can be typed, and before signing out from one of these pages. A PIN is nobody's sign-in, so in Decks
 * it ends what a person has here (state/session.ts), in this window or in the one this was opened from. Booth is the same
 * for everyone, and goes on.
 */
export async function whatIsLost(by: 'pin' | 'leaving'): Promise<Loses | undefined> {
  if (thisApp() === 'booth') return undefined;
  const { me, ended } = useSession.getState();
  const who = pageOwner() ?? ended ?? me?.person;
  const shows = await showsRunning();
  // One that a PIN began goes on with a PIN; signing out ends that of who is signed in.
  const show =
    by === 'pin' ? [...shows].some((s) => s) : runsShow() || (!!me?.person && shows.has(me.person.id));
  let unsaved = false;
  // The demo keeps the work of each of its people.
  if (who && !DEMO) {
    setDraftScope(who.id);
    unsaved = hasAnyPendingWork() || (await draftsHere());
  }
  return show || unsaved ? { show, ...(unsaved ? { unsaved: who!.name } : {}) } : undefined;
}
/** A browser that does not answer must not keep anyone from signing in. */
const draftsHere = (): Promise<boolean> =>
  Promise.race([
    journalReadAll().then(
      (d) => d.length > 0,
      () => false,
    ),
    new Promise<boolean>((r) => setTimeout(r, 2000, false)),
  ]);
const lostWords = (l: Loses): string =>
  [l.show && t('acc.showEnds'), l.unsaved !== undefined && t('acc.unsavedGoes', { name: l.unsaved })]
    .filter(Boolean)
    .join(' ');

/** Says it first, in place of the page before it: a question of its own would lie behind the cover. */
function SayFirst(p: {
  title: string;
  text: string;
  go: string;
  focus: boolean;
  onGo: () => void;
  onBack: () => void;
}) {
  return (
    <AuthCard name="say-first" title={p.title} focus={p.focus}>
      <p className="auth-text" role="status">
        {p.text}
      </p>
      <button type="button" className="primary big" onClick={p.onBack}>
        {t('acc.back')}
      </button>
      <button type="button" className="danger big" data-anyway onClick={p.onGo}>
        {p.go}
      </button>
    </AuthCard>
  );
}

/**
 * Signing in on a hub with accounts, away from the booth computer: with Google first, with a PIN below. Whoever is
 * signed in but may not open this app is told so instead.
 */
export function SignIn(p: SignInProps) {
  const me = useSession((s) => s.me);
  const ended = useSession((s) => s.ended);
  // Someone who was here with a PIN types it again; everything else begins with the account, and so does whoever has just
  // left the booth computer's keypad for it.
  const [pin, setPin] = useState<boolean | Loses>(
    !!p.over && !p.onBack && !ended && !me?.person && !p.notice,
  );
  useSignedInElsewhere();
  if (!me) return null;
  const back = () => setPin(false);
  const onPin = () => void whatIsLost('pin').then((l) => setPin(l ?? true));
  if (typeof pin === 'object')
    return (
      <SayFirst
        title={t('acc.pin')}
        text={`${t(pageOwner() ? 'acc.pinCloses' : 'acc.pinIsOther')} ${lostWords(pin)}`}
        go={t('acc.pinAnyway')}
        focus={!!p.autoFocus}
        onGo={() => setPin(true)}
        onBack={back}
      />
    );
  if (me.person && !p.notice && !pin) return <NoAccess {...p} me={me} onPin={onPin} />;
  if (pin) return <Pin {...p} me={me} onBack={back} />;
  return <Main {...p} me={me} ended={ended} onPin={onPin} />;
}

/** Someone who signed in in another window comes back to this one: it asks who they are now. */
function useSignedInElsewhere(): void {
  useEffect(() => {
    const ask = () => {
      if (!document.hidden) void refreshSession();
    };
    window.addEventListener('focus', ask);
    document.addEventListener('visibilitychange', ask);
    return () => {
      window.removeEventListener('focus', ask);
      document.removeEventListener('visibilitychange', ask);
    };
  }, []);
}

const ASK_ACCESS_MS = 10_000;
/** Asks the hub again and again whether this person may open the app now: nobody tells a page without one. */
export function watchAccess(everyMs = ASK_ACCESS_MS): () => void {
  const timer = setInterval(() => {
    if (!document.hidden) void refreshSession();
  }, everyMs);
  return () => clearInterval(timer);
}

function Pin(p: SignInProps & { me: AuthMeRes; onBack: () => void }) {
  const words: PinWords = {
    title: t('acc.signInTo', { app: APP_NAME[thisApp()] }),
    prompt: t(p.me.accounts?.pinHere ? 'acc.pinPrompt' : 'acc.editPinPrompt'),
    foot: (
      <button type="button" className="ghost small" data-use-account onClick={p.onBack}>
        {t('acc.useAccount')}
      </button>
    ),
  };
  return <PinLogin phone={p.phone} autoFocus={p.autoFocus === true} {...words} />;
}

function Main(p: SignInProps & { me: AuthMeRes; ended?: LastPerson; onPin: () => void }) {
  const { me, phone } = p;
  const app = thisApp();
  // Loaded again while its slides are still up: going to Google in this tab would lose hold of them.
  const [over] = useState(() => p.over || (app === 'decks' && showGoesOn()));
  const google = !!me.accounts?.google;
  const pinHere = !!me.accounts?.pinHere;
  const [keep, setKeep] = useKeep();
  const boothPin = app === 'booth' && pinHere;
  const toGoogle = {
    href: googleHref(signInWith(me, { keep, phone })),
    onClick: () => {
      rememberKeep(keep);
      rememberPlace();
    },
  };
  return (
    <AuthCard
      name="signin"
      focus={!!p.onBack}
      title={p.ended && !p.notice ? t('acc.signInAgain') : t('acc.signInTo', { app: APP_NAME[app] })}
    >
      {p.notice ??
        (p.ended && (
          <p className="auth-text" data-ended>
            {endedWords(p.ended)}
          </p>
        ))}
      <InAppNote />
      {over && boothPin && (
        <button type="button" className="primary big" onClick={p.onPin} data-pin-here>
          {t('acc.pinHere')}
        </button>
      )}
      {over && google && <SecondWindow second={boothPin} />}
      {!over && google && (
        <>
          <a className="btn primary big" data-google {...toGoogle}>
            {t(p.again ?? 'acc.google')}
          </a>
          {p.orElse && (
            <a className="btn big" data-google-again {...toGoogle}>
              {t(p.orElse)}
            </a>
          )}
          <KeepTick on={keep} set={setKeep} phone={phone} />
        </>
      )}
      {!google && (DEMO ? <DemoPeople signedOut /> : <p className="muted auth-text">{t('acc.noGoogle')}</p>)}
      <div className="auth-foot">
        {app === 'booth' && !pinHere && <p className="muted small">{t('acc.pinElsewhere')}</p>}
        {phone && !over && safariNotInstalled() && <p className="muted small">{t('acc.homeScreen')}</p>}
        {p.onBack ? (
          <button type="button" className="ghost small" onClick={p.onBack}>
            {t('acc.back')}
          </button>
        ) : (
          !(over && boothPin) && (
            <button type="button" className="ghost small" data-use-pin onClick={p.onPin}>
              {t(pinHere ? 'acc.pin' : 'acc.editPin')}
            </button>
          )
        )}
        {!over && p.onGuest && (
          <button type="button" className="ghost small" data-guest-decks onClick={p.onGuest}>
            Continue as guest (saved on this computer)
          </button>
        )}
        {!over && p.onPair && (
          <button type="button" className="ghost small" data-pair-open onClick={p.onPair}>
            Open with presentation code
          </button>
        )}
      </div>
    </AuthCard>
  );
}

/** The way to Google that leaves this page as it is. */
function SecondWindow({ second }: { second: boolean }) {
  return (
    <>
      <p className="muted auth-text">{t(thisApp() === 'booth' ? 'acc.overBooth' : 'acc.overDecks')}</p>
      <a
        className={second ? 'btn' : 'btn primary big'}
        target="_blank"
        rel="noopener noreferrer"
        data-second-window
        href={`${location.pathname}${location.search}${WINDOW_HASH}`}
      >
        {t('acc.overOpen')}
      </a>
      <p className="muted small auth-text">{t('acc.overBack')}</p>
    </>
  );
}

/** Signed in, but this app is not among what the person may open (design/34 §4.1). */
function NoAccess({ me, over, autoFocus, onPin }: SignInProps & { me: AuthMeRes; onPin: () => void }) {
  const p = me.person!;
  const app = thisApp();
  const other = otherApp();
  const hasOther = opens(p, other);
  const [asking, setAsking] = useState(false);
  const [still, setStill] = useState(false);
  const [leaving, setLeaving] = useState<Loses>();
  useEffect(() => watchAccess(), []);
  const signOut = async () => {
    const l = await whatIsLost('leaving');
    if (l) setLeaving(l);
    else await guardedLogout();
  };
  // Given access meanwhile, this page is gone before the answer is said.
  const tryAgain = async () => {
    setAsking(true);
    await refreshSession();
    setStill(true);
    setAsking(false);
  };
  if (leaving)
    return (
      <SayFirst
        title={t('acc.signOut')}
        text={lostWords(leaving)}
        go={t('acc.signOutAnyway')}
        focus={!!autoFocus}
        onGo={() => void guardedLogout(true)}
        onBack={() => setLeaving(undefined)}
      />
    );
  return (
    <AuthCard
      name="no-access"
      title={hasOther ? t('acc.noAccess', { app: APP_NAME[app] }) : t('acc.noAccessAny')}
    >
      <p className="auth-text">
        {t('acc.signedInAs', { name: p.name })} {t('acc.noAccessAsk')}
      </p>
      <Address email={p.email} />
      {hasOther && (
        <a
          className="btn primary big"
          href={appUrl(other)}
          target={over ? '_blank' : undefined}
          rel="noopener"
        >
          {t('acc.openApp', { app: APP_NAME[other] })}
        </a>
      )}
      <button type="button" className="big" disabled={asking} data-ask-access onClick={() => void tryAgain()}>
        {t(asking ? 'acc.connecting' : 'acc.tryAgain')}
      </button>
      {still && (
        <p className="muted small auth-text" role="status">
          {t('acc.noAccessStill')}
        </p>
      )}
      {over && app === 'booth' && me.accounts?.pinHere ? (
        <button type="button" className="big" onClick={onPin} data-pin-here>
          {t('acc.pinHere')}
        </button>
      ) : (
        <button type="button" className="big" data-sign-out onClick={() => void signOut()}>
          {t('acc.signOut')}
        </button>
      )}
    </AuthCard>
  );
}

/** The exact address, to tell an admin. */
export function Address({ email }: { email: string }) {
  return (
    <div className="auth-address">
      <b>{email}</b>
      <CopyButton text={email} />
    </div>
  );
}
