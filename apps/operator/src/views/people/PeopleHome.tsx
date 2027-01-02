import { onBackLinkClick } from '../../lib/useHistoryLayer.ts';
import { NewItemsSection } from '../settings/NewItemsSection.tsx';
import { useSession } from '../../state/session.ts';
import { AccessLogPage, PeoplePage, TeamsPage } from './index.ts';
import './people.css';

/** The three pages, by the last part of `#/people/<page>`. */
export const PEOPLE_TABS = [
  ['people', 'People'],
  ['teams', 'Teams'],
  ['history', 'Access history'],
  ['sharing', 'New decks'],
] as const;
export type PeopleTab = (typeof PEOPLE_TABS)[number][0];

/** People and teams in Decks (`#/people`): for an admin, who may have no Booth and so none of its settings. */
export function PeopleHome({ tab }: { tab: PeopleTab }) {
  const admin = useSession((s) => s.me?.person?.admin === true);
  if (!admin)
    return (
      <div className="center">
        <div className="card col" style={{ maxWidth: 380 }}>
          <b>Only an admin can open this page</b>
          <a className="btn" href="#/" onClick={onBackLinkClick('#/')}>
            Back to decks
          </a>
        </div>
      </div>
    );
  return (
    <div className="people-decks">
      <nav className="people-tabs" aria-label="People and teams">
        {PEOPLE_TABS.map(([k, label]) => (
          <a
            key={k}
            className="btn"
            aria-current={k === tab ? 'page' : undefined}
            href={k === 'people' ? '#/people' : `#/people/${k}`}
          >
            {label}
          </a>
        ))}
      </nav>
      {tab === 'people' && <PeoplePage />}
      {tab === 'teams' && <TeamsPage />}
      {tab === 'history' && <AccessLogPage />}
      {tab === 'sharing' && <NewItemsSection />}
    </div>
  );
}
