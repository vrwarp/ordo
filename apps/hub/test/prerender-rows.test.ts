/**
 * The key rows of a slide (guidance 68 steps 2 and 3): the slide's key is its LAST INSERTED row (rowid), never the
 * clock's newest, and a key added again (A, B, A) becomes the slide's key again with its new sig.
 */
import type { Presentation } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { EDIT_PIN, login, startHub, type TestHub } from './helpers.ts';
import { fullOf, presentationOf, uploadSlideFile } from './prerender-helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

async function setup() {
  hub = await startHub();
  const ed = await login(hub.url, EDIT_PIN);
  const f = fullOf();
  await uploadSlideFile(ed, f.pages);
  const p = await ed.json<Presentation>('/presentations', {
    method: 'POST',
    json: presentationOf([f.standIn]),
  });
  const row = hub.db
    .prepare(`SELECT slide_id, standby_id, rev FROM prerender_keys WHERE presentation_id = ?`)
    .get(p.id) as { slide_id: string; standby_id: string; rev: number };
  return { p, slideId: row.slide_id, standbyId: row.standby_id, rev: row.rev };
}

/** A 1920 picture row for a key, with a file the library knows. */
function picture(presentationId: string, key: string, slideId: string, standbyId: string, n: string) {
  const hash = n.repeat(64);
  hub!.lib.addFile({ hash, bytes: 9, mime: 'image/png', path: `media/${n}${n}/${hash}.png` });
  hub!.db
    .prepare(
      `INSERT INTO prerenders (presentation_id, key, size, slide_id, standby_id, version, kind, hash, mime, bytes, w, h, opaque, made_by, made_role, last_rev, created_at)
       VALUES (?, ?, 1920, ?, ?, 1, 'slide', ?, 'image/png', 9, 1920, 1080, 1, NULL, 'edit', 1, ?)`,
    )
    .run(presentationId, key, slideId, standbyId, hash, Date.now());
  return hash;
}

describe('the key rows of a slide (guidance 68)', () => {
  it("takes the last inserted row as the slide's key when the clock stepped back", async () => {
    const { p, slideId, standbyId, rev } = await setup();
    hub!.db
      .prepare(
        `INSERT INTO prerender_keys (presentation_id, rev, slide_id, key, standby_id, sig, created_at) VALUES (?, ?, ?, ?, ?, 'x', 1)`,
      )
      .run(p.id, rev, slideId, B, standbyId);
    expect(hub!.lib.prerenderIndex.keySet(p.id)).toEqual([B]);
  });

  it("a key added again is the slide's key again (A, B, A), and its picture is listed as its own", async () => {
    const { p, slideId, standbyId, rev } = await setup();
    const idx = hub!.lib.prerenderIndex;
    idx.addKeys(p.id, rev, [{ slideId, key: A, standbyId, sig: 'a' }]);
    idx.addKeys(p.id, rev, [{ slideId, key: B, standbyId, sig: 'b' }]);
    idx.addKeys(p.id, rev, [{ slideId, key: A, standbyId, sig: 'a' }]);
    expect(idx.keySet(p.id)).toEqual([A]);
    const fa = picture(p.id, A, slideId, standbyId, 'c');
    picture(p.id, B, slideId, standbyId, 'd');
    const g = idx.goLive(p.id, (h) => hub!.lib.getFile(h));
    expect(g.rows.map((r) => [r.key, r.size, r.file.hash, r.standby])).toEqual([[A, 1920, fa, undefined]]);
  });

  it('the same key with a new sig is recorded once, with the new sig', async () => {
    const { p, slideId, standbyId, rev } = await setup();
    const idx = hub!.lib.prerenderIndex;
    idx.addKeys(p.id, rev, [{ slideId, key: A, standbyId, sig: 's1' }]);
    idx.addKeys(p.id, rev, [{ slideId, key: A, standbyId, sig: 's2' }]);
    expect(idx.keysAt(p.id, rev).filter((r) => r.key === A)).toEqual([
      { slideId, key: A, standbyId, sig: 's2' },
    ]);
  });
});
