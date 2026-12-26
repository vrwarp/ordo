#!/usr/bin/env node
/**
 * What the machine has left while a command runs: `node tools/ci-resources.mjs [--every s] [--guard MB] -- cmd args…`.
 * One line every few seconds (default 5) with the memory available, swap, disk of / and /dev/shm, load, the number of
 * Chromium renderers and the largest processes by resident memory. A renderer count that only rises is a spec that
 * leaves its browser contexts open (e2e/contexts.ts). It goes to the job's own log on purpose: a hosted runner that is
 * lost uploads no artifact, and the log's last lines are all that stays. The command's exit code is kept.
 * --own: list only the command's own processes.
 * --guard MB: end the command (exit 99) when less memory than that is available, for a reproduction on one's own machine.
 */
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, statfsSync } from 'node:fs';
import { loadavg } from 'node:os';

const argv = process.argv.slice(2);
const cut = argv.indexOf('--');
const opts = cut < 0 ? [] : argv.slice(0, cut);
const cmd = argv.slice(cut + 1);
const opt = (name, dflt) => (opts.includes(name) ? Number(opts[opts.indexOf(name) + 1]) : dflt);
const every = opt('--every', 5);
const guard = opt('--guard', 0);
if (cut < 0 || !cmd.length || !(every > 0) || !(guard >= 0)) {
  console.error('usage: ci-resources.mjs [--every s] [--guard MB] -- command args…');
  process.exit(2);
}

const read = (p) => {
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return ''; // the process ended, or not Linux
  }
};
const kb = (text, key) => Number(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(text)?.[1] ?? 0);
const used = (p) => {
  try {
    const s = statfsSync(p);
    return `${Math.round(((s.blocks - s.bfree) * s.bsize) / 2 ** 20)}/${Math.round((s.bavail * s.bsize) / 2 ** 20)}`;
  } catch {
    return '-';
  }
};

/** Our own command's processes only (--own), so two measured runs on one machine do not list each other's. */
const own = opts.includes('--own');
function descends(pid) {
  for (let p = pid; p > 1; p = Number(read(`/proc/${p}/stat`).split(') ').pop().split(' ')[1] || 0))
    if (p === child.pid) return true;
  return false;
}

function largest(n) {
  const rows = [];
  let renderers = 0;
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    const type = /--type=([\w-]+)/.exec(read(`/proc/${pid}/cmdline`))?.[1];
    const mb = Math.round(kb(read(`/proc/${pid}/status`), 'VmRSS') / 1024);
    if (mb < 50 || (own && !descends(Number(pid)))) continue;
    if (type === 'renderer') renderers++;
    const name = read(`/proc/${pid}/comm`).trim();
    const ticks = read(`/proc/${pid}/stat`).split(') ').pop().split(' ');
    const cpu = Math.round((Number(ticks[11]) + Number(ticks[12])) / 100);
    rows.push({ mb, text: `${type ? `chrome:${type}` : name}[${pid}] ${mb}MB ${cpu}s` });
  }
  const top = rows.sort((a, b) => b.mb - a.mb).slice(0, n);
  return `${renderers} renderers | ${top.map((r) => r.text).join(', ')}`;
}

function sample() {
  const m = read('/proc/meminfo');
  const mb = (k) => Math.round(kb(m, k) / 1024);
  const avail = mb('MemAvailable');
  console.log(
    `[resources ${new Date().toISOString().slice(11, 19)}] avail ${avail}MB of ${mb('MemTotal')} swap ${mb('SwapTotal') - mb('SwapFree')}MB` +
      ` shmem ${mb('Shmem')}MB | used/free MB: / ${used('/')} /tmp ${used('/tmp')} /dev/shm ${used('/dev/shm')}` +
      ` | load ${loadavg()[0].toFixed(1)} | ${largest(5)}`,
  );
  return avail;
}

const child = spawn(cmd[0], cmd.slice(1), { stdio: 'inherit', detached: guard > 0 });
let guarded = false;
const timer = setInterval(() => {
  const avail = sample();
  if (guard && avail < guard && !guarded) {
    guarded = true;
    console.log(`[resources] guard: under ${guard} MB available, the command is stopped`);
    process.kill(-child.pid, 'SIGKILL');
  }
}, every * 1000);
for (const s of ['SIGINT', 'SIGTERM'])
  process.on(s, () => (guard ? process.kill(-child.pid, s) : child.kill(s)));
child.on('error', (e) => {
  console.error(e.message);
  process.exit(127);
});
child.on('exit', (code) => {
  clearInterval(timer);
  sample();
  process.exit(guarded ? 99 : (code ?? 1));
});
