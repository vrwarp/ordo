import type { Route } from '../../../lib/route.ts';

/** Where the editor's Back leads: its button's words, and the page's name in a sentence. */
export function backWords(to: Route): { label: string; page: string } {
  switch (to.name) {
    case 'plans':
      return { label: 'Plan', page: 'the plan' };
    case 'live':
      return { label: 'Live', page: 'Live' };
    case 'previews':
      return { label: 'Previews', page: 'the previews' };
    default:
      return to.name === 'library' && to.tab === 'import'
        ? { label: 'Import', page: 'Import' }
        : { label: 'Library', page: 'the library' };
  }
}
