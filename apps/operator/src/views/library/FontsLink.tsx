import type { AuthMeRes } from '@ordo/protocol';
import { thisApp, useSession } from '../../state/session.ts';
import { appUrl } from '../auth/links.ts';

/**
 * Fonts are Booth's (design/34 §4.2): one changes every deck of the church that uses it. False for a person without Booth;
 * a PIN, and everyone on a hub without accounts, may change them as before.
 */
export const keepsFonts = (me: AuthMeRes | undefined): boolean => me?.person?.booth !== 'none';
export const useKeepsFonts = (): boolean => useSession((s) => keepsFonts(s.me));

const FONTS = '#/library/fonts';

/** The way to the Fonts page from a list of missing fonts, or whom to ask. */
export function FontsLink({ children, many = false }: { children: string; many?: boolean }) {
  const mine = useKeepsFonts();
  // Decks has no Fonts page: whoever has Booth too finds it there, and the import stays open behind it.
  const person = useSession((s) => !!s.me?.person);
  const away = person && thisApp() === 'decks';
  if (!mine)
    return <span className="muted small">Ask someone with Booth to add {many ? 'them' : 'it'}.</span>;
  if (thisApp() === 'decks' && !person) return null;
  return (
    <a
      className="btn small"
      href={away ? appUrl('booth', FONTS) : FONTS}
      {...(away ? { target: '_blank', rel: 'noreferrer' } : {})}
      style={{ alignSelf: 'flex-start' }}
    >
      {children}
    </a>
  );
}
