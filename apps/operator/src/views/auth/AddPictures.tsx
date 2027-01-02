import { api } from '@ordo/client';
import { type AssistantPictureRes, ASSISTANT_ROUTES } from '@ordo/protocol';
import { useState } from 'react';
import { t } from '../../i18n/index.ts';
import { errorText } from '../../state/toasts.ts';
import { leaveArrival } from './arrival.ts';
import { AuthCard } from './SignIn.tsx';

const KINDS = 'image/png,image/jpeg,image/webp,image/gif';

/**
 * Pictures for the slides an assistant makes (design/52 §5.2): whoever it gave the link to chooses them here. Signed in or not, as the
 * link says whose they are.
 */
export function AddPictures({ secret }: { secret?: string }) {
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [failed, setFailed] = useState<string>();
  const send = async (files: readonly File[]) => {
    setBusy(true);
    setFailed(undefined);
    for (const f of files)
      try {
        const m = await api<AssistantPictureRes>(
          `${ASSISTANT_ROUTES.pictures}/${secret}?name=${encodeURIComponent(f.name)}`,
          { method: 'PUT', body: f, headers: { 'content-type': f.type || 'application/octet-stream' } },
        );
        setAdded((was) => [...was, m.name]);
      } catch (e) {
        setFailed(`${f.name}: ${errorText(e)}`);
        break;
      }
    setBusy(false);
  };
  return (
    <AuthCard name="add-pictures" title={t('pics.title')}>
      {secret ? (
        <>
          <p className="auth-text">{t('pics.text')}</p>
          <label className={`btn primary big${busy ? ' disabled' : ''}`}>
            {t(busy ? 'pics.sending' : added.length ? 'pics.more' : 'pics.choose')}
            <input
              type="file"
              accept={KINDS}
              multiple
              disabled={busy}
              className="sr-only"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                if (files.length) void send(files);
              }}
            />
          </label>
        </>
      ) : (
        <div className="banner red auth-note" role="alert">
          {t('pics.again')}
        </div>
      )}
      {failed && (
        <div className="banner red auth-note" role="alert">
          {failed}
        </div>
      )}
      {added.length > 0 && (
        <div className="banner auth-note" role="status" data-added={added.length}>
          {t('pics.added', { names: added.join(', ') })}
        </div>
      )}
      <div className="auth-foot">
        <button type="button" className="ghost small" onClick={leaveArrival}>
          {t('asst.toOrdo')}
        </button>
      </div>
    </AuthCard>
  );
}
