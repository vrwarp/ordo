import { Writable } from 'node:stream';
import pino, { type Logger } from 'pino';

/** Keeps the last N log lines in memory for the diagnostics export. */
export class LogRing extends Writable {
  private lines: string[] = [];
  private max: number;
  constructor(max = 2000) {
    super();
    this.max = max;
  }
  override _write(chunk: Buffer | string, _enc: BufferEncoding, cb: () => void): void {
    const s = chunk.toString();
    for (const line of s.split('\n')) {
      if (!line) continue;
      this.lines.push(line);
    }
    if (this.lines.length > this.max) this.lines.splice(0, this.lines.length - this.max);
    cb();
  }
  snapshot(): string[] {
    return this.lines.slice();
  }
}

/**
 * Strip output tokens, PINs, Google's code and state, and any other secret from a URL before it is logged. A name says so
 * itself (`secret`, `code_verifier`, `id_token`), also when it is written with %-signs.
 */
export function redactUrl(url: string): string {
  return url.replace(/([?&#])([^=&#]*)=([^&#]*)/g, (all, sep: string, name: string) => {
    let plain = name;
    try {
      plain = decodeURIComponent(name);
    } catch {
      return `${sep}${name}=[redacted]`;
    }
    return SECRET_NAME.test(plain) ? `${sep}${name}=[redacted]` : all;
  });
}
const SECRET_NAME = /^(?:pin|code|state|nonce|key|cookie|session)$|token|secret|verifier|password|invit/i;

export function createLogger(opts: {
  level: string;
  stdout: boolean;
  ring: LogRing;
  /** Which hub process logs (two-process mode): `live` or `library`; `supervisor` for the parent. */
  proc?: string;
}): Logger {
  const streams: pino.StreamEntry[] = [{ level: 'trace', stream: opts.ring }];
  if (opts.stdout) streams.push({ level: 'trace', stream: process.stdout });
  return pino(
    {
      level: opts.level,
      base: { svc: 'ordo-hub', ...(opts.proc ? { proc: opts.proc } : {}) },
      redact: {
        paths: [
          'req.headers.cookie',
          'req.headers["x-ordo-token"]',
          'req.headers.authorization',
          'pin',
          'token',
          'secret',
          '*.pin',
          '*.token',
          '*.secret',
        ],
        censor: '[redacted]',
      },
      formatters: {
        log(obj: Record<string, unknown>) {
          if (typeof obj.url === 'string') obj.url = redactUrl(obj.url);
          return obj;
        },
      },
      serializers: {
        req: (req: { method?: string; url?: string; ip?: string; hostname?: string }) => ({
          method: req.method,
          url: redactUrl(req.url ?? ''),
          host: req.hostname,
          ip: req.ip,
        }),
      },
    },
    pino.multistream(streams),
  );
}
