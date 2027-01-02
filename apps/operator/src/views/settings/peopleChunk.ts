import { chunk } from '../../pages.ts';

const load = () => import('../people/index.ts');
const booth = () => import('./boothPages.ts');
/**
 * The pages about people and about booth computers, in chunks of their own: apart from `PAGES`, which a computer loads at
 * the start, so a hub without accounts is never asked for them.
 */
export const PEOPLE_PAGES = {
  people: chunk('../people/index.ts', () => load().then((m) => m.PeoplePage)),
  teams: chunk('../people/index.ts', () => load().then((m) => m.TeamsPage)),
  access: chunk('../people/index.ts', () => load().then((m) => m.AccessLogPage)),
  assistants: chunk('./AssistantsPage.tsx', () =>
    import('./AssistantsPage.tsx').then((m) => m.AssistantsPage),
  ),
  booths: chunk('./boothPages.ts', () => booth().then((m) => m.BoothComputersPage)),
};
/** A part of the PINs page (PinsPage.tsx). */
export const BOOTH_PIN = chunk('./boothPages.ts', () => booth().then((m) => m.BoothPinSection));
