/**
 * A browser as signing in needs one: it asks a hub on 127.0.0.1 for a page of a role host (`op.localhost`), keeps its
 * cookies apart by host name and by path, follows nothing by itself, and tells what the hub sent back.
 */
import http from 'node:http';
import { API_PREFIX } from '@ordo/protocol';

export type Page = {
  status: number;
  location?: string;
  /** What follows `#/` in the address it is sent to. */
  fragment?: string;
  headers: http.IncomingHttpHeaders;
  text: string;
  json<T = Record<string, unknown>>(): T;
};
type Jar = Map<string, { value: string; path: string; attrs: string }>;

export class Browser {
  private port: string;
  private jars = new Map<string, Jar>();
  readonly headers: Record<string, string>;
  constructor(hubUrl: string, headers: Record<string, string> = {}) {
    this.port = new URL(hubUrl).port;
    this.headers = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36', ...headers };
  }
  /** `op.localhost` as an origin of this hub. */
  origin(host: string): string {
    return `http://${host}:${this.port}`;
  }
  cookies(host: string): Jar {
    let jar = this.jars.get(host);
    if (!jar) this.jars.set(host, (jar = new Map()));
    return jar;
  }

  async open(
    address: string,
    o: { method?: string; json?: unknown; cookie?: string; headers?: Record<string, string> } = {},
  ): Promise<Page> {
    const url = new URL(address);
    const jar = this.cookies(url.hostname);
    const cookie =
      o.cookie ??
      [...jar]
        .filter(([, c]) => url.pathname.startsWith(c.path))
        .map(([k, c]) => `${k}=${c.value}`)
        .join('; ');
    const body = o.json === undefined ? undefined : JSON.stringify(o.json);
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: this.port,
          method: o.method ?? (body ? 'POST' : 'GET'),
          path: url.pathname + url.search,
          headers: {
            host: url.host,
            'x-ordo': '1',
            ...this.headers,
            ...(cookie ? { cookie } : {}),
            ...(body
              ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }
              : {}),
            ...o.headers,
          },
        },
        (res) => {
          let text = '';
          res.on('data', (d) => (text += d));
          res.on('end', () => {
            for (const sc of res.headers['set-cookie'] ?? []) this.keep(jar, sc);
            const { location } = res.headers;
            resolve({
              status: res.statusCode ?? 0,
              ...(location ? { location } : {}),
              ...(location?.includes('#/') ? { fragment: location.slice(location.indexOf('#/') + 2) } : {}),
              headers: res.headers,
              text,
              json: () => JSON.parse(text) as never,
            });
          });
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }
  /** The API of the app at a host name. */
  api(host: string, path: string, o: Parameters<Browser['open']>[1] = {}): Promise<Page> {
    return this.open(`${this.origin(host)}${API_PREFIX}${path}`, o);
  }

  private keep(jar: Jar, header: string): void {
    const [pair, ...attrs] = header.split('; ');
    const i = pair!.indexOf('=');
    const name = pair!.slice(0, i);
    const path = attrs.find((a) => a.startsWith('Path='))?.slice(5) ?? '/';
    if (/Max-Age=0|Expires=Thu, 01 Jan 1970/.test(header)) jar.delete(name);
    else jar.set(name, { value: pair!.slice(i + 1), path, attrs: attrs.join('; ') });
  }
}
