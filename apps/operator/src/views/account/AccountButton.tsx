import { useState } from 'react';
import { DialogHost } from '../../components/DialogHost.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useSession } from '../../state/session.ts';
import { ACCOUNT } from '../auth/chunks.ts';
import type { AccountWindowProps } from './AccountWindow.tsx';

/** The account window, loaded when it is first opened. */
export function AccountHost(props: AccountWindowProps) {
  return <DialogHost name="account" title="Your account" chunk={ACCOUNT} props={props} />;
}

/** "Maria" of "Maria Lopez": enough on a button, whose title has the whole name. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

const SHORT = { maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;

type Props = {
  name: string;
  /** A phone's, without the name. */
  small?: boolean;
};

/** At the right end of Decks' top bar; `nav`: one of the buttons of Booth's, in place of "Sign out". */
export function AccountButton({ name, small, nav }: Props & { nav?: boolean }) {
  const [open, setOpen] = useState(false);
  // The hub may take a few seconds to hear of it.
  const signingOut = useSession((s) => s.signingOut);
  const icon = <Icon name="user" size={nav ? 16 : 18} />;
  return (
    <>
      <button
        type="button"
        className={nav ? 'nav-mode-btn' : undefined}
        data-account
        disabled={signingOut}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Your account (${name})`}
        aria-label={`Your account: ${name}`}
        onClick={() => setOpen(true)}
      >
        {nav ? <span className="nav-mode-ico">{icon}</span> : icon}
        {!small && (
          <span className={nav ? 'nav-mode-lbl' : undefined} style={SHORT}>
            {signingOut ? 'Signing out…' : firstName(name)}
          </span>
        )}
      </button>
      {open && <AccountHost onClose={() => setOpen(false)} />}
    </>
  );
}

export const NavAccountButton = ({ name }: { name: string }) => <AccountButton nav name={name} />;
