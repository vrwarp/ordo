import { QR_MAX_BYTES } from './qr.ts';

/**
 * How the booth and an iPad are introduced to each other (design/40 step 12): what WebRTC calls an offer and an answer,
 * written short enough for a QR code. Both ways of introducing them, through the hub and by code, carry the same text.
 * Of the session description only what differs from one connection to the next is in it; the rest is always the same.
 */
export type PairCode = {
  /** The booth's (`offer`) or the iPad's (`answer`) id. */
  from: string;
  /** In an answer: the offer it answers, by its `ufrag`. */
  to?: string;
  ufrag: string;
  pwd: string;
  /** SHA-256 of the certificate, base64url. */
  print: string;
  /** Where it can be reached in the local network: `address:port`. */
  at: string[];
};

const HEAD = 'ordo1';
const MDNS = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID = /^[A-Za-z0-9_-]{4,16}$/;
const ICE = /^[A-Za-z0-9+/]{4,64}$/;
const PRINT = /^[A-Za-z0-9_-]{43}$/;
const AT = /^[A-Za-z0-9.:[\]-]{3,80}:\d{1,5}$/;

export function writeCode(c: PairCode): string {
  const head = [HEAD, c.from, c.to ?? '', c.ufrag, c.pwd, c.print].join('|');
  let out = head;
  for (const a of c.at) if (out.length + 1 + a.length <= QR_MAX_BYTES) out += `|${a}`;
  return out;
}

export function readCode(text: string): PairCode | undefined {
  const [head, from, to, ufrag, pwd, print, ...at] = text.trim().split('|');
  if (head !== HEAD || !ID.test(from ?? '') || !ICE.test(ufrag ?? '') || !ICE.test(pwd ?? ''))
    return undefined;
  if (!PRINT.test(print ?? '') || !at.length || at.length > 8 || !at.every((a) => AT.test(a)))
    return undefined;
  if (to && !ICE.test(to)) return undefined;
  return { from: from!, ...(to ? { to } : {}), ufrag: ufrag!, pwd: pwd!, print: print!, at };
}

const line = (sdp: string, name: string) => new RegExp(`^a=${name}:(.+?)\\s*$`, 'm').exec(sdp)?.[1];

/** The certificate's fingerprint in a session description, as a code carries it. */
export function printOf(sdp: string): string {
  const hex = line(sdp, 'fingerprint')?.replace(/^sha-256\s+/i, '') ?? '';
  const bytes = hex.split(':').map((h) => Number.parseInt(h, 16));
  if (bytes.length !== 32) return '';
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function codeOf(sdp: string, from: string, to?: string): PairCode {
  const at: string[] = [];
  for (const m of sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gim)) {
    const host = m[1]!;
    const name = host.replace(/\.local$/, '');
    at.push(`${MDNS.test(name) ? name : host.includes(':') ? `[${host}]` : host}:${m[2]}`);
  }
  // An IPv4 address first: it is short, and every small router hands them out.
  const v4 = (a: string) => (/^\d+\.\d+\.\d+\.\d+:/.test(a) ? 0 : a.startsWith('[') ? 2 : 1);
  at.sort((a, b) => v4(a) - v4(b));
  return {
    from,
    ...(to ? { to } : {}),
    ufrag: line(sdp, 'ice-ufrag') ?? '',
    pwd: line(sdp, 'ice-pwd') ?? '',
    print: printOf(sdp),
    at,
  };
}

/** The session description a code stands for: one data channel, nothing else. */
export function sdpOf(c: PairCode): RTCSessionDescriptionInit {
  const bytes = atob(c.print.replace(/-/g, '+').replace(/_/g, '/'));
  const print = [...bytes].map((b) => b.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()).join(':');
  const lines = [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${c.ufrag}`,
    `a=ice-pwd:${c.pwd}`,
    `a=fingerprint:sha-256 ${print}`,
    `a=setup:${c.to ? 'active' : 'actpass'}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    ...c.at.map((a, i) => {
      const cut = a.lastIndexOf(':');
      const name = a.slice(0, cut).replace(/^\[|\]$/g, '');
      return `a=candidate:${i + 1} 1 udp ${2122260223 - i} ${MDNS.test(name) ? `${name}.local` : name} ${a.slice(cut + 1)} typ host`;
    }),
    'a=end-of-candidates',
    '',
  ];
  return { type: c.to ? 'answer' : 'offer', sdp: lines.join('\r\n') };
}
