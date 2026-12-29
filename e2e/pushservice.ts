import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from 'node:crypto';
import { createServer } from 'node:http';

const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();

/** A browser's side of Web Push and the service in between, both pretended: what the hub sends is checked and read. */
export async function startPretendPush(port = 0) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = Buffer.from('0123456789abcdef');
  const got: Record<string, unknown>[] = [];
  let answer = 201;
  const read = (body: Buffer): string => {
    const salt = body.subarray(0, 16);
    const len = body[20]!;
    const theirs = body.subarray(21, 21 + len);
    const text = body.subarray(21 + len);
    const shared = hmac(auth, ecdh.computeSecret(theirs));
    const ikm = hmac(
      shared,
      Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), theirs, Buffer.from([1])]),
    );
    const prk = hmac(salt, ikm);
    const key = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'latin1')).subarray(0, 16);
    const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'latin1')).subarray(0, 12);
    const d = createDecipheriv('aes-128-gcm', key, nonce);
    d.setAuthTag(text.subarray(-16));
    const plain = Buffer.concat([d.update(text.subarray(0, -16)), d.final()]);
    if (plain.at(-1) !== 2) throw new Error('no end of the last record');
    return plain.subarray(0, -1).toString('utf8');
  };
  const server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (d) => parts.push(d));
    req.on('end', () => {
      const m = /^vapid t=([\w-]+\.[\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(req.headers.authorization ?? '');
      const pub = Buffer.from(m?.[3] ?? '', 'base64url');
      const key = createPublicKey({
        format: 'jwk',
        key: {
          kty: 'EC',
          crv: 'P-256',
          x: pub.subarray(1, 33).toString('base64url'),
          y: pub.subarray(33).toString('base64url'),
        },
      });
      const sig = Buffer.from(m?.[2] ?? '', 'base64url');
      const known = verify('sha256', Buffer.from(m?.[1] ?? ''), { key, dsaEncoding: 'ieee-p1363' }, sig);
      if (known) got.push(JSON.parse(read(Buffer.concat(parts))) as Record<string, unknown>);
      res.writeHead(known ? answer : 403).end();
    });
  });
  await new Promise<void>((ok) => server.listen(port, '127.0.0.1', ok));
  const at = server.address() as { port: number };
  const url = `http://127.0.0.1:${at.port}`;
  return {
    url,
    /** What `pushManager.subscribe` would give. */
    sub: {
      endpoint: `${url}/send/one`,
      keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') },
    },
    got,
    /** The person took it back. */
    gone: () => {
      answer = 410;
    },
    close: () => new Promise<void>((ok) => server.close(() => ok())),
  };
}
