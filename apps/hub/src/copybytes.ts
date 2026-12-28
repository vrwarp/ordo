/**
 * The running service's copy and its cue list as JSON bytes, in parts. The worker that gets a service ready notes where
 * each deck is in the copy, so the live loop holds the decks unread (domain unreadDecks.ts) and reads one when it is
 * needed; a changed copy is put together from the bytes of the decks that did not change. The bytes are always those
 * `JSON.stringify` of the whole gives.
 */
import { type Cue, deckJson, type ResolvedPlaylist, unreadDecks } from '@ordo/domain';

/** A deck's id and where its JSON starts and ends in the copy's bytes. */
export type DeckSpan = [id: string, from: number, to: number];

/** How many cues the live loop reads in one turn. */
export const CUES_PER_TURN = 250;

const KEY = 'presentations';

/** The parts of `r`'s JSON: text, or the bytes of a deck. */
function* parts(r: ResolvedPlaylist): Generator<{ deck?: string; json: string | Uint8Array }> {
  let open = '{';
  for (const key of Object.keys(r) as (keyof ResolvedPlaylist)[]) {
    if (key !== KEY) {
      const json = JSON.stringify(r[key]);
      if (json === undefined) continue;
      yield { json: `${open}${JSON.stringify(key)}:${json}` };
      open = ',';
      continue;
    }
    let sep = `${open}"${KEY}":{`;
    open = ',';
    for (const id of Object.keys(r.presentations)) {
      const json = deckJson(r.presentations, id) ?? JSON.stringify(r.presentations[id]);
      if (json === undefined) continue;
      yield { json: `${sep}${JSON.stringify(id)}:` };
      yield { deck: id, json };
      sep = ',';
    }
    yield { json: sep === ',' ? '}' : `${sep}}` };
  }
  yield { json: open === '{' ? '{}' : '}' };
}

/** The bytes of `JSON.stringify(r)`; a deck that is as it came is copied, not read. */
export function copyJson(r: ResolvedPlaylist): Buffer {
  return Buffer.concat([...parts(r)].map((p) => (typeof p.json === 'string' ? Buffer.from(p.json) : p.json)));
}

/** The same bytes, in a buffer of their own, and where each deck is in them. */
export function spannedCopy(r: ResolvedPlaylist): { buffer: Uint8Array; deckSpans: DeckSpan[] } {
  const deckSpans: DeckSpan[] = [];
  const out: Uint8Array[] = [];
  let at = 0;
  for (const { deck, json } of parts(r)) {
    const bytes = typeof json === 'string' ? Buffer.from(json) : json;
    if (deck !== undefined) deckSpans.push([deck, at, at + bytes.byteLength]);
    out.push(bytes);
    at += bytes.byteLength;
  }
  // Not `Buffer.concat`: a small one's memory is shared with others, and the worker gives this one away.
  const buffer = new Uint8Array(at);
  at = 0;
  for (const b of out) {
    buffer.set(b, at);
    at += b.byteLength;
  }
  return { buffer, deckSpans };
}

/** The copy in `buffer` with its decks unread: everything else is parsed. */
export function readCopy(buffer: Uint8Array, spans: readonly DeckSpan[]): ResolvedPlaylist {
  const all = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (!spans.length) return JSON.parse(all.toString('utf8')) as ResolvedPlaylist;
  // The decks' braces are left, with the first deck's key and a null for it.
  const r = JSON.parse(
    `${all.toString('utf8', 0, spans[0]![1])}null${all.toString('utf8', spans.at(-1)![2])}`,
  ) as ResolvedPlaylist;
  r.presentations = unreadDecks(spans.map(([id, from, to]) => [id, all.subarray(from, to)] as const));
  return r;
}

/** The bytes of `JSON.stringify(cues)` and where every CUES_PER_TURN of them end. */
export function partedCues(cues: readonly Cue[]): { json: Uint8Array; ends: number[] } {
  const texts: Buffer[] = [];
  const ends: number[] = [];
  let at = 1;
  for (let i = 0; i < cues.length; i += CUES_PER_TURN) {
    const text = JSON.stringify(cues.slice(i, i + CUES_PER_TURN));
    const bytes = Buffer.from(`${i ? ',' : '['}${text.slice(1, -1)}`);
    texts.push(bytes);
    at = (i ? at : 0) + bytes.length;
    ends.push(at);
  }
  texts.push(Buffer.from(cues.length ? ']' : '[]'));
  const json = new Uint8Array(at + 1);
  at = 0;
  for (const t of texts) {
    json.set(t, at);
    at += t.length;
  }
  return { json, ends };
}

/** The cues in `json`, a part in each turn of the loop, so that a GO never waits for a long list. */
export async function readCues(json: Uint8Array, ends: readonly number[]): Promise<Cue[]> {
  const all = Buffer.from(json.buffer, json.byteOffset, json.byteLength);
  const out: Cue[] = [];
  let from = 1;
  for (const end of ends) {
    for (const c of JSON.parse(`[${all.toString('utf8', from, end)}]`) as Cue[]) out.push(c);
    from = end + 1;
    await new Promise((r) => setImmediate(r));
  }
  return out;
}
