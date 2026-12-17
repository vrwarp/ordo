/**
 * C4 (track B) characterisation: what the 0.14.0 hub decoder (`fonts/eot.ts`) makes of every test variant and of every
 * distinct embedded font part of the golden embeddedFont decks, as sha256 of the TrueType it writes (or the refusal
 * code). Recorded at 2dfdd8f before the decoder moved to `@ordo/importers/fonts/` (spec-B §6.1): the shared decoder
 * must make the same bytes, so the hub and the browser decode alike by construction.
 */
import * as shared from '@ordo/importers/fonts/eot.ts';
import { describe, expect, it } from 'vitest';
import * as hub from '../src/fonts/eot.ts';
import { characterise } from './eotCharacter.ts';

characterise('hub fonts/eot.ts', () => hub.eotTask);

// After the move (D2): the shared decoder makes the same bytes, and the hub's module is it.
characterise('@ordo/importers fonts/eot.ts', () => shared.eotTask);

describe('the hub decodes with the shared decoder', () => {
  it('its module re-exports the shared one (same functions, same limits)', () => {
    expect(hub.decodeEmbeddedFont).toBe(shared.decodeEmbeddedFont);
    expect(hub.eotTask).toBe(shared.eotTask);
    expect(hub.EOT_LIMITS).toBe(shared.EOT_LIMITS);
  });
});
