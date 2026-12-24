/**
 * The image's fonts, their licence records and the bundled list agree (design/27 §10, `fonts/LICENSES.md`): every
 * font package the Dockerfile's runtime stage installs has a licence row in LICENSES.md, every package recorded
 * there is one the image installs, the bundled table records exactly the packages `BUNDLED_FACES` registers, and a
 * package recorded as installed but not served bundles no face. It never says which packages those are: it keeps
 * the three records in step, so a font package added to the image without its licence recorded fails here. It
 * also checks that a dpkg rule the runtime stage writes (the one that leaves out the Serif CJK collections) is
 * removed in the same `RUN`, so the published image keeps none.
 *
 * The fonts kept in the repository (`apps/hub/assets/match-fonts`): each file is the one its source published
 * (SHA-256), has its licence beside it and a line in LICENSES.md and the NOTICE, and the build takes it along.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FONT_MATCHES } from '@ordo/domain';
import { BUNDLED_FACES } from '../src/fonts/bundled.ts';
import { INCLUDED_FILES, includedFontsDir } from '../src/fonts/included.ts';
import { readFontFace } from '../src/fonts/sfnt.ts';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

/** A Debian font package name (`fonts-…`). */
const FONT_PACKAGE = /^fonts-[a-z0-9][a-z0-9.+-]*$/;

/**
 * The commands of each `RUN` of the Dockerfile's runtime stage: the stage's instructions with comment lines dropped
 * and continued lines joined, each `RUN` split at `&&` and `;`.
 */
function runtimeRuns(dockerfile: string): string[][] {
  const at = dockerfile.search(/^FROM\s+\S+\s+AS\s+runtime\s*$/im);
  expect(at, 'the Dockerfile has a runtime stage').toBeGreaterThanOrEqual(0);
  const text = dockerfile
    .slice(at)
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n')
    .replace(/\\\n/g, ' ');
  return text
    .split('\n')
    .filter((line) => /^\s*RUN\s/i.test(line))
    .map((line) =>
      line
        .replace(/^\s*RUN\s+/i, '')
        .split(/&&|;/)
        .map((c) => c.trim()),
    );
}

/** The font packages the runtime stage asks apt-get to install: the `fonts-*` words of every `apt-get install`. */
function imageFontPackages(dockerfile: string): string[] {
  const found = new Set<string>();
  for (const run of runtimeRuns(dockerfile))
    for (const command of run) {
      const words = command.split(/\s+/);
      const install = words.findIndex((w, i) => w === 'install' && words[i - 1] === 'apt-get');
      if (install < 0) continue;
      for (const w of words.slice(install + 1)) if (FONT_PACKAGE.test(w)) found.add(w);
    }
  return [...found].sort();
}

/**
 * The dpkg rule files (`/etc/dpkg/dpkg.cfg.d/…`) a runtime `RUN` writes with `>` or `>>` and does not `rm` in a later
 * command of the same `RUN`: rules the published image would keep.
 */
function dpkgRulesKept(dockerfile: string): string[] {
  const kept: string[] = [];
  for (const run of runtimeRuns(dockerfile))
    run.forEach((command, i) => {
      const file = /(?:^|\s)>>?\s*(\/etc\/dpkg\/dpkg\.cfg\.d\/\S+)/.exec(command)?.[1];
      if (!file) return;
      const removed = run
        .slice(i + 1)
        .some((later) => /^rm\s/.test(later) && later.split(/\s+/).slice(1).includes(file));
      if (!removed) kept.push(file);
    });
  return kept;
}

/**
 * The commands of a runtime `RUN` that delete anything under `/usr/share/doc`: `rm`, and `find` with `-delete` or
 * `-exec rm`. The folder holds each package's copyright file, which the image keeps (OQ-FU2: the notices of
 * every package it ships, as Debian ships them).
 */
function docDeletions(dockerfile: string): string[] {
  return runtimeRuns(dockerfile)
    .flat()
    .filter(
      (c) =>
        c.includes('/usr/share/doc') &&
        (/^rm\s/.test(c) || (/^find\s/.test(c) && /(\s-delete\b|-exec\s+rm\b)/.test(c))),
    );
}

/**
 * Whether a deletion under `/usr/share/doc` leaves every copyright file: it removes the files that are not named
 * `copyright` (`find … -type f ! -name copyright …`) or empty folders (`find … -type d -empty -delete`), and
 * nothing else. A `rm` of a folder or a glob, or a `find` that removes whole folders, does not.
 */
function sparesNotices(command: string): boolean {
  if (!/^find\s/.test(command)) return false;
  const deletes = /\s-delete\b/.test(command);
  const files =
    /-type\s+f\b/.test(command) &&
    /!\s+-name\s+'?copyright'?(\s|$)/.test(command) &&
    (deletes || /-exec\s+rm\b/.test(command));
  const emptyFolders = /-type\s+d\b/.test(command) && /-empty\b/.test(command) && deletes;
  return files || emptyFolders;
}

/** Each licence table of LICENSES.md: the heading it sits under and the package (first word) of each row. */
function licenceTables(md: string): { heading: string; packages: string[] }[] {
  const tables: { heading: string; packages: string[] }[] = [];
  let heading = '';
  let column = -1;
  for (const line of md.split('\n')) {
    if (line.startsWith('#')) {
      heading = line.replace(/^#+\s*/, '');
      column = -1;
      continue;
    }
    if (!line.startsWith('|')) {
      column = -1;
      continue;
    }
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (column < 0) {
      column = cells.findIndex((c) => c.startsWith('Package'));
      if (column >= 0) tables.push({ heading, packages: [] });
      continue;
    }
    if (cells.every((c) => /^-+$/.test(c))) continue;
    tables.at(-1)?.packages.push(cells[column]?.split(/\s+/)[0] ?? '');
  }
  return tables;
}

const unique = (xs: readonly string[]) => [...new Set(xs)].sort();

describe("the image's fonts and their licences (fonts/LICENSES.md)", () => {
  const installed = imageFontPackages(read('Dockerfile'));
  const tables = licenceTables(read('apps/hub/src/fonts/LICENSES.md'));
  const bundledTable = tables.filter((t) => /^Bundled fonts/i.test(t.heading));
  const otherTables = tables.filter((t) => !/^Bundled fonts/i.test(t.heading));
  const recorded = unique(tables.flatMap((t) => t.packages));
  const bundledPackages = unique(BUNDLED_FACES.map((f) => f.pkg));

  it('reads the records it compares', () => {
    expect(installed.length).toBeGreaterThan(0);
    expect(bundledTable).toHaveLength(1);
    for (const p of recorded) expect(p).toMatch(FONT_PACKAGE);
  });

  it('records the licence of every font package the image installs', () => {
    expect(installed.filter((p) => !recorded.includes(p))).toEqual([]);
  });

  it('records no package the image does not install', () => {
    expect(recorded.filter((p) => !installed.includes(p))).toEqual([]);
  });

  it("takes every bundled face from a package the image installs, and lists those packages' licences as bundled", () => {
    expect(bundledPackages.filter((p) => !installed.includes(p))).toEqual([]);
    expect(unique(bundledTable[0]?.packages ?? [])).toEqual(bundledPackages);
  });

  it('bundles no face from a package recorded as installed but not served', () => {
    const notServed = unique(otherTables.flatMap((t) => t.packages));
    expect(notServed.filter((p) => bundledPackages.includes(p))).toEqual([]);
  });
});

describe('the fonts kept in the repository (apps/hub/assets/match-fonts)', () => {
  /** Of the files as published: Debian fonts-texgyre 20180621-6, fonts-bebas-neue 3.0-2, Selawik 1.01. */
  const PINNED = {
    'bebas-neue-book/BebasNeue-Book.otf': 'dde93254bbf2c81d56fcabb26c9ba1c260f82daf914f2dfc985bea6ed23d2c42',
    'selawik/Selawik-LICENSE.txt': '77b7c2506d4efb22e09c8ccf10159f4956eab3ef7c007fef95de136bcf45300c',
    'selawik/selawk.ttf': 'e9d98518d8ac2817782a9a382430463a2e0793ea68350b695bb727d9a830ee1c',
    'selawik/selawksb.ttf': '0a9e9d0549a10f24bef9b3a29e06fe6e0b5c21e7a784c503b048a307841a7783',
    'tex-gyre-adventor/GUST-FONT-LICENSE.txt':
      '2bd69affc3da00715116f713f57eab9707e96daf3562ad0215987b15b9c16f73',
    'tex-gyre-adventor/MANIFEST-TeX-Gyre-Adventor.txt':
      '22ed76ceb3942e4e19b7c4ef30673d0fc17d44f9e3174347f4951cd52a4b30ce',
    'tex-gyre-adventor/README-TeX-Gyre-Adventor.txt':
      '6282254204678377471c1ff8cb56784a433c00fbe172f86f5379c7c08a1dc211',
    'tex-gyre-adventor/texgyreadventor-bold.otf':
      'e373ae29c808c6d9149e3add46564f9acdb6ebfcd0ee311f6a55560226994720',
    'tex-gyre-adventor/texgyreadventor-regular.otf':
      'ee265c1c9728be9491c7f0d7fcdcb2f97bc35040a6dc1f9815265cee333e155b',
  };
  const dir = includedFontsDir();
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(dir.length + 1))
    .sort();

  it('are the published files, byte for byte, and nothing else but the notices', () => {
    const own = ['NOTICE.md', 'bebas-neue-book/BebasNeue-LICENSE.txt'];
    expect(files).toEqual([...own, ...Object.keys(PINNED)].sort());
    for (const [file, sha] of Object.entries(PINNED))
      expect(
        createHash('sha256')
          .update(readFileSync(join(dir, file)))
          .digest('hex'),
        file,
      ).toBe(sha);
  });

  it('are exactly the faces the table of matches takes from ordo, each the face it says', () => {
    const faces = Object.values(FONT_MATCHES)
      .flat()
      .filter((f) => f.included);
    expect(unique(faces.map((f) => `${f.family} ${f.faceWeight}`))).toEqual(
      unique(Object.keys(INCLUDED_FILES)),
    );
    expect(unique(Object.values(INCLUDED_FILES))).toEqual(files.filter((f) => /\.(ttf|otf)$/.test(f)));
    for (const [name, file] of Object.entries(INCLUDED_FILES)) {
      const face = readFontFace(readFileSync(join(dir, file)));
      // Bebas Neue Book calls itself family "Bebas Neue", subfamily "Book"
      const family = name.startsWith('Bebas') ? 'Bebas Neue' : name.replace(/ \d+$/, '');
      expect(face, file).toMatchObject({ family, weight: Number(name.split(' ').at(-1)), style: 'normal' });
    }
  });

  it('each has its licence with the copyright line beside it, and a line in LICENSES.md and the NOTICE', () => {
    const licences = read('apps/hub/src/fonts/LICENSES.md');
    const notice = read('apps/hub/assets/match-fonts/NOTICE.md');
    for (const file of Object.values(INCLUDED_FILES)) {
      expect(
        files.some((f) => dirname(f) === dirname(file) && /LICENSE\.txt$/.test(f)),
        file,
      ).toBe(true);
      expect(licences).toContain(`\`${file}\``);
      expect(notice).toContain(`\`${file.split('/')[1]}\``);
    }
    const text = (f: string) => readFileSync(join(dir, f), 'utf8');
    expect(text('bebas-neue-book/BebasNeue-LICENSE.txt')).toMatch(
      /^Copyright \(c\) 2010 by Ryoichi Tsunekawa[\s\S]*SIL OPEN FONT LICENSE Version 1\.1/,
    );
    expect(text('selawik/Selawik-LICENSE.txt')).toMatch(
      /^Copyright 2015, Microsoft.* Reserved Font Name Selawik/,
    );
    // The LPPL: a part of the work says so, and where the whole of it is.
    expect(notice).toContain('This is not the complete work');
    expect(notice).toContain('https://www.gust.org.pl/projects/e-foundry/tex-gyre');
  });

  it("the hub's build puts them next to the bundle, which the image and the demo's VM take whole", () => {
    expect(read('apps/hub/build.mjs')).toContain(
      "cpSync(join(here, 'assets/match-fonts'), join(here, 'dist/match-fonts'), { recursive: true })",
    );
    expect(read('Dockerfile')).toContain('/src/apps/hub/dist /app/apps/hub/dist');
    expect(read('apps/demo/scripts/build-vm.ts')).toContain("cpSync(dist, join(app, 'apps', name, 'dist')");
    expect(read('.github/workflows/docker-pr.yml')).toContain(
      'docker exec ordo-smoke node /tmp/match-fonts.mjs',
    );
  });
});

describe("the image's dpkg rules (Dockerfile)", () => {
  it('finds a dpkg rule a RUN writes and keeps, and one it removes', () => {
    const stage = (run: string) => `FROM debian AS build\nFROM debian AS runtime\n${run}\n`;
    const write =
      "RUN echo 'path-exclude=/usr/share/x/*' > /etc/dpkg/dpkg.cfg.d/x \\\n && apt-get install -y y";
    expect(dpkgRulesKept(stage(write))).toEqual(['/etc/dpkg/dpkg.cfg.d/x']);
    expect(dpkgRulesKept(stage(`${write} \\\n && rm /etc/dpkg/dpkg.cfg.d/x`))).toEqual([]);
  });

  it('removes every dpkg rule the runtime stage writes in the same RUN, so the published image keeps none', () => {
    expect(dpkgRulesKept(read('Dockerfile'))).toEqual([]);
  });
});

describe("the image's licence notices (Dockerfile)", () => {
  const stage = (run: string) => `FROM debian AS build\nFROM debian AS runtime\n${run}\n`;

  it('tells a deletion that takes a notice with it from one that leaves every copyright file', () => {
    const verdict = (command: string) => docDeletions(stage(`RUN ${command}`)).map(sparesNotices);
    // The command the image had: it removed whole folders, each with its copyright file.
    expect(
      verdict("find /usr/share/doc -mindepth 1 -maxdepth 1 ! -name 'fonts-*' -exec rm -rf {} +"),
    ).toEqual([false]);
    expect(verdict('rm -rf /usr/share/doc/*')).toEqual([false]);
    expect(
      verdict('find /usr/share/doc -mindepth 1 -maxdepth 1 ! -name copyright -exec rm -rf {} +'),
    ).toEqual([false]);
    expect(verdict('find /usr/share/doc -type d -empty -exec rm -rf {} +')).toEqual([false]);
    // What it may do: remove the files that are not the notice, then the folders left empty.
    expect(verdict('find /usr/share/doc -mindepth 2 -type f ! -name copyright -delete')).toEqual([true]);
    expect(verdict("find /usr/share/doc -type f ! -name 'copyright' -exec rm -f {} +")).toEqual([true]);
    expect(verdict('find /usr/share/doc -mindepth 1 -type d -empty -delete')).toEqual([true]);
    // Not under /usr/share/doc: not this check's business.
    expect(docDeletions(stage('RUN rm -rf /var/lib/apt/lists/* /usr/share/man/*'))).toEqual([]);
  });

  it("the runtime stage deletes no package's copyright file", () => {
    expect(docDeletions(read('Dockerfile')).filter((c) => !sparesNotices(c))).toEqual([]);
  });
});
