/**
 * Who asks for the band's things (design/44 §2): somebody with Booth, whatever they may do there, or a device that came in
 * with a code. The band works on trust (prd/16 ALL-13): among those with Booth nobody may more than another here.
 */
import type { FastifyRequest } from 'fastify';
import { mayBooth, worksInBooth } from './access.ts';
import type { BandStore, Code } from './bandstore.ts';
import { forbidden, unauthorized } from './errors.ts';

export const BAND_COOKIE = 'ordo_band';

export type BandCaller = {
  /** Whose personal things are read and written: a person, or this device. */
  owner: string;
  name: string;
  person?: string;
  /** They may prepare songs and plans. */
  books: boolean;
  /** One set, and nothing said to everybody. */
  guest: boolean;
  code?: Code;
  until?: number;
  /** Signed in with the church's PIN. */
  pin?: boolean;
  /** `until` moves on with use. */
  slides?: boolean;
};

export function bandCaller(req: FastifyRequest, band: () => BandStore): BandCaller {
  const p = req.principal;
  if (p?.kind === 'session' && mayBooth(req.viewer)) {
    const books = worksInBooth(req.viewer) && p.cap !== 'view';
    if (p.person)
      return {
        owner: p.person.id,
        person: p.person.id,
        name: p.person.name,
        books,
        guest: false,
        ...(p.until === undefined ? {} : { until: p.until }),
      };
    // A PIN is the church's and not a person's: what is personal belongs to the device.
    const device = deviceOf(req);
    return {
      owner: `device:${device ?? p.sessionId}`,
      name: p.booth?.name ?? '',
      books,
      guest: false,
      pin: true,
      slides: p.cap === 'full',
      ...(p.until === undefined ? {} : { until: p.until }),
    };
  }
  const code = band().code(req.cookies[BAND_COOKIE]);
  if (!code) throw p?.kind === 'session' ? forbidden('Ask an admin for “Booth: view”.') : unauthorized();
  return {
    owner: `device:${deviceOf(req) ?? code.id}`,
    name: code.name,
    books: false,
    guest: code.kind === 'guest',
    code,
    until: code.expiresAt,
  };
}

/** The name a device made up for itself. */
export function deviceOf(req: FastifyRequest): string | undefined {
  const d =
    (req.body as { device?: unknown } | undefined)?.device ??
    (req.query as { device?: unknown } | undefined)?.device;
  return typeof d === 'string' && /^[\w-]{8,64}$/.test(d) ? d : undefined;
}
/** Somebody of the band, and not a guest. */
export function member(c: BandCaller): BandCaller {
  if (c.guest) throw forbidden('You are here as a guest of the band.');
  return c;
}
