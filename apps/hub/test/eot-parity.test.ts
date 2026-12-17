/**
 * C4 (track B) characterisation: what the 0.14.0 hub decoder (`fonts/eot.ts`) makes of every test variant and of every
 * distinct embedded font part of the golden embeddedFont decks, as sha256 of the TrueType it writes (or the refusal
 * code). Recorded at 2dfdd8f before the decoder moved to `@ordo/importers/fonts/` (spec-B §6.1): the shared decoder
 * must make the same bytes, so the hub and the browser decode alike by construction.
 */
import { eotTask } from '../src/fonts/eot.ts';
import { characterise } from './eotCharacter.ts';

characterise('hub fonts/eot.ts', () => eotTask);
