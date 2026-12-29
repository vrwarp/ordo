import { DEMO } from '@ordo/client';
import { APP_VERSION } from '@ordo/protocol';
import { useState } from 'react';
import { DemoHost } from '../../components/DemoHost.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { t } from '../../i18n/index.ts';
import { thisIsPhone } from '../../lib/layout.ts';
import { KEPT_KEY } from '../../state/copies.ts';
import { useDeckDrafts } from '../../state/deckDrafts.ts';
import { useLibrary } from '../../state/library.ts';
import { usePlaylistOutbox } from '../../state/playlistOutbox.ts';
import { useSession } from '../../state/session.ts';
import { guardedLogout } from '../../state/signOut.ts';
import { navigate } from '../../useRoute.ts';
import { AccountHost } from '../account/AccountButton.tsx';

const LARGE_TEXT_KEY = 'ordo.compact.largeText';
const KEEP_AWAKE_KEY = 'ordo.compact.keepAwake';

function readBool(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeBool(key: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/**
 * More Hub (design/28 §2.2): Pending Offline Drafts queue, Offline Plan caching preference,
 * Rehearsal & Display preferences (keep screen awake, larger lyrics/notes text),
 * venue/account details, and Sign out.
 */
export function MoreSheet({ onClose }: { onClose: () => void }) {
  const [about, setAbout] = useState(false);
  const [account, setAccount] = useState(false);
  const [keepNext, setKeepNext] = useState(() => readBool(KEPT_KEY));
  const [keepAwake, setKeepAwake] = useState(() => readBool(KEEP_AWAKE_KEY));
  const [largeText, setLargeText] = useState(() => readBool(LARGE_TEXT_KEY));
  const person = useSession((s) => s.me?.person ?? s.offlinePerson);
  const offline = useSession((s) => s.status === 'offline') && !!person;
  const signingOut = useSession((s) => s.signingOut);
  const presentations = useLibrary((s) => s.data.presentations);
  const playlists = useLibrary((s) => s.data.playlists);
  const deckRows = useDeckDrafts((s) => s.rows);
  const planEntries = usePlaylistOutbox((s) => s.entries);
  const host = typeof location === 'undefined' ? '' : location.host;

  const pendingDecks = Object.keys(deckRows ?? {}).map((id) => ({
    id,
    title: presentations.find((p) => p.id === id)?.title ?? 'Untitled deck',
  }));
  const pendingPlans = Object.entries(planEntries).map(([id, entry]) => ({
    id,
    title: playlists.find((p) => p.id === id)?.name ?? entry.draft.name,
    error: entry.status === 'error' ? entry.error : undefined,
  }));
  const hasPending = pendingDecks.length > 0 || pendingPlans.length > 0;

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
          <section className="compact-more-card" data-more-drafts>
            <h4>{t('more.pendingDrafts')}</h4>
            {!hasPending ? (
              <p className="muted small">{t('more.noPendingDrafts')}</p>
            ) : (
              <>
                {pendingDecks.map((d) => (
                  <div key={d.id} className="compact-more-row">
                    <span dir="auto">{d.title}</span>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate({ name: 'edit', id: d.id });
                      }}
                    >
                      {t('more.review')}
                    </button>
                  </div>
                ))}
                {pendingPlans.map((pl) => (
                  <div key={pl.id} className="compact-more-row">
                    <span dir="auto">
                      {pl.title}
                      {pl.error && <span className="muted"> · {pl.error}</span>}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate({ name: 'playlists', id: pl.id });
                      }}
                    >
                      {t('more.review')}
                    </button>
                  </div>
                ))}
              </>
            )}
          </section>

          <section className="compact-more-card" data-more-prefs>
            <h4>{t('more.rehearsalPrefs')}</h4>
            <div className="compact-more-row">
              <span>{t('more.offlinePacks')} (auto-keep next)</span>
              <button
                type="button"
                className="compact-switch"
                role="switch"
                aria-checked={keepNext}
                aria-label={t('more.offlinePacks')}
                onClick={() => {
                  const next = !keepNext;
                  setKeepNext(next);
                  writeBool(KEPT_KEY, next);
                }}
              >
                <span className="compact-switch-track">
                  <span className="compact-switch-thumb" />
                </span>
              </button>
            </div>
            <div className="compact-more-row">
              <span>{t('more.keepAwake')}</span>
              <button
                type="button"
                className="compact-switch"
                role="switch"
                aria-checked={keepAwake}
                aria-label={t('more.keepAwake')}
                onClick={() => {
                  const next = !keepAwake;
                  setKeepAwake(next);
                  writeBool(KEEP_AWAKE_KEY, next);
                }}
              >
                <span className="compact-switch-track">
                  <span className="compact-switch-thumb" />
                </span>
              </button>
            </div>
            <div className="compact-more-row">
              <span>{t('more.largeText')}</span>
              <button
                type="button"
                className="compact-switch"
                role="switch"
                aria-checked={largeText}
                aria-label={t('more.largeText')}
                onClick={() => {
                  const next = !largeText;
                  setLargeText(next);
                  writeBool(LARGE_TEXT_KEY, next);
                }}
              >
                <span className="compact-switch-track">
                  <span className="compact-switch-thumb" />
                </span>
              </button>
            </div>
          </section>

          <section className="compact-more-card">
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
              <button type="button" className="compact-wide" onClick={() => setAbout(true)}>
                {t('more.demoAbout')}
              </button>
            )}
            <p className="muted small" data-more-version>
              {t('more.version', { version: APP_VERSION })}
            </p>
          </section>
        </div>
      </Dialog>
      {account && <AccountHost onClose={() => setAccount(false)} />}
      {about && <DemoHost onClose={() => setAbout(false)} />}
    </>
  );
}
