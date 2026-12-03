#!/usr/bin/env node
// B1 mutation runner (docs/design/29-b1/rebuild-plan.md sections 2 and 6): a mutation is a committed patch,
// tools/mutations/<id>.patch, that breaks one guarded behaviour; the tests that guard it must go red.
//
//   pnpm mutate <id> -- <command...>   apply, run the command, revert; exit 0 only if the command FAILED (red)
//   pnpm mutate <id>                   apply and leave applied (look around; revert with --revert)
//   pnpm mutate <id> --revert          revert an applied mutation
//   pnpm mutate --list                 list the mutations and the first line of each one's description
//
// A patch's leading lines up to the first "diff --git" are its description: what it breaks and which test goes red.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'tools', 'mutations');

function git(args) {
  return spawnSync('git', args, { cwd: ROOT, stdio: 'inherit' }).status === 0;
}

const argv = process.argv.slice(2);
if (argv[0] === '--list') {
  for (const f of readdirSync(DIR)
    .filter((f) => f.endsWith('.patch'))
    .sort()) {
    const first = readFileSync(join(DIR, f), 'utf8').split('\n')[0];
    console.log(`${f.replace(/\.patch$/, '')}\t${first}`);
  }
  process.exit(0);
}
const id = argv[0];
if (!id || !/^[\w.-]+$/.test(id)) {
  console.error('usage: pnpm mutate <id> [--revert | -- <command...>] | --list');
  process.exit(2);
}
const patch = join(DIR, `${id}.patch`);
if (argv[1] === '--revert') process.exit(git(['apply', '-R', patch]) ? 0 : 1);
if (!git(['apply', patch])) {
  console.error(`mutation ${id}: the patch does not apply (stale against the code?)`);
  process.exit(2);
}
const dash = argv.indexOf('--');
if (dash < 0) {
  console.log(`mutation ${id} applied; revert with: pnpm mutate ${id} --revert`);
  process.exit(0);
}
const [cmd, ...rest] = argv.slice(dash + 1);
let status = 1;
try {
  status = spawnSync(cmd, rest, { cwd: ROOT, stdio: 'inherit', shell: false }).status ?? 1;
} finally {
  if (!git(['apply', '-R', patch])) {
    console.error(`mutation ${id}: could NOT be reverted; the working tree is mutated`);
    process.exit(3);
  }
}
if (status === 0) {
  console.error(`mutation ${id} stayed GREEN: the guarding test did not catch it`);
  process.exit(1);
}
console.log(`mutation ${id}: red as expected (exit ${status}), reverted`);
process.exit(0);
