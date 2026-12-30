import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../.github/apt-mirror.sh', import.meta.url));

/** The regional mirror throttled a job past its 90 minutes while the workflow edited a file that no longer named it. */
describe("CI's package mirror", () => {
  let dir: string;
  const at = (f: string) => join(dir, f);
  const run = () => execFileSync('sh', [script], { env: { ...process.env, APT_DIR: dir } });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'apt-mirror-'));
    mkdirSync(at('sources.list.d'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("is archive.ubuntu.com where the runner's image lists its mirrors apart", () => {
    const sources = 'Types: deb\nURIs: mirror+file:/etc/apt/apt-mirrors.txt\nSuites: noble\n';
    writeFileSync(at('sources.list.d/ubuntu.sources'), sources);
    writeFileSync(
      at('apt-mirrors.txt'),
      'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\nhttps://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n',
    );
    run();
    expect(readFileSync(at('sources.list.d/ubuntu.sources'), 'utf8')).toBe(sources);
    expect(readFileSync(at('apt-mirrors.txt'), 'utf8')).toBe(
      'http://archive.ubuntu.com/ubuntu/\tpriority:1\nhttps://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n',
    );
  });

  it('is archive.ubuntu.com where ubuntu.sources names a regional one, and stays as it is otherwise', () => {
    const f = at('sources.list.d/ubuntu.sources');
    writeFileSync(
      f,
      'URIs: http://us-east-2.ec2.archive.ubuntu.com/ubuntu/\nURIs: http://security.ubuntu.com/ubuntu/\n',
    );
    run();
    const want = 'URIs: http://archive.ubuntu.com/ubuntu/\nURIs: http://security.ubuntu.com/ubuntu/\n';
    expect(readFileSync(f, 'utf8')).toBe(want);
    run();
    expect(readFileSync(f, 'utf8')).toBe(want);
  });
});
