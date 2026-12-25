import { isIPv4, isIPv6 } from 'node:net';

function v4ToBig(ip: string): bigint {
  return ip.split('.').reduce((acc, p) => (acc << 8n) | BigInt(Number(p) & 255), 0n);
}

function v6ToBig(ip: string): bigint {
  let s = ip;
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  // Embedded IPv4 tail.
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) {
    const b = v4ToBig(v4[1]!);
    s = `${s.slice(0, -v4[1]!.length)}${(b >> 16n).toString(16)}:${(b & 0xffffn).toString(16)}`;
  }
  const [head, tail] = s.split('::') as [string, string | undefined];
  const h = head ? head.split(':') : [];
  const t = tail !== undefined && tail ? tail.split(':') : [];
  const fill = tail !== undefined ? new Array(8 - h.length - t.length).fill('0') : [];
  const parts = [...h, ...fill, ...t];
  return parts.reduce((acc, p) => (acc << 16n) | BigInt(Number.parseInt(p || '0', 16)), 0n);
}

/** Normalise IPv4-mapped IPv6 (::ffff:1.2.3.4) to IPv4. */
export function normaliseIp(ip: string): string {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return m ? m[1]! : ip;
}

export function ipInCidr(ipRaw: string, cidr: string): boolean {
  const ip = normaliseIp(ipRaw);
  const [range, bitsStr] = cidr.split('/') as [string, string | undefined];
  if (isIPv4(ip) && isIPv4(range)) {
    const bits = bitsStr === undefined ? 32 : Number(bitsStr);
    if (bits === 0) return true;
    const mask = ((1n << 32n) - 1n) ^ ((1n << BigInt(32 - bits)) - 1n);
    return (v4ToBig(ip) & mask) === (v4ToBig(range) & mask);
  }
  if (isIPv6(ip) && isIPv6(range)) {
    const bits = bitsStr === undefined ? 128 : Number(bitsStr);
    if (bits === 0) return true;
    const mask = ((1n << 128n) - 1n) ^ ((1n << BigInt(128 - bits)) - 1n);
    return (v6ToBig(ip) & mask) === (v6ToBig(range) & mask);
  }
  return false;
}

export function ipInAny(ip: string, cidrs: string[]): boolean {
  return cidrs.some((c) => ipInCidr(ip, c));
}

/** Loopback and private networks (the Docker bridge, the LAN). */
export const PRIVATE_NETS = [
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
];

/**
 * A request's `Origin` against the host it addressed (design/28 §4): absent (a same-origin GET, a tool), the
 * request's own host, or the venue domain or one of its role hosts (`op.`, `outN.`, `stage.`). Anything else,
 * `null` included, is refused. The WebSocket upgrade's rule since M1, now also every API write's.
 */
export function originAllowed(origin: string | undefined, host: string, domain: string): boolean {
  if (!origin) return true;
  let h: string;
  let hostname: string;
  try {
    const u = new URL(origin);
    h = u.host.toLowerCase();
    hostname = u.hostname.toLowerCase();
  } catch {
    return false;
  }
  if (h === host.toLowerCase()) return true;
  const d = domain.toLowerCase();
  return hostname === d || hostname.endsWith(`.${d}`);
}

/**
 * A LAN or loopback address (design/28 §4): 10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, ::1, fc00::/7 and
 * fe80::/10, an IPv4-mapped IPv6 address read as its IPv4. Carrier-grade NAT (100.64/10) is a public address.
 * These leave the hub-wide PIN bucket; the per-address bucket still holds them.
 */
export function isPrivateAddress(ip: string): boolean {
  const a = normaliseIp(ip.trim());
  if (isIPv4(a)) return LAN_V4.some((c) => ipInCidr(a, c));
  if (isIPv6(a)) return LAN_V6.some((c) => ipInCidr(a, c));
  return false;
}
/**
 * Whom an address is counted as: itself, but a public IPv6 address as its /64, for whoever has one address there has them
 * all. A private one stays itself: on the LAN everyone may share a /64. `bits`: 56 where it matters that a home or a
 * rented server often has a whole /56, hundreds of /64s.
 */
export function networkOf(ip: string, bits: 56 | 64 = 64): string {
  const a = normaliseIp(ip.trim());
  if (!isIPv6(a) || isPrivateAddress(a)) return a;
  const host = 64n - BigInt(bits);
  const net = ((v6ToBig(a) >> 64n) >> host) << host;
  return `${[48n, 32n, 16n, 0n].map((s) => ((net >> s) & 0xffffn).toString(16)).join(':')}::/${bits}`;
}
const LAN_V4 = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16'];
const LAN_V6 = ['::1/128', 'fc00::/7', 'fe80::/10'];

/**
 * Is a visit from the church's own network (design/34 §5)? `client` is the address the hub worked out through its trusted
 * proxies (`req.ip`, `clientIp`), never a header's. An address of a trusted proxy itself is no: the request then said
 * nothing of who is behind it, and everyone from outside would look the same.
 */
export function fromChurchNetwork(client: string, trustedProxies: string[]): boolean {
  return isPrivateAddress(client) && !ipInAny(normaliseIp(client.trim()), trustedProxies);
}

/** The role host each app is served on, under the venue's domain. */
export const ROLE_HOST = { booth: 'op', decks: 'decks' } as const;
/**
 * The address Google sends a person back to, for the app they started from: built from ORDO_DOMAIN and never from the
 * request (design/34 §2). It has to be registered with Google letter for letter, so Settings shows it for copying.
 * `bare`: ORDO_DOMAIN itself, one address for both apps, for a hub whose role hosts nobody set up.
 */
export function googleReturnAddress(
  cfg: { domain: string; port: number },
  at: keyof typeof ROLE_HOST | 'bare',
): string {
  const host = at === 'bare' ? cfg.domain : `${ROLE_HOST[at]}.${cfg.domain}`;
  const origin = cfg.domain === 'localhost' ? `http://${host}:${cfg.port}` : `https://${host}`;
  return `${origin}/api/v1/auth/google/callback`;
}

/** Hostname of a Host header value: lower-cased, port and IPv6 brackets removed. */
export function hostnameOf(host: string): string {
  const h = host.trim().toLowerCase();
  const v6 = /^\[([^\]]+)\](?::\d+)?$/.exec(h);
  if (v6) return v6[1]!;
  return h.replace(/:\d+$/, '');
}

/**
 * Host allow-list: the venue domain and any label under it (`op.`, `out3.`, `stage.`), localhost and its
 * labels, loopback addresses, plus configured extras. An empty hostname is refused.
 */
export function hostAllowed(hostname: string, domain: string, extra: string[] = []): boolean {
  if (!hostname) return false;
  const d = domain.toLowerCase();
  if (hostname === d || hostname.endsWith(`.${d}`)) return true;
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) return true;
  if (hostname === '127.0.0.1' || hostname === '::1' || hostname === '0:0:0:0:0:0:0:1') return true;
  return extra.includes(hostname);
}
