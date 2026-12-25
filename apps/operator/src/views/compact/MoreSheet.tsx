import { DEMO } from '@ordo/client';
import { APP_VERSION } from '@ordo/protocol';
import { useState } from 'react';
import { DemoHost } from '../../components/DemoHost.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { t } from '../../i18n/index.ts';
import { thisIsPhone } from '../../lib/layout.ts';
import { useSession } from '../../state/session.ts';
import { guardedLogout } from '../../state/signOut.ts';
import { AccountHost } from '../account/AccountButton.tsx';

/**
 * More (design/28 §2.2; P0's minimum, which P1's `#/more` replaces): which ordo this phone is signed in to, the
 * demo's About and Reset on the Pages demo, the app version, and Sign out at the bottom. It asks about unsaved work as
 * the regular layout does: a phone has none, but an iPad narrowed to a Split View may bring some along.
 */
export function MoreSheet({ onClose }: { onClose: () => void }) {
  const [about, setAbout] = useState(false);
  const [account, setAccount] = useState(false);
  const person = useSession((s) => s.me?.person ?? s.offlinePerson);
  // Without the hub nobody can be signed out, so it is not offered (a PIN's button stays as it was).
  const offline = useSession((s) => s.status === 'offline') && !!person;
  // The hub may take a few seconds to hear of it.
  const signingOut = useSession((s) => s.signingOut);
  const host = typeof location === 'undefined' ? '' : location.host;
  return (
    <>
      <Dialog
        title={t('more.title')}
        onClose={onClose}
        footer={
          !offline && (
            <button
              type="button"
              className="compact-wide"
              data-sign-out
              disabled={signingOut}
              onClick={() => void guardedLogout()}
            >
              {t(signingOut ? 'more.signingOut' : 'more.signOut')}
            </button>
          )
        }
      >
        <div className="compact-more">
          <p className="compact-more-venue" data-more-venue>
            {t('more.venue', { host })}
          </p>
          <p className="muted" data-more-signed-in>
            {person
              ? t('more.signedInAs', { name: person.name })
              : t(thisIsPhone() ? 'more.signedInPhone' : 'more.signedInDevice')}
          </p>
          {person && !offline && (
            <button type="button" className="compact-wide" data-account onClick={() => setAccount(true)}>
              {t('more.account')}
            </button>
          )}
          {DEMO && (
            <div className="compact-more-demo">
              <button type="button" className="compact-wide" onClick={() => setAbout(true)}>
                {t('more.demoAbout')}
              </button>
              <button
                type="button"
                className="compact-wide danger"
                onClick={() => {
                  onClose();
                  void import('../../components/DemoBanner.tsx').then((m) => m.resetDemo());
                }}
              >
                {t('more.demoReset')}
              </button>
            </div>
          )}
          <p className="muted small" data-more-version>
            {t('more.version', { version: APP_VERSION })}
          </p>
        </div>
      </Dialog>
      {account && <AccountHost onClose={() => setAccount(false)} />}
      {about && <DemoHost onClose={() => setAbout(false)} />}
    </>
  );
}
