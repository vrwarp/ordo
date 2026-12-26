import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type BoothPeople } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { Dialog } from '../components/Dialog.tsx';
import { Icon } from '../components/Icons.tsx';
import { useSession } from '../state/session.ts';
import { whyNot } from '../state/toasts.ts';

/** Who is in Booth: a team that nobody joins or leaves here, as an admin says who has it (design/35 §2). */
export function BoothDialog({ onClose }: { onClose: () => void }) {
  const me = useSession((s) => s.me?.person);
  const [res, setRes] = useState<BoothPeople>();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    api<BoothPeople>(`${ACCOUNT_ROUTES.teams}/booth`).then(setRes, (e) => setFailed(whyNot(e)));
  }, []);
  return (
    <Dialog
      title="Booth"
      onClose={onClose}
      width={560}
      footer={
        <button type="button" className="primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="share" data-booth-window>
        <p className="muted" style={{ margin: 0 }}>
          Everyone who prepares or runs services can use, change and delete what is in Booth. Only admins can
          move something out of it or delete it for good.{' '}
          {me?.admin ? 'You choose who has Booth under People.' : 'An admin chooses who has Booth.'}
        </p>
        {failed && <div className="banner red">{failed}</div>}
        {!res && !failed && <p className="muted">Asking who is in it…</p>}
        {res && (
          <ul className="share-list" aria-label="People in Booth">
            {res.members.map((m) => (
              <li key={m.id} data-member={m.name}>
                <Icon name="user" size={20} />
                <span className="grow">
                  <span className="share-name" title={m.name}>
                    {m.name}
                    {m.id === me?.id && ' (you)'}
                  </span>
                  <span className="muted small">
                    {m.can === 'run'
                      ? 'Prepares and runs services'
                      : m.can === 'prepare'
                        ? 'Prepares services'
                        : 'Reads plans, words and slides'}
                  </span>
                </span>
                {m.admin && <span className="team-role">Admin</span>}
              </li>
            ))}
            {res.pin && (
              <li data-member="PIN">
                <Icon name="monitor" size={20} />
                <span className="grow">
                  <span className="share-name">Anyone with the booth PIN</span>
                  <span className="muted small">On the booth computer</span>
                </span>
              </li>
            )}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
