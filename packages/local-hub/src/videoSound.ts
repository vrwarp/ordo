/**
 * Whether a video file has sound (`Media.audio`), which has a loop's music wait (design/41). The hub asks ffprobe; the
 * demo reads what the file says of its tracks: the `moov` box of an MP4 or MOV, the head of a WebM. A file that says
 * nothing readable has none.
 */
const HEAD_BYTES = 256 * 1024;
const MOOV_MAX_BYTES = 64 * 1024 * 1024;

const latin1 = async (b: Blob): Promise<string> => new TextDecoder('latin1').decode(await b.arrayBuffer());

export async function videoHasSound(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  // EBML: WebM and Matroska name the codec of each track, and those of sound begin with "A_".
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3)
    return /A_(OPUS|VORBIS|AAC|MPEG|FLAC|PCM|AC3|EAC3)/.test(await latin1(blob.slice(0, HEAD_BYTES)));
  for (let at = 0; at + 8 <= blob.size; ) {
    const v = new DataView(await blob.slice(at, at + 16).arrayBuffer());
    const type = String.fromCharCode(v.getUint8(4), v.getUint8(5), v.getUint8(6), v.getUint8(7));
    const small = v.getUint32(0);
    const size =
      small === 0 ? blob.size - at : small === 1 && v.byteLength === 16 ? Number(v.getBigUint64(8)) : small;
    if (size < 8) return false;
    // A handler box: its type, version and flags, a reserved word, and what the track is.
    if (type === 'moov')
      return size <= MOOV_MAX_BYTES && /hdlr.{8}soun/s.test(await latin1(blob.slice(at, at + size)));
    at += size;
  }
  return false;
}
