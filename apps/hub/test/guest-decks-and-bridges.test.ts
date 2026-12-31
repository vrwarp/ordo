import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_THEME, newId, type Presentation } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/db.ts';
import { Dropoffs } from '../src/dropoffs.ts';
import { Library } from '../src/library.ts';
import { SETTINGS_NOT_FOR_OUTPUTS } from '../src/librarylink.ts';
import { Pairing } from '../src/pairing.ts';
import { Sharing } from '../src/sharing.ts';

function makeDeck(title = 'Sunday Sermon'): Presentation {
  return {
    id: newId(),
    rev: 1,
    title,
    kind: 'slides',
    meta: { tags: [] },
    sections: [
      {
        id: newId(),
        label: 'Slides',
        short: 'S',
        slides: [
          {
            id: 'sl-1',
            notes: 'Private speaker note',
            objects: [
              {
                id: 'obj-1',
                type: 'text',
                text: 'Welcome to Church',
                box: { x: 100, y: 100, w: 1720, h: 400, rotation: 0 },
                opacity: 1,
                style: {
                  fontFamily: 'Inter',
                  fontSizePx: 64,
                  fontWeight: 700,
                  fontStyle: 'normal',
                  color: { r: 255, g: 255, b: 255, a: 1 },
                  align: 'center',
                  valign: 'middle',
                  lineHeight: 1.2,
                  letterSpacing: 0,
                  padding: 0,
                  transform: 'none',
                },
              },
            ],
          },
          {
            id: 'sl-hidden',
            hidden: true,
            objects: [],
          },
        ],
      },
    ],
    arrangements: [],
    themeId: DEFAULT_THEME.id,
    archived: false,
    source: { kind: 'manual' },
  };
}

describe('Guest Decks & Bridges (Phases 1–4)', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'ordo-guest-test-'));
    dirs.push(dir);
    const db = openDb(join(dir, 'ordo.db'));
    const lib = new Library(db, { timeZone: 'UTC' });
    const sharing = new Sharing(lib);
    const dropoffs = new Dropoffs(lib);
    const pairing = new Pairing(lib, sharing);
    return { db, lib, sharing, dropoffs, pairing };
  }

  it('Phase 1: defaults guests.enabled to false and excludes guests from live output broadcasts', () => {
    const { lib } = setup();
    expect(lib.getSettings().guests).toEqual({ enabled: false });
    expect(SETTINGS_NOT_FOR_OUTPUTS.has('guests')).toBe(true);
    lib.putSetting('guests', { enabled: true }, 'admin');
    expect(lib.getSettings().guests).toEqual({ enabled: true });
  });

  it('Phase 2 (B1 & B3): drop-off intake isolates submissions until accepted and supports proposed revisions', () => {
    const { lib, dropoffs } = setup();
    const link = dropoffs.createLink(
      { title: 'Sunday Dec 28 Guest', days: 7, targetBooth: true },
      { name: 'Pastor Maria' },
    );
    expect(() => dropoffs.open(link.id, 'wrong-secret')).toThrow();
    const opened = dropoffs.open(link.id, link.secret);
    expect(opened.title).toBe('Sunday Dec 28 Guest');

    // Guest submits a deck (B1) — must NOT exist in presentations yet!
    const deck = makeDeck('Grace & Peace');
    const first = dropoffs.submit(opened, {
      guestName: 'Visiting Pastor Alex',
      title: deck.title,
      sections: deck.sections,
    });
    expect(first.receipt).toBeTruthy();
    expect(first.submission.rev).toBe(1);
    expect(lib.presentations.list().length).toBe(0);

    // Trusted user accepts into library
    const accepted = dropoffs.acceptSubmission(first.submission.id, { savedBy: 'Maria' });
    expect(accepted.updatedExisting).toBe(false);
    expect(accepted.presentation.title).toBe('Grace & Peace');
    expect(lib.presentations.list().length).toBe(1);

    // Guest sends a Sunday-morning update using receipt (B3) — does NOT overwrite live deck until accepted!
    const updatedSections = structuredClone(deck.sections);
    const second = dropoffs.submit(opened, {
      guestName: 'Visiting Pastor Alex',
      title: 'Grace & Peace (Updated)',
      sections: updatedSections,
      receipt: first.receipt,
    });
    expect(second.submission.rev).toBe(2);
    expect(lib.presentations.get(accepted.presentation.id)?.title).toBe('Grace & Peace');

    // Trusted user accepts the proposed revision
    const accepted2 = dropoffs.acceptSubmission(second.submission.id, { savedBy: 'Maria' });
    expect(accepted2.updatedExisting).toBe(true);
    expect(accepted2.presentation.id).toBe(accepted.presentation.id);
    expect(accepted2.presentation.title).toBe('Grace & Peace (Updated)');
  });

  it('Phase 3 (B4): scoped single-deck Guest Edit Pass updates visible slides with attribution and blocks hidden slides', () => {
    const { lib, sharing } = setup();
    const deck = lib.savePresentation(makeDeck('Sermon Draft'), { create: true, by: 'Maria' });
    const editLink = sharing.createLink(deck.id, { can: 'edit', notes: false, days: 7 });
    const opened = sharing.open(editLink.id, editLink.secret);
    expect(opened.can).toBe('edit');

    // Hidden slide cannot be edited by guest
    expect(() => sharing.guestSaveSlide(opened, 'sl-hidden', { objects: [] }, 'Designer Sam')).toThrow();

    // Visible slide edit succeeds and records Guest (Designer Sam)
    const view = sharing.guestSaveSlide(
      opened,
      'sl-1',
      {
        objects: [
          {
            id: 'obj-1',
            type: 'text',
            text: 'Updated by Guest Designer',
            box: { x: 100, y: 100, w: 1720, h: 400, rotation: 0 },
            opacity: 1,
            style: {
              fontFamily: 'Inter',
              fontSizePx: 64,
              fontWeight: 700,
              fontStyle: 'normal',
              color: { r: 255, g: 255, b: 255, a: 1 },
              align: 'center',
              valign: 'middle',
              lineHeight: 1.2,
              letterSpacing: 0,
              padding: 0,
              transform: 'none',
            },
          },
        ],
      },
      'Designer Sam',
    );
    expect((view.deck.slides[0]!.objects[0] as { text: string }).text).toBe('Updated by Guest Designer');
    const revs = lib.revisions(deck.id);
    expect(revs[0]?.savedBy).toBe('Guest (Designer Sam)');

    // View-only link cannot edit
    const viewLink = sharing.createLink(deck.id, { can: 'view', notes: false, days: 7 });
    const openedView = sharing.open(viewLink.id, viewLink.secret);
    expect(() => sharing.guestSaveSlide(openedView, 'sl-1', { objects: [] }, 'Stranger')).toThrow();
  });

  it('Phase 4 (B5): ephemeral 6-digit room pairing is single-use, sanitized, and instantly revocable', () => {
    const { lib, pairing } = setup();
    const deck = lib.savePresentation(makeDeck('Classroom Talk'), { create: true, by: 'Maria' });
    const minted = pairing.create(deck.id, { notes: false }, { kind: 'all' });
    expect(minted.code).toMatch(/^\d{6}$/);

    // Single-use claim succeeds once, fails on second claim
    const claimed = pairing.claim(minted.code, '127.0.0.1');
    expect(claimed.id).toBe(minted.id);
    expect(() => pairing.claim(minted.code, '127.0.0.1')).toThrow();

    // Room PC reads sanitized view (hidden slide and notes stripped)
    const v = pairing.view(claimed.id, claimed.secret);
    expect(v.deck.title).toBe('Classroom Talk');
    expect(v.deck.slides.length).toBe(1);
    expect(v.deck.slides[0]!.notes).toBeUndefined();

    // Remote disconnect immediately revokes access
    pairing.revoke(claimed.id, { kind: 'all' });
    expect(() => pairing.view(claimed.id, claimed.secret)).toThrow();
  });

  it('Phase 4 (B5): bidirectional live relay delivers messages both ways and wakes waiters on disconnect', async () => {
    const { lib, pairing } = setup();
    const deck = lib.savePresentation(makeDeck('Live Talk'), { create: true, by: 'Maria' });
    const minted = pairing.create(deck.id, {}, { kind: 'all' });
    const claimed = pairing.claim(minted.code, '127.0.0.1');

    // Speaker queues live state before room polls -> room receives it immediately.
    pairing.sendToRoom(minted.id, { kind: 'all' }, { t: 'live.state', seq: 1 });
    const first = await pairing.pollForRoom(claimed.id, claimed.secret, 0, 500);
    expect(first).toEqual({ seq: 1, messages: [{ t: 'live.state', seq: 1 }] });

    // Room long-polls -> speaker sends delta -> room wakes immediately.
    const roomWaiting = pairing.pollForRoom(claimed.id, claimed.secret, first.seq, 5000);
    pairing.sendToRoom(minted.id, { kind: 'all' }, { t: 'live.delta', seq: 2 });
    expect(await roomWaiting).toEqual({ seq: 2, messages: [{ t: 'live.delta', seq: 2 }] });

    // Speaker long-polls -> room sends clicker key -> speaker wakes immediately.
    const speakerWaiting = pairing.pollForSpeaker(minted.id, { kind: 'all' }, 0, 5000);
    pairing.sendToSpeaker(claimed.id, claimed.secret, { t: 'pair.key', action: 'next' });
    expect(await speakerWaiting).toEqual({
      seq: 1,
      messages: [{ t: 'pair.key', action: 'next' }],
      claimed: true,
    });

    // Revoking wakes a waiting room long-poll immediately with 404.
    const waitingOnEnd = pairing.pollForRoom(claimed.id, claimed.secret, 2, 5000);
    pairing.revoke(minted.id, { kind: 'all' });
    await expect(waitingOnEnd).rejects.toThrow(/ended/);
  });
});
