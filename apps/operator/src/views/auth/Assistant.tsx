import { ApiFailure, api } from '@ordo/client';
import { type AssistantAnswerRes, type AssistantAsk, ASSISTANT_ROUTES } from '@ordo/protocol';
import { useCallback, useEffect, useState } from 'react';
import { type MessageKey, t } from '../../i18n/index.ts';
import { thisIsPhone } from '../../lib/layout.ts';
import { thisApp, useSession } from '../../state/session.ts';
import { errorText } from '../../state/toasts.ts';
import { leaveArrival } from './arrival.ts';
import { appUrl } from './links.ts';
import { AuthCard, SignIn } from './SignIn.tsx';

/** Why the hub sent the browser here with no question (`AssistantError`). */
const SAID: Record<string, MessageKey> = {
  off: 'asst.off',
  'unknown-assistant': 'asst.unknown',
  'bad-request': 'asst.bad',
  busy: 'asst.busy',
};

/**
 * "Let Claude read ordo for you?" (design/52 §6.2): an assistant sent the browser here. Nothing is given before the press of the
 * button, and the browser goes back to the address the hub knows for that assistant, never to one this page was told.
 */
export function AssistantPage({ id }: { id: string }) {
  const person = useSession((s) => s.me?.person);
  const [ask, setAsk] = useState<AssistantAsk>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const wrong = SAID[id];
  const read = useCallback(async () => {
    setFailed(undefined);
    try {
      setAsk(await api<AssistantAsk>(`${ASSISTANT_ROUTES.asks}/${encodeURIComponent(id)}`));
    } catch (e) {
      setFailed(e instanceof ApiFailure && e.status === 404 ? t('asst.old') : errorText(e));
    }
  }, [id]);
  const who = person?.id;
  useEffect(() => {
    if (who && !wrong) void read();
  }, [who, wrong, read]);

  if (wrong) return <Said text={t(wrong)} />;
  if (!person)
    return (
      <SignIn
        phone={thisIsPhone()}
        autoFocus
        notice={
          <div className="banner auth-note" role="status">
            <span>{t('asst.signIn')}</span>
            {thisApp() === 'booth' && (
              <a href={appUrl('decks', `#/assistant/${id}`)} data-in-decks>
                {t('asst.inDecks')}
              </a>
            )}
          </div>
        }
      />
    );
  if (failed) return <Said text={failed} />;
  if (!ask)
    return (
      <div className="center">
        <span className="muted" role="status">
          {t('acc.connecting')}
        </span>
      </div>
    );
  const answer = async (allow: boolean) => {
    setBusy(true);
    try {
      const { to } = await api<AssistantAnswerRes>(`${ASSISTANT_ROUTES.asks}/${encodeURIComponent(id)}`, {
        method: 'POST',
        json: { allow },
      });
      location.assign(to);
    } catch (e) {
      setFailed(errorText(e));
      setBusy(false);
    }
  };
  return (
    <AuthCard name="assistant" title={t('asst.title', { name: ask.name })}>
      <p className="auth-text">{t('asst.as', { name: person.name, email: person.email })}</p>
      <ul className="auth-gives">
        {ask.songs && (
          <li>
            <b>{t('asst.reads')}</b>
            <span className="muted">{t(ask.lyrics ? 'asst.readsWords' : 'asst.readsNoWords')}</span>
          </li>
        )}
        {ask.decks && (
          <li>
            <b>{t('asst.makes')}</b>
            <span className="muted">{t('asst.makesDecks')}</span>
          </li>
        )}
        <li>
          <b>{t('asst.changes')}</b>
          <span className="muted">{t(ask.decks ? 'asst.changesNotDecks' : 'asst.changesNot')}</span>
        </li>
      </ul>
      <p className="muted small auth-text">{t('asst.goesTo', { maker: ask.maker, to: ask.returnsTo })}</p>
      <button
        type="button"
        className="primary big"
        disabled={busy}
        data-allow
        onClick={() => void answer(true)}
      >
        {t('asst.allow')}
      </button>
      <button type="button" className="big" disabled={busy} data-refuse onClick={() => void answer(false)}>
        {t('asst.refuse')}
      </button>
    </AuthCard>
  );
}

function Said({ text }: { text: string }) {
  return (
    <AuthCard name="assistant-said" title={t('asst.notNow')}>
      <div className="banner red auth-note" role="alert">
        {text}
      </div>
      <button type="button" className="primary big" onClick={leaveArrival}>
        {t('asst.toOrdo')}
      </button>
    </AuthCard>
  );
}
