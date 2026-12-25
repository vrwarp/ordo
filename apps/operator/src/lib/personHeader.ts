import { NOBODY, type OrdoApp } from '@ordo/protocol';

/**
 * Whose page or core this is, as Decks says it to the hub (protocol `HEADER_PERSON`), from the scope of its copies.
 * Booth says nothing: it holds the same for everyone who may open it.
 */
export const personHeader = (app: OrdoApp | undefined, scope: string | undefined): string | undefined =>
  app === 'decks' ? scope || NOBODY : undefined;
