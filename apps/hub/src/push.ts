/**
 * A notification on an iPad (prd/16 NEWS-5): the Web Push protocol, by hand. The text is encrypted for the one browser (RFC 8291)
 * and signed as this hub (RFC 8292), so the push service in between reads neither the church's name nor the set's.
 */
import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign,
} from 'node:crypto';
import type { PushSub } from '@ordo/protocol';

const GONE = new Set([404, 410]);
const TIMEOUT_MS = 10_000;
/** The services of the browsers there are. An address from a page is asked nothing else: the hub sits in a church's network. */
const SERVICES =
  /^(?:[a-z0-9-]+\.)*(?:push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

export type PushKeys = { publicKey: string; privateKey: string };
export function newPushKeys(): PushKeys {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y, d } = privateKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(x!, 'base64url'), Buffer.from(y!, 'base64url')]);
  return { publicKey: raw.toString('base64url'), privateKey: d! };
}

/** `also`: one more origin, for the tests' pretend service. */
export function mayPushTo(endpoint: string, also?: string): boolean {
  try {
    const u = new URL(endpoint);
    if (also && u.origin === also) return true;
    return u.protocol === 'https:' && !u.port && !u.username && SERVICES.test(u.hostname);
  } catch {
    return false;
  }
}

const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
/** RFC 8291 with one record. */
export function sealed(sub: PushSub['keys'], text: string, salt = randomBytes(16)): Buffer {
  const theirs = Buffer.from(sub.p256dh, 'base64url');
  const ecdh = createECDH('prime256v1');
  const mine = ecdh.generateKeys();
  const shared = hmac(Buffer.from(sub.auth, 'base64url'), ecdh.computeSecret(theirs));
  const ikm = hmac(shared, Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const key = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'latin1')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'latin1')).subarray(0, 12);
  const c = createCipheriv('aes-128-gcm', key, nonce);
  const body = Buffer.concat([c.update(text, 'utf8'), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, body]);
}

function signed(keys: PushKeys, endpoint: string, contact: string): string {
  const pub = Buffer.from(keys.publicKey, 'base64url');
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: contact,
  })}`;
  const key = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: keys.privateKey,
      x: pub.subarray(1, 33).toString('base64url'),
      y: pub.subarray(33).toString('base64url'),
    },
  });
  const sig = sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `vapid t=${text}.${sig}, k=${keys.publicKey}`;
}

/** 'gone': the person took it back in their browser, and it is forgotten here. */
export async function sendPush(
  o: { keys: PushKeys; contact: string; also?: string },
  sub: PushSub,
  message: object,
): Promise<'sent' | 'gone' | 'failed'> {
  if (!mayPushTo(sub.endpoint, o.also)) return 'gone';
  try {
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'content-encoding': 'aes128gcm',
        'content-type': 'application/octet-stream',
        ttl: String(24 * 3600),
        urgency: 'normal',
        authorization: signed(o.keys, sub.endpoint, o.contact),
      },
      body: new Uint8Array(sealed(sub.keys, JSON.stringify(message))),
    });
    await res.arrayBuffer().catch(() => undefined);
    return res.ok ? 'sent' : GONE.has(res.status) ? 'gone' : 'failed';
  } catch {
    return 'failed';
  }
}
