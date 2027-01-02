// Writes THIRD-PARTY-NOTICES.md: the licences of the third-party software that ordo's builds carry (the hub's image,
// the apps it serves, the GitHub Pages demo). The bundles are built without legal comments, so this file is where
// those notices travel with them: the Dockerfile and apps/demo/build.mjs copy it.
//
//   node tools/third-party-notices.mjs            write the file (after `pnpm install`)
//   node tools/third-party-notices.mjs --check    fail when it is not what would be written (CI)
//
// npm packages: the production dependencies of SHIPPED, and DEV_SHIPPED: development dependencies whose files are
// built into or copied next to a bundle. What is not an npm package is in VENDORED; add a row with the files.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(repo, 'THIRD-PARTY-NOTICES.md');
const SHIPPED = ['./apps/*', './packages/*', './tools/ipad-test'];
/** [the workspace folder that has it, the package]. */
const DEV_SHIPPED = [
  ['apps/hub', 'harfbuzzjs'],
  ['apps/demo', '@xterm/xterm'],
  ['apps/demo', '@xterm/addon-fit'],
];
/** One platform's binary of a package that is listed itself: which ones are installed depends on the machine. */
const PLATFORM = /-(linux|darwin|win32|android|freebsd|wasm32)(-|$)/;

const read = (p) => readFileSync(join(repo, p), 'utf8').replace(/\r\n/g, '\n').trim();
const fence = (text) => `\`\`\`\`text\n${text}\n\`\`\`\``;
const LICENCE_FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i;

function packages() {
  const filters = SHIPPED.flatMap((f) => ['--filter', f]);
  const json = execFileSync('pnpm', ['-r', ...filters, 'licenses', 'list', '--prod', '--json'], {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const dirs = Object.values(JSON.parse(json)).flatMap((list) => list.flatMap((p) => p.paths));
  for (const [from, name] of DEV_SHIPPED) {
    // Not through `exports`, which may hide package.json.
    const find = createRequire(join(repo, from, 'package.json')).resolve.paths(name);
    const dir = find.map((d) => join(d, name)).find((d) => existsSync(join(d, 'package.json')));
    if (!dir) throw new Error(`${name} is not installed in ${from}: run pnpm install`);
    dirs.push(dir);
  }
  const byId = new Map();
  for (const dir of dirs) {
    const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (p.name.startsWith('@ordo/') || PLATFORM.test(p.name)) continue;
    const texts = readdirSync(dir)
      .filter((f) => LICENCE_FILE.test(f))
      .sort()
      .map((f) => readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim());
    byId.set(`${p.name} ${p.version}`, { ...p, texts });
  }
  return [...byId].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([id, p]) => ({ id, ...p }));
}

const person = (a) => (typeof a === 'string' ? a : (a?.name ?? '')).replace(/\s*[<(].*$/, '');
const source = (p) => {
  const r = typeof p.repository === 'string' ? p.repository : p.repository?.url;
  const url = (r ?? p.homepage ?? `https://www.npmjs.com/package/${p.name}`)
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^ssh:\/\/git@|^git@github\.com:/, (m) =>
      m.startsWith('ssh') ? 'https://' : 'https://github.com/',
    )
    .replace(/^github:/, 'https://github.com/')
    .replace(/\.git$/, '');
  return /^[\w.-]+\/[\w.-]+$/.test(url) ? `https://github.com/${url}` : url;
};
/** MIT's own text for a package that says MIT and ships no license file: its terms ask for the text. */
const MIT = read('packages/importers/proto/LICENSE').replace(/^[\s\S]*?(?=Permission is hereby)/, '');
/** A package that ships no license file, and the one of the same repository whose file is its license. */
const SAME_LICENCE = { '@lit-labs/ssr-dom-shim': 'lit' };
const bare = (p) => {
  if (licenceOf(p) !== 'MIT')
    throw new Error(`${p.name} (${licenceOf(p)}) has no license file: say here what to print`);
  return `(No license file in the package; its package.json says MIT.)\n\nCopyright (c) ${person(p.author) || `the ${p.name} authors`}\n\n${MIT}`;
};
const licenceOf = (p) => (typeof p.license === 'string' ? p.license : (p.license?.type ?? 'see its text'));

const VENDORED = `### Apache POI 5.2.5: preset shape definitions

\`third_party/poi-presets\`, compiled into \`packages/renderer/src/geom/presets.gen.ts\`. Apache License 2.0 (the text is
in ordo's \`LICENSE\`); two definitions are corrected when they are compiled (\`third_party/poi-presets/README.md\`).
POI's own NOTICE:

${fence(read('third_party/poi-presets/NOTICE'))}

### docx4j 11.4.11: preset text warp definitions

\`third_party/ooxml-textwarps\`, compiled into \`packages/renderer/src/geom/textwarps.gen.ts\`. Apache License 2.0 (the
text is in ordo's \`LICENSE\`). docx4j ships no NOTICE.

### LibreOffice core: table styles and line end markers

\`packages/pptx-scene/src/tablestyles.ts\` and \`packages/renderer/src/geom/markers.ts\` are ports of LibreOffice code and
stay under the Mozilla Public License 2.0 (<https://mozilla.org/MPL/2.0/>), not ordo's license. Their source is those
two files, at <https://github.com/vrwarp/ordo>; each names the LibreOffice file and revision it comes from.

### ProPresenter7-Proto: ProPresenter 7 file schema

\`packages/importers/proto\`, from <https://github.com/greyshirtguy/ProPresenter7-Proto>.

${fence(read('packages/importers/proto/LICENSE'))}

### Fonts, emoji, and Bible text

These files keep their own licenses, which are beside them in the repository and next to the hub's bundle in its image:

- TeX Gyre Adventor (GUST Font License), Selawik and Bebas Neue Book (SIL Open Font License 1.1):
  \`apps/hub/assets/match-fonts\`, with \`NOTICE.md\`.
- Twemoji font (SIL Open Font License 1.1); its pictures are Twemoji, copyright Twitter, Inc. and other contributors,
  CC BY 4.0: \`apps/hub/assets/emoji\`, with \`NOTICE.md\` and \`LICENSE.md\`.
- World English Bible, Protestant edition (public domain): \`apps/hub/assets/bible\`, with \`NOTICE.md\`.

### HarfBuzz

The WebAssembly of \`harfbuzzjs\` (below) is built from HarfBuzz, <https://github.com/harfbuzz/harfbuzz>.

${fence(read('third_party/harfbuzz/COPYING'))}

### all-MiniLM-L6-v2

The sentence encoder inside \`@ternlight/base\` (below) is distilled from
<https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2>, Apache License 2.0.

### In the hub's image and the demo's virtual machine

The image also holds Debian packages (Node.js, ffmpeg, LibreOffice, Chromium, poppler, fonts), programs of their own
under their own licenses, the GNU GPL among them; each one's terms are in \`/usr/share/doc/<package>/copyright\` there, and
Debian publishes their source. The demo's virtual machine runs Linux, Alpine packages and an ffmpeg built by
\`apps/demo/scripts/build-ffmpeg.sh\`: see \`vm/unkernel/LICENSE\` and \`vm/unkernel/THIRD-PARTY.md\` on the demo site, and
\`/usr/share/licenses/ordo-ffmpeg/SOURCES\` in the machine.`;

function render() {
  const list = packages();
  // Packages with the same text share it.
  const groups = new Map();
  for (const p of list) {
    const texts = p.texts.length ? p.texts : (list.find((q) => q.name === SAME_LICENCE[p.name])?.texts ?? []);
    const text = texts.length ? texts.join('\n\n----\n\n') : bare(p);
    const g = groups.get(text) ?? [];
    g.push(p);
    groups.set(text, g);
  }
  const npm = [...groups]
    .map(
      ([text, ps]) =>
        `${ps.map((p) => `- **${p.id}** (${licenceOf(p)}): <${source(p)}>`).join('\n')}\n\n${fence(text)}`,
    )
    .join('\n\n');
  return `# Third-party notices

ordo is licensed under the Apache License 2.0 (\`LICENSE\`). It includes the third-party software below, each under its
own license. Written by \`tools/third-party-notices.mjs\`; do not edit by hand.

## Included in the source

${VENDORED}

## npm packages

${npm}
`;
}

const text = render();
if (process.argv.includes('--check')) {
  if (!existsSync(OUT) || readFileSync(OUT, 'utf8') !== text) {
    console.error(
      'THIRD-PARTY-NOTICES.md is out of date: run `node tools/third-party-notices.mjs` and commit it.',
    );
    process.exit(1);
  }
  console.log('THIRD-PARTY-NOTICES.md is up to date');
} else {
  writeFileSync(OUT, text);
  console.log(`wrote ${OUT}`);
}
