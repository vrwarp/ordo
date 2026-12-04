#!/usr/bin/env node
// B1 CI checks on a Playwright JSON report (guidance 76; design/23 "CI"):
//
//   node tools/arms-ran.mjs <list.txt> <report.json>
//     every test the `--list` output counted ran exactly once and passed: a skipped arm (no LibreOffice, no WebGPU)
//     is not a passed arm, a flaky one (passed on a retry) is not either, and fewer reported than listed fails.
//   node tools/arms-ran.mjs --no-flaky <report.json> <file substring>
//     no test of a file whose path contains the substring passed only on its retry (the shards run at retries 1).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Every test row of a Playwright JSON report: its title path, final status and number of runs. */
export function rows(report) {
  const out = [];
  const walk = (s, parent) => {
    const path = s.title ? [...parent, s.title] : parent;
    for (const x of s.specs ?? [])
      for (const t of x.tests ?? [])
        out.push({
          file: x.file ?? '',
          title: [...path, x.title].join(' > '),
          status: t.status,
          runs: (t.results ?? []).length,
        });
    for (const c of s.suites ?? []) walk(c, path);
  };
  for (const s of report.suites ?? []) walk(s, []);
  return out;
}

/** Errors of "every listed test ran once and passed" (empty: ok). */
export function judge(listText, report) {
  const listed = Number(/^Total: (\d+) tests?/m.exec(listText)?.[1] ?? 0);
  const all = rows(report);
  const errors = [];
  if (listed === 0) errors.push('no test was listed');
  if (all.length !== listed) errors.push(`listed ${listed}, reported ${all.length}`);
  for (const r of all)
    if (r.status !== 'expected' || r.runs !== 1) errors.push(`${r.status} (${r.runs} runs): ${r.title}`);
  return errors;
}

/** Errors of "no test of these files passed only on its retry". */
export function noFlaky(report, fileSubstring) {
  return rows(report)
    .filter((r) => r.file.includes(fileSubstring) && r.status === 'flaky')
    .map((r) => `passed only on its retry: ${r.file} > ${r.title}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const errors =
    a[0] === '--no-flaky'
      ? noFlaky(JSON.parse(readFileSync(a[1], 'utf8')), a[2] ?? '')
      : judge(readFileSync(a[0], 'utf8'), JSON.parse(readFileSync(a[1], 'utf8')));
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log(
    a[0] === '--no-flaky'
      ? 'no picture test passed only on its retry'
      : 'every listed arm ran once and passed',
  );
}
