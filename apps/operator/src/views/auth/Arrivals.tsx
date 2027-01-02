import '../../i18n/accountStrings.ts';
import { ApiFailure, api } from '@ordo/client';
import {
  ACCOUNT_CODES,
  ACCOUNT_ROUTES,
  type GoogleStartReq,
  type GoogleStartRes,
  type InvitationInfo,
  type JoinInfo,
  type OrdoApp,
  type SigninLinkReq,
} from '@ordo/protocol';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { type MessageKey, t } from '../../i18n/index.ts';
import { thisIsPhone } from '../../lib/layout.ts';
import { controller } from '../../services/controller.ts';
import { journalFlushNow, markBypassBeforeUnload } from '../../state/draftJournal.ts';
import { useLive } from '../../state/live.ts';
import { refreshSession, roleNow, thisApp, useSession } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { hasAnyPendingWork } from '../../state/unsaved.ts';
import { AddPictures } from './AddPictures.tsx';
import { AssistantPage } from './Assistant.tsx';
import { type Arrival, askedBefore, keepChoice, leaveArrival, rememberKeep, useArrival } from './arrival.ts';
import { signInWith } from './google.ts';
import { APP_NAME, appUrl, opens, otherApp } from './links.ts';
import { Address, AuthCard, InAppNote, KeepTick, SignIn, useKeep } from './SignIn.tsx';

/**
 * The pages an address with a sign-in in it opens (arrival.ts): a one-time link, an invitation, "Join as …?", a sign-in
 * that did not work, and the second window of one. In both apps, signed in or not. `over`: the app runs under it.
 */
export function Arrivals({ over }: { over: boolean }) {
  const a = useArrival((s) => s.now);
  const status = useSession((s) => s.status);
  const me = useSession((s) => s.me);
  // Who is signed in here counts below, and a sign-out the hub had not heard of ends first (state/session.ts).
  if (!a || status === 'loading') return <Wait text={t('acc.connecting')} />;
  if (!me) return <TryAgain error={undefined} again={() => void refreshSession()} over={over} />;
  if (a.kind === 'signin') return <OneTimeLink secret={a.secret} over={over} key={a.secret} />;
  if (a.kind === 'join') return <Invitation secret={a.secret} over={over} key={a.secret} />;
  if (a.kind === 'join-as') return <JoinAs over={over} />;
  if (a.kind === 'window') return <SecondWindow />;
  if (a.kind === 'picture') return <AddPictures secret={a.secret} key={a.secret} />;
  if (a.kind === 'assistant') return <AssistantPage id={a.id} key={a.id} />;
  return <Failed {...a} over={over} />;
}

const Wait = ({ text }: { text: string }) => (
  <div className="center">
    <span className="muted" role="status">
      {text}
    </span>
  </div>
);

/** What a request came to: its answer, or why not. */
type Asked<T> = { got?: T; failed?: unknown };
const codeOf = (e: unknown) => (e instanceof ApiFailure ? e.code : undefined);

/**
 * Signed in: on to the app. `restart`: it runs already, signed in as someone else, so it starts again, unless a service
 * is on. One whose sign-in had ended goes on as it is, with a show that runs in it.
 */
async function entered(restart = false): Promise<void> {
  const busy = useLive.getState().state.mode === 'live';
  leaveArrival();
  if (restart && controller() && !busy) {
    await journalFlushNow();
    markBypassBeforeUnload(true);
    location.reload();
    return;
  }
  await refreshSession();
}

/** Someone may use this app now: they need no sign-in, and may go on to it. */
const useIsIn = (): boolean => useSession((s) => s.status === 'ready' && roleNow(s) !== null);

function Leave({ over, primary }: { over: boolean; primary?: boolean }) {
  const isIn = useIsIn();
  if (!isIn && !over) return null;
  return (
    <button type="button" className={primary ? 'primary big' : 'big'} onClick={leaveArrival} data-leave>
      {over ? t('acc.notNow') : t('acc.goTo', { app: APP_NAME[thisApp()] })}
    </button>
  );
}

const Red = ({ children }: { children: ReactNode }) => (
  <div className="banner red auth-note" role="alert" data-signin-error>
    {children}
  </div>
);
const Amber = ({ children }: { children: ReactNode }) => (
  <div className="banner auth-note" role="status">
    {children}
  </div>
);

/** A message over the sign-in page; for whoever is signed in already, over the way on to the app. */
function Said(p: { notice: ReactNode; over: boolean; again?: MessageKey; orElse?: MessageKey }) {
  const isIn = useIsIn();
  const name = useSession((s) => s.me?.person?.name);
  // Whoever signs in from this very page, with the PIN say, has got past what it says: on to the app.
  const [was] = useState(isIn);
  const through = isIn && !was && !p.over;
  useEffect(() => {
    if (through) leaveArrival();
  }, [through]);
  if (through) return <Wait text={t('acc.connecting')} />;
  if (isIn || p.over)
    return (
      <AuthCard
        name="said"
        title={
          !isIn
            ? t('acc.signInTo', { app: APP_NAME[thisApp()] })
            : name
              ? t('acc.windowDone', { name })
              : t('acc.windowDonePin')
        }
      >
        {p.notice}
        <Leave over={p.over} primary />
      </AuthCard>
    );
  return <SignIn phone={thisIsPhone()} autoFocus notice={p.notice} again={p.again} orElse={p.orElse} />;
}

// ---------------- the one-time link ----------------
function OneTimeLink({ secret, over }: { secret?: string; over: boolean }) {
  const person = useSession((s) => s.me?.person);
  const isIn = useIsIn();
  // Pasted into an app someone uses: it may start again, so it asks first.
  const [ask, setAsk] = useState(() => over && (isIn || hasAnyPendingWork()));
  const [restart] = useState(() => over && isIn);
  const [r, setR] = useState<Asked<true>>({});
  const post = useCallback(async () => {
    if (!secret) return;
    setR({});
    try {
      const req: SigninLinkReq = {
        ...signInWith(useSession.getState().me, { keep: keepChoice() ?? false, phone: thisIsPhone() }),
        secret,
      };
      await api(ACCOUNT_ROUTES.signinLink, { method: 'POST', json: req });
      setR({ got: true });
      await entered(restart);
    } catch (e) {
      setR({ failed: e });
    }
  }, [secret, restart]);
  const began = useRef(false);
  useEffect(() => {
    if (ask || began.current) return;
    began.current = true;
    void post();
  }, [ask, post]);
  // Reloaded in the middle: used, and then whoever it was is signed in; or not, and it can be opened again.
  useEffect(() => {
    if (!secret && isIn && !over) leaveArrival();
  }, [secret, isIn, over]);
  if (!secret) return <Said over={over} notice={<Amber>{t('acc.linkReload')}</Amber>} />;
  if (ask)
    return (
      <AuthCard name="link-ask" title={t('acc.linkAsk')}>
        <p className="auth-text">
          {person ? `${t('acc.linkAskAs', { name: person.name })} ` : ''}
          {t('acc.linkAskOpen')}
        </p>
        <div className="auth-row">
          <button type="button" className="primary big" onClick={() => setAsk(false)}>
            {t('acc.signIn')}
          </button>
          <Leave over={over} />
        </div>
      </AuthCard>
    );
  if (r.failed === undefined) return <Wait text={t('acc.linkWorking')} />;
  const code = codeOf(r.failed);
  if (code === ACCOUNT_CODES.linkEnded) return <Said over={over} notice={<Red>{t('acc.linkEnded')}</Red>} />;
  if (code === ACCOUNT_CODES.noBooth || code === ACCOUNT_CODES.noDecks)
    return <OtherApp hash={`#/signin/${secret}`} />;
  if (code === ACCOUNT_CODES.accountsOff)
    return <Said over={over} notice={<Red>{errorText(r.failed)}</Red>} />;
  return <TryAgain error={r.failed} again={() => void post()} over={over} />;
}

/** The hub did not answer, or not now: the link is still good. */
function TryAgain(p: { error: unknown; again: () => void; over: boolean }) {
  const away = !(p.error instanceof ApiFailure);
  return (
    <AuthCard name="try-again" title={t('acc.signInTo', { app: APP_NAME[thisApp()] })}>
      <Red>{away ? t('acc.unreachable') : errorText(p.error)}</Red>
      <button type="button" className="primary big" onClick={p.again}>
        {t('acc.tryAgain')}
      </button>
      <Leave over={p.over} />
    </AuthCard>
  );
}

/** The link is for someone who opens the other app only; it was not used, and goes along. */
function OtherApp({ hash }: { hash: string }) {
  const other = otherApp();
  return (
    <AuthCard name="other-app" title={t('acc.noAccess', { app: APP_NAME[thisApp()] })}>
      <p className="auth-text">{t('acc.otherApp', { app: APP_NAME[other] })}</p>
      <a className="btn primary big" href={appUrl(other, hash)}>
        {t('acc.openApp', { app: APP_NAME[other] })}
      </a>
    </AuthCard>
  );
}

// ---------------- an invitation ----------------
/** What an invitation or a person's access gives, in one line each. */
export function Gives({ of }: { of: Pick<InvitationInfo, 'decks' | 'booth'> }) {
  return (
    <ul className="auth-gives">
      {of.decks && (
        <li>
          <b>{APP_NAME.decks}</b>
          <span className="muted">{t('acc.gives.decks')}</span>
        </li>
      )}
      {of.booth !== 'none' && (
        <li>
          <b>{APP_NAME.booth}</b>
          <span className="muted">{t(`acc.gives.${of.booth}`)}</span>
        </li>
      )}
    </ul>
  );
}

/**
 * On to Google with an invitation the browser holds. The hub may ask for the app's own host name, where its cookie has
 * to be: then the invitation is opened there.
 */
function useGoogle(secret?: string) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const go = async (app: OrdoApp, keep: boolean) => {
    setBusy(true);
    setErr(undefined);
    rememberKeep(keep);
    try {
      const req: GoogleStartReq = {
        ...signInWith(useSession.getState().me, { keep, phone: thisIsPhone(), app }),
        ...(secret ? { secret } : { again: true }),
      };
      const { url } = await api<GoogleStartRes>(ACCOUNT_ROUTES.googleStart, { method: 'POST', json: req });
      location.assign(url);
    } catch (e) {
      const host =
        e instanceof ApiFailure && e.code === ACCOUNT_CODES.otherHost ? e.details?.host : undefined;
      if (typeof host === 'string' && secret) {
        location.assign(`${location.protocol}//${host}/#/join/${secret}`);
        return;
      }
      setErr(e instanceof ApiFailure ? errorText(e) : t('acc.unreachable'));
      setBusy(false);
    }
  };
  return { busy, err, go };
}

function Invitation({ secret, over }: { secret?: string; over: boolean }) {
  const me = useSession((s) => s.me);
  const [r, setR] = useState<Asked<InvitationInfo>>({});
  const [keep, setKeep] = useKeep();
  const isIn = useIsIn();
  const google = useGoogle(secret);
  const phone = thisIsPhone();
  const read = useCallback(async () => {
    if (!secret) return;
    setR({});
    try {
      const info = await api<InvitationInfo>(ACCOUNT_ROUTES.invitation, { method: 'POST', json: { secret } });
      setR({ got: info });
    } catch (e) {
      setR({ failed: e });
    }
  }, [secret]);
  useEffect(() => void read(), [read]);
  // Opened again by someone who has joined and is signed in, mostly from the same mail: on to the app.
  const notNeeded = codeOf(r.failed) === ACCOUNT_CODES.linkEnded && !!me?.person;
  useEffect(() => {
    if (!notNeeded) return;
    if (over) toast(t('acc.joinNotNeeded'), 'info', 8000);
    leaveArrival();
  }, [notNeeded, over]);
  if (notNeeded) return <Wait text={t('acc.connecting')} />;
  if (!secret) return <Said over={over} notice={<Amber>{t('acc.joinReload')}</Amber>} />;
  if (r.failed !== undefined) {
    const code = codeOf(r.failed);
    // Here with a PIN the page that follows has no button for Google, or this one lies over it.
    if (code === ACCOUNT_CODES.linkEnded)
      return (
        <Said over={over} notice={<Red>{t(isIn || over ? 'acc.joinEndedHere' : 'acc.joinEnded')}</Red>} />
      );
    if (code === ACCOUNT_CODES.accountsOff)
      return <Said over={over} notice={<Red>{errorText(r.failed)}</Red>} />;
    return <TryAgain error={r.failed} again={() => void read()} over={over} />;
  }
  const info = r.got;
  if (!info) return <Wait text={t('acc.connecting')} />;
  const app = opens(info, thisApp()) ? thisApp() : otherApp();
  return (
    <AuthCard name="join" title={info.by ? t('acc.joinTitle', { by: info.by }) : t('acc.joinTitleNobody')}>
      {info.person && <p className="auth-text">{t('acc.joinPerson', { name: info.person })}</p>}
      <p className="auth-text">{t('acc.joinGives')}</p>
      <Gives of={info} />
      {me?.person && !info.person && <Amber>{t('acc.joinHere', { name: me.person.name })}</Amber>}
      <InAppNote link={`${location.origin}${location.pathname}${location.search}#/join/${secret}`} />
      {me?.accounts?.google ? (
        <>
          <button
            type="button"
            className="primary big"
            disabled={google.busy}
            data-google
            onClick={() => void google.go(app, keep)}
          >
            {t(google.busy ? 'acc.connecting' : 'acc.google')}
          </button>
          <KeepTick on={keep} set={setKeep} phone={phone} />
          <p className="muted small auth-text">{t('acc.joinHow')}</p>
        </>
      ) : (
        <Red>{t('acc.joinNoGoogle')}</Red>
      )}
      {google.err && <Red>{google.err}</Red>}
      <Leave over={over} />
    </AuthCard>
  );
}

/** Back from Google with an account nobody knows yet: the wrong one is the commonest mistake, so it asks first. */
function JoinAs({ over }: { over: boolean }) {
  const [r, setR] = useState<Asked<JoinInfo>>({});
  const [busy, setBusy] = useState(false);
  const google = useGoogle();
  const read = useCallback(async () => {
    setR({});
    try {
      setR({ got: await api<JoinInfo>(ACCOUNT_ROUTES.join) });
    } catch (e) {
      setR({ failed: e });
    }
  }, []);
  useEffect(() => void read(), [read]);
  if (r.failed !== undefined) {
    const code = codeOf(r.failed);
    if (code === ACCOUNT_CODES.linkEnded)
      return <Said over={over} notice={<Red>{failedWords('invitation_ended')}</Red>} />;
    if (code === ACCOUNT_CODES.noBooth || code === ACCOUNT_CODES.noDecks) return <OtherApp hash="" />;
    return <TryAgain error={r.failed} again={() => void read()} over={over} />;
  }
  const info = r.got;
  if (!info) return <Wait text={t('acc.connecting')} />;
  const join = async () => {
    setBusy(true);
    try {
      await api(ACCOUNT_ROUTES.join, { method: 'POST' });
      await entered();
    } catch (e) {
      setR({ failed: e });
    } finally {
      setBusy(false);
    }
  };
  return (
    <JoinCard info={info}>
      <button
        type="button"
        className="primary big"
        disabled={busy || google.busy}
        onClick={() => void join()}
      >
        {t(info.person ? 'acc.add' : 'acc.join')}
      </button>
      <button
        type="button"
        className="big"
        disabled={busy || google.busy}
        onClick={() => void google.go(thisApp(), keepChoice() ?? false)}
      >
        {t('acc.googleOther')}
      </button>
      {google.err && <Red>{google.err}</Red>}
    </JoinCard>
  );
}

/** What joining does: a new person, or one more Google account for someone who is here already (`info.person`). */
export function JoinCard({ info, children }: { info: JoinInfo; children?: ReactNode }) {
  return (
    <AuthCard
      name="join-as"
      title={info.person ? t('acc.addAs', { name: info.person }) : t('acc.joinAs', { name: info.name })}
    >
      <p className="auth-text">
        <b>{info.email}</b>
      </p>
      {!info.person ? (
        <>
          <p className="auth-text">{t('acc.joinGives')}</p>
          <Gives of={info} />
        </>
      ) : (
        info.decks && <p className="auth-text">{t('acc.addSame')}</p>
      )}
      {children}
    </AuthCard>
  );
}

// ---------------- a sign-in that did not work ----------------
/** Another Google account is what helps against these. */
const OTHER_ACCOUNT = new Set(['refused', 'suspended', 'no_booth', 'no_decks', 'unverified']);
const WORDS = new Set([
  'invitation_ended',
  'refused',
  'suspended',
  'unverified',
  'cancelled',
  'expired',
  'google_down',
  'google_setup',
  'clock',
  'restarting',
  'accounts_off',
]);

export function failedWords(code: string, email?: string): string {
  if (code === 'no_booth' || code === 'no_decks')
    return `${t('acc.noAccess', { app: APP_NAME[code === 'no_booth' ? 'booth' : 'decks'] })}. ${t('acc.noAccessAsk')}`;
  if (code === 'refused' && !email) return t('err.refusedNoAddress');
  return t(`err.${WORDS.has(code) ? code : 'failed'}` as MessageKey);
}

function Failed({ code, email, over }: Extract<Arrival, { kind: 'error' }> & { over: boolean }) {
  const other = code === 'no_booth' ? 'decks' : code === 'no_decks' ? 'booth' : undefined;
  return (
    <Said
      over={over}
      again={OTHER_ACCOUNT.has(code) ? 'acc.googleOther' : 'acc.tryAgain'}
      orElse={code === 'refused' ? 'acc.invitedNow' : code === 'suspended' ? 'acc.tryAgain' : undefined}
      notice={
        <>
          <Red>
            <span>{failedWords(code, email)}</span>
            {email && <Address email={email} />}
          </Red>
          {other && (
            <a className="btn primary big" href={appUrl(other, askedBefore())}>
              {t('acc.openApp', { app: APP_NAME[other] })}
            </a>
          )}
        </>
      }
    />
  );
}

// ---------------- the second window ----------------
function SecondWindow() {
  const isIn = useIsIn();
  const name = useSession((s) => s.me?.person?.name);
  if (!isIn) return <SignIn phone={thisIsPhone()} autoFocus />;
  return (
    <AuthCard name="window-done" title={name ? t('acc.windowDone', { name }) : t('acc.windowDonePin')}>
      <p className="auth-text">{t('acc.windowBack')}</p>
      <div className="auth-foot">
        <button type="button" className="ghost small" onClick={leaveArrival}>
          {t('acc.windowStay', { app: APP_NAME[thisApp()] })}
        </button>
      </div>
    </AuthCard>
  );
}
