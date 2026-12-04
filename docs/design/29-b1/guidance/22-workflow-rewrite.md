# 22. Rewritten control flow for the round-2 workflow script (advisor, read-only)

Written 2026-12-04 about 00:52Z. Read: the stopped script (94 lines), guidance 5 (items 1, 6, 7), 20, headings of 7,
16, 19, the journal, the two dirty worktrees, ci.yml/nightly.yml triggers. Nothing was run. Snippets are plain JS
for the Workflow tool and are NOT syntax-checked by execution: read them once before launching.

## Facts that shape the rewrite

- Journal of wf_67e34490-65d has two `started` lines and ZERO `result` lines. Nothing is cached, so the whole
  script, COMMON included, can be rewritten at no cost. Start a fresh run; `resumeFromRunId` of the old run buys nothing.
- Branch head is now b7c1515 (docs-only commits over 38ee080). Main is still 4c712d2 = merge base.
- Dirty worktrees from the stopped run, nothing unpushed: /home/user/wt/C1 has `apps/output/src/picture-contract.ts`
  modified; /home/user/wt/AB2 has `canvas2d.ts`, `canvas2d.sprites.test.ts`, `prerender-version.test.ts` modified
  (item 3, the composite scale and digest re-record, half done). BEFORE relaunch the orchestrator saves both:
  `git -C /home/user/wt/<s> diff > <scratchpad>/b1r/restart/<s>.diff`, then `git stash push -u -m restart-<s>`.
  The new prompts name those diff files (see RESUME below). C1's diff is input to the contract freeze.
- Resume is by "longest unchanged prefix of agent() calls", keyed by prompt. Two consequences used below:
  (1) prompts must not embed earlier results (a re-run step with a slightly different answer would invalidate
  everything after it): pass FILE PATHS, which are constant; (2) a retry or continuation must have a different
  prompt (attempt number in it) so it is a new call and the earlier calls stay cached.
- The script has no file or git access. Every check on the repo is a small agent call (`sweep` below).
- ci.yml runs on every `pull_request` push with `cancel-in-progress`; nightly.yml's `pull_request.paths` filter is
  judged on the whole PR diff, so once the PR exists EVERY push (docs-only too) restarts both nightly jobs. This
  conflicts with "push the gate ledger every 10 runs" (guidance 20 item 1). Resolution in section 7 below.
- The script names a model in `OPTS` and in the trailer inside COMMON. Guidance 20 already flagged that the trailer
  differs from the session's attribution reminder. In the snippets I leave `model` out (agents inherit the session
  model); keep or drop your own setting, and take the trailer from the session reminder.

## Ranked changes

1. Contract freeze as its own step before C1 and AB2 (new).
2. `step()` wrapper: null retry, open-item continuation, sweep at the head, stop on red (replaces `T` + `note`).
3. Asks carry `blocking`; blocking asks stop at the next phase boundary, others ride to the end.
4. Results travel by file path; the script logs counts in and out; `S()` is deleted.
5. Verify rule by severity with a third verdict `unable`; refuted list goes to the critic.
6. Fix loop re-checks every fixed lens, twice at most; blockers left = stop before the gate.
7. Gate: one call per tier group, structured schema, ledger, epochs; no prose matching.
8. Draft PR right after Integrate; bump and tiers 1-3 at the very end.
9. Split points: the script returns `{stopped, at, why}` at six places; the orchestrator relaunches with
   `resumeFromRunId` and the finished prefix returns from cache.

## New control flow (overview)

```
Freeze     contract-freeze (1 agent)                          -> sweep
Round2     C1 chain  ||  AB2 chain  (each: run, retry on null, continue on open items)   -> sweep
           STOP if a chain is dead, has blocking open items, the sweep is red, or a blocking ask exists
Join       C1-int chain -> sweep -> STOP checks;  E-arms chain -> sweep -> STOP checks
Integrate  Integrate chain -> sweep -> STOP checks;  PR-draft (1 agent, small)
Review     5 lenses (pipeline: review -> verify by severity) -> collate -> critic (gets confirmed + refuted + ledger)
Fix        Fix -> recheck all fixed lenses -> Fix2 -> recheck2 ; blockers left = STOP ; CI-read (draft PR results)
Gate       PreGate (merge main if moved, T0 timing, budget) ; epochs 1..3 of tier groups [1-3][4][5][6][7-8]
Release    Bump (last commit) -> tiers 1-3 at that head -> PR body -> return readyToMark
```

## 1. Schemas and helpers (replace lines 9-23 of the old script)

```js
const ASK = {
  type: 'object',
  properties: {
    q: { type: 'string' },
    blocking: { type: 'boolean' },
    evidence: { type: 'string' },
    options: { type: 'string' },
    recommend: { type: 'string' },
  },
  required: ['q', 'blocking', 'evidence', 'options', 'recommend'],
};
const OPEN = {
  type: 'object',
  properties: {
    item: { type: 'string' },
    kind: { type: 'string', enum: ['plan-item', 'followup'] },
    blocksNext: { type: 'boolean' },
    why: { type: 'string' },
  },
  required: ['item', 'kind', 'blocksNext', 'why'],
};
const STEP = {
  type: 'object',
  properties: {
    head: { type: 'string' },
    commits: { type: 'array', items: { type: 'string' } },
    notesPath: { type: 'string' },
    summary: { type: 'string' },
    openItems: { type: 'array', items: OPEN },
    asks: { type: 'array', items: ASK },
  },
  required: ['head', 'commits', 'notesPath', 'summary', 'openItems', 'asks'],
};
const SWEEP = {
  type: 'object',
  properties: {
    head: { type: 'string' },
    typecheck: { type: 'boolean' },
    lint: { type: 'boolean' },
    unit: { type: 'boolean' },
    notesOnOrigin: { type: 'boolean' },
    dirtyWorktrees: { type: 'array', items: { type: 'string' } },
    detail: { type: 'string' },
  },
  required: ['head', 'typecheck', 'lint', 'unit', 'notesOnOrigin', 'dirtyWorktrees', 'detail'],
};
const OPTS = (label, phase, schema, effort) => ({
  label,
  phase,
  effort: effort || 'medium',
  schema: schema || STEP,
});

const asks = []; // { step, q, blocking, ... }
const ledger = []; // open items carried forward: { step, item, kind, blocksNext }
const done = {}; // step name -> { head, notesPath, summary } (small, for the final return)
const stop = (at, why, extra) => {
  log(`STOP at ${at}: ${why}`);
  return { stopped: true, at, why, asks, ledger, done, ...(extra || {}) };
};
const blockingAsks = () => asks.filter((a) => a.blocking);

// One step = first attempt, one retry if the agent died, up to two continuations while plan items stay open.
// Every attempt has a different prompt, so each is its own cached call on resume.
async function step(name, task, phase, maxCont) {
  let r = null,
    attempt = 0,
    cont = 0;
  const prompt = (extra) => `${COMMON}\n\nYOUR STEP: ${name}.\n${task}\n${extra}`;
  while (true) {
    attempt++;
    const extra =
      attempt === 1
        ? RESUME(name)
        : `THIS IS ATTEMPT ${attempt}. An earlier agent on this step ${r ? 'returned with plan items open' : 'ended without a result'}. Do not start over: read docs/design/29-b1/notes/${name}.md on origin/${BR}, 'git log origin/${BR}', the worktree's 'git status' and 'git stash list', and continue from what is there. ${
            r
              ? 'Open items it left (finish these; nothing else): ' +
                r.openItems
                  .filter((o) => o.kind === 'plan-item')
                  .map((o) => o.item)
                  .join(' | ')
                  .slice(0, 3000)
              : ''
          }`;
    const got = await agent(prompt(extra), OPTS(`step:${name}#${attempt}`, phase));
    if (!got) {
      if (attempt >= 2 + cont) return { name, dead: true, last: r };
      continue;
    }
    r = got;
    for (const a of r.asks) asks.push({ step: name, ...a });
    const planOpen = r.openItems.filter((o) => o.kind === 'plan-item');
    log(
      `${name}#${attempt}: head ${r.head}, ${r.commits.length} commits, ${planOpen.length} plan items open, ${r.asks.length} asks (${r.asks.filter((a) => a.blocking).length} blocking)`,
    );
    // an item that waits on an owner answer is not something a continuation can finish
    if (!planOpen.length || cont >= (maxCont == null ? 2 : maxCont) || r.asks.some((a) => a.blocking)) break;
    cont++;
  }
  for (const o of r.openItems) ledger.push({ step: name, ...o });
  done[name] = { head: r.head, notesPath: r.notesPath, summary: r.summary.slice(0, 600) };
  return { name, dead: false, r, blocked: r.openItems.some((o) => o.blocksNext) };
}

// The plan section 2 sweep, as an agent because the script cannot run git. CPUs 2,3 so it never disturbs a timed run.
const sweep = (after, phase) =>
  agent(
    `Read-only sweep of ${BR} in ${REPO} after step(s) ${after}. In /home/user/wt/sweep (create from origin/${BR}, or 'git fetch && git checkout --detach origin/${BR}'): report head = 'git ls-remote origin ${BR}'; run typecheck, lint (biome) and the whole unit suite as 'taskset -c 2,3 nice -n 19 ...' (no heavy lock, no e2e); notesOnOrigin = docs/design/29-b1/notes/<step>.md exists on origin for each of: ${after}; dirtyWorktrees = every /home/user/wt/* with uncommitted files or commits not on origin. Fix nothing, commit nothing. detail = the first failing output, quoted, at most 60 lines.`,
    OPTS(`sweep:${after}`, phase, SWEEP, 'low'),
  );
const red = (s) => !s || !s.typecheck || !s.lint || !s.unit || !s.notesOnOrigin;

// After each step or pair: one place that decides to go on or to stop.
function check(at, results, sw) {
  const dead = results.filter((x) => x.dead).map((x) => x.name);
  if (dead.length) return stop(at, `no result from ${dead.join(', ')} after a retry`);
  if (red(sw)) return stop(at, 'head is red or notes are missing', { sweep: sw });
  const blocked = results.filter((x) => x.blocked).map((x) => x.name);
  if (blocked.length)
    return stop(at, `plan items still open that the next step builds on: ${blocked.join(', ')}`);
  if (blockingAsks().length) return stop(at, `${blockingAsks().length} blocking owner question(s)`);
  return null;
}
```

`RESUME(name)` is one constant function, so the first-attempt prompt stays identical across relaunches:

```js
const RESUME = (name) =>
  `FIRST: if /home/user/wt/${name} exists, look at 'git status', 'git stash list' and ${NOTES}/restart/${name}.diff (if present). A stash named restart-* or that diff file is uncommitted work of an interrupted earlier agent on this step; it may be a deliberate red state (a reverted fix, an applied mutation). Read it, keep what is right, never commit it unread.`;
```

Add to COMMON (free now, since nothing is cached), replacing the matching old sentences:

- "Before every push: run the checks, THEN fetch and rebase; if the rebase brought in commits that touch a file or
  package you touched, run typecheck and those unit suites AGAIN before pushing." (guidance 5 item 6, 20 item 4)
- "Unlocked work (typecheck, lint, vitest, install) runs as `taskset -c 2,3 nice -n 19`; timed runs keep `taskset
  -c 0,1` under the heavy lock, one lock per run, with `echo <step> $$ $(date -u +%T) > /dev/shm/b1/heavy.owner`."
- "Commit and push at least every 40 minutes of work, and docs/design/29-b1/notes/<step>.md with it."
- "Return: `openItems` = every item of your task not finished (kind plan-item) or noticed for someone else (kind
  followup); `blocksNext` true when a later step cannot build on the branch without it. `asks` = owner decisions
  only, each with evidence, options, a recommendation, and `blocking` = true ONLY if the answer changes what later
  steps must build (not for a number the owner should merely see). `summary` at most 10 lines; details go in the notes."
- "The message contract is frozen: docs/design/29-b1/notes/contract-freeze.md. Do not change a frozen field. If you
  must, make ONE commit titled 'contract-change: ...' that edits both the type and that note, push it at once and
  say so in your notes; the other worker rebases on it."
- Notes: write only docs/design/29-b1/notes/<step>.md. Drop the shared `${NOTES}/build-notes.md` (two workers
  rewriting one scratchpad file lose each other's section).

## 2. Freeze, then C1 and AB2 (replaces old lines 25-31)

The old prompts sent both workers to `packages/renderer/src/picture-contract.ts` and gave C1 "the link-trace
fields" there; LinkTraceRecord lives in `apps/output/src/picture-contract.ts`. The freeze step fixes the file
ownership and the shapes once, in one small commit, and both big steps start from it.

```js
phase('Freeze')
const G = `${NOTES}/guidance`
const frz = await step('contract-freeze', `One small step, at most 90 minutes, types and notes only (no behaviour): freeze the message shapes that steps C1 (link side) and AB2 (renderer and asset worker) both build on, so they can work in parallel against one contract. Read ${G}/7-contract.md (sections A1-A4 and C: it lists what the T0 contract lacks for the 2026-12-04 answers, with file:line) and ${G}/5-critic.md items 3, 4, 5, 6. Also read ${NOTES}/restart/C1.diff: an interrupted agent had begun editing apps/output/src/picture-contract.ts; take what is right. Commit, in packages/renderer/src/picture-contract.ts (worker messages, messages.ts unions) and apps/output/src/picture-contract.ts (link side), with the fakes and the shared suite (picture-contract.suite.test-util.ts) updated so typecheck and unit tests stay green:
(1) Q129 stand-in: the asset-to-render message variant, its key, the per-layer slot, release on supersede, and its rank (the newest live GO's stand-in ranks above R0);
(2) the flip record's 'what' field: picture | fallback | stand-in (ring and trace);
(3) the admission message from link to asset worker carrying goAt;
(4) LinkTraceRecord additions: jobKind? on jobstart/jobend, role? on send, a picture-cancel kind;
(5) Q128 progress: beats are counters, not trace records; the two limits defined as 120 ms = nothing at all from the worker, 400 ms = beats arrive but the job a live cue waits for has had no slice end and no decode settle; the re-issued job after a respawn is not killed again by the 120 rule (bounded count);
(6) one sentence on Q118 against Q128: the 50 ms cap covers the asset worker's prepare/raster task; Q118's deferral covers only the render worker's draw/upload of a finished picture; a single call that cannot be cut reports its residual maximum gap.
Where the plan and answers do not decide a shape, choose the smallest one and list it under 'reconstructed' in the notes; raise an ask only if the choice changes owner-visible behaviour. Write docs/design/29-b1/notes/contract-freeze.md: every frozen field with its owner (C1 or AB2), the two files and who may edit what, and who re-records which digest (AB2: picture-version; Integrate: protocol and prerender). Worktree /home/user/wt/contract-freeze.`, 'Freeze', 1)
{ const s = check('Freeze', [frz], await sweep('contract-freeze', 'Freeze')); if (s) return s }

phase('Round2')
const C1_TASK = `...old C1 text, with: "agree the message shape through T0's contract file ..." REPLACED by "the shapes are frozen (notes/contract-freeze.md); you own the link-side fields in apps/output/src/picture-contract.ts"; ADD: you may edit diagnostics.ts and perf-health.ts for Q105.d; print the bundle check figure in your notes...`
const AB2_TASK = `...old AB2 text with the same replacement; ADD to (3): ${NOTES}/restart/AB2.diff holds an interrupted agent's half-done composite-scale change and digest re-record: finish it as ONE commit; ADD to (2): the 120 ms-gap test uses a fake clock or runs under the heavy lock (it must not be a wall-clock test in the unit suite); print the bundle check figure...`
// Two independent chains: a chain's retry or continuation starts as soon as ITS first attempt ends.
const [c1, ab2] = await parallel([() => step('C1', C1_TASK, 'Round2'), () => step('AB2', AB2_TASK, 'Round2')])
{ const s = check('Round2', [c1 || { name: 'C1', dead: true }, ab2 || { name: 'AB2', dead: true }], await sweep('C1, AB2', 'Round2')); if (s) return s }
```

Notes on this block:
- `parallel` resolves a thrown thunk to null, hence the `|| {dead: true}`.
- AB2 item (5) (two-layer decode) is the model case of a NON-blocking ask: it is a number for the owner; C1-int
  does not change with the answer. C1-int's banded-draw STOP is blocking only if arm H cannot be fixed without it.
- With the cap at 2 and two chains running, nothing else fits. Guidance 20's idea of early review lenses needs a
  second workflow run or a slot after one chain ends; I would not add it to this script.

## 3. Join and Integrate: paths in, not JSON (replaces old lines 32-41)

```js
const N = (s) => `docs/design/29-b1/notes/${s}.md`;
const READ = (...steps) =>
  `Read first, from origin/${BR}: ${steps.map(N).join(', ')} (each ends with its open items). Open items carried so far, by step: ${
    ledger
      .filter((o) => o.kind === 'plan-item' || o.blocksNext)
      .map((o) => o.step + ': ' + o.item.slice(0, 160))
      .join(' | ') || 'none'
  }.`;
```

Caution on `READ`: the ledger line embeds earlier results in the prompt. That is deliberate (it is short and it is
what the next step must not miss), but it means a re-run of C1 with different open items re-runs C1-int. If you
prefer stable prompts, drop the ledger line and rely on the notes files; the notes are the durable copy either way.

```js
phase('Join')
const c1int = await step('C1-int', `${READ('contract-freeze', 'C1', 'AB2')} FIRST ACT: the head typechecks, the whole unit suite is green, and the shared contract suite runs against the REAL asset and render workers, not only the fakes. Then ...old C1-int text... D's request (2), arm H with and without the 3840 copies, belongs in the investigation BEFORE the fix. The 100 arm H runs: a ledger file ${NOTES}/armH/ledger.jsonl, one JSON line per run (head, toggle, on/off, run no, result, ms), appended by a driver script run in the background with a log, so a later agent continues from it. "A cold photo-heavy decode does NOT restart the worker" runs cold x10 on the LO hub at taskset 0,1. State which toggle explained the lateness; if none does, that is a blocking ask, not a tuned constant.`, 'Join')
{ const s = check('Join/C1-int', [c1int], await sweep('C1-int', 'Join')); if (s) return s }
const earms = await step('E-arms', `${READ('C1', 'AB2', 'C1-int', 'E-helpers')} ...old E-arms text... plus: record minutes per arm per hub in a table in your notes (the gate budget is computed from it); every arm prints stand-in counts; arms H and L on prepared cues assert zero stand-in flips; a causal-check unit case with a sliced job.`, 'Join')
{ const s = check('Join/E-arms', [earms], await sweep('E-arms', 'Join')); if (s) return s }

phase('Integrate')
const integ = await step('Integrate', `${READ('C1', 'AB2', 'C1-int', 'E-arms', 'D', 'C2')} ...old Integrate text... Also: the open-items ledger above must end EMPTY or each item explicitly carried with a reason in notes/Integrate.md (section 'Carried'); write docs/design/29-b1/notes/pr-body.md from the skeleton in ${G}/19-docs-pr.md section B (evidence fields left as TODO for the gate).`, 'Integrate')
{ const s = check('Integrate', [integ], await sweep('Integrate', 'Integrate')); if (s) return s }
```

Draft PR (new; guidance 5 item 2a). GraphQL is refused in this environment, so `gh pr create` fails; REST works:

```js
const PR = {
  type: 'object',
  properties: {
    number: { type: 'number' },
    url: { type: 'string' },
    headSha: { type: 'string' },
    created: { type: 'boolean' },
    note: { type: 'string' },
  },
  required: ['number', 'url', 'headSha', 'created', 'note'],
};
const pr = await agent(
  `Open the ONE pull request of release B1 as a DRAFT, or find it if it exists. Repo vrwarp/ordo, head ${BR}, base main. Use REST only ('gh pr ...' does not work here): first 'gh api "repos/vrwarp/ordo/pulls?head=vrwarp:${BR}&state=open"'; if empty, 'gh api repos/vrwarp/ordo/pulls -f title="B1: Pictures on (0.13.0)" -f head=${BR} -f base=main -F draft=true -F body=@<file>' with the body from docs/design/29-b1/notes/pr-body.md on origin/${BR}. Push nothing, change no code. No sermon names, no model names in the title or body. Return the number, url and head sha. If gh is missing or the call is refused, do not look for another route: return number 0 and the reason in note.`,
  OPTS('pr:draft', 'Integrate', PR, 'low'),
);
if (!pr || !pr.number)
  log(
    'draft PR not opened: ' +
      (pr ? pr.note : 'no result') +
      ' (not a stop; the orchestrator opens it by hand)',
  );
```

From here on pushes are batched: tell Review (read-only anyway), Fix and Gate "each push restarts about four
hours of CI jobs on the PR; push finished groups, not single commits; still at least every 40 minutes of work".

## 4. Review: ids, severity-aware verify, files (replaces old lines 43-63)

The reviewer returns its findings AND writes them to a file; the script keeps only ids and verdicts.

```js
const RV = `${NOTES}/review`
// FIND as before, plus per finding: needsHeavyRun: boolean (required)
const VERDICT = { type: 'object', properties: { verdict: { type: 'string', enum: ['confirmed', 'refuted', 'unable'] }, evidence: { type: 'string' }, ran: { type: 'string' } }, required: ['verdict', 'evidence', 'ran'] }
const reviewPrompt = (k, lens) => `...old text, worktree /home/user/wt/review-${k}... ALSO write your findings array, in the same order, as JSON to ${RV}/${k}.json (finding i has id "${k}-<i>", 0-based). Do not remove the worktree.`
const verifyPrompt = (f, id, k, j) => `Verify review finding ${id} on release B1, branch ${BR}. Use the existing worktree /home/user/wt/review-${k} READ-ONLY (same sha; make no worktree of your own, edit nothing there; a repro file goes under ${RV}/repro/${id}-${j}/). Your angle: ${j === 0 ? 'try to REFUTE it from the code and the plan' : 'try to REPRODUCE the failure it claims (run the test, or a minimal repro)'}. Verdicts: "refuted" needs evidence you can quote (code that prevents the failure, a run that shows it does not happen, or the owner decision by id that makes it intended); "confirmed" needs the same in the other direction; "unable" when you could do neither (say what run would decide it). Do not guess. Short runs only; e2e under the heavy lock with ORDO_E2E_PORT_BASE=${j === 0 ? 31000 : 33000}.\nFinding: ${JSON.stringify(f)}`
const judge = (f, vs) => {
  const c = vs.filter(v => v && v.verdict === 'confirmed').length, x = vs.filter(v => v && v.verdict === 'refuted').length
  // blocker: only two evidenced refutations remove it. major: removed when refuted and nobody confirmed. minor: needs a confirmation.
  const real = f.severity === 'blocker' ? x < 2 : f.severity === 'major' ? (c >= 1 || x === 0) : c >= 1
  return { real, status: c ? 'confirmed' : real ? 'unverified' : 'refuted' }
}
const reviewed = await pipeline(LENSES,
  ([k, lens]) => agent(reviewPrompt(k, lens), OPTS(`review:${k}`, 'Review', FIND)),
  (r, [k]) => !r ? { lens: k, dead: true, rows: [] } : parallel(r.findings.map((f, i) => () =>
    parallel((f.severity === 'minor' ? [1] : [0, 1]).map(j => () => agent(verifyPrompt(f, `${k}-${i}`, k, j), OPTS(`verify:${k}-${i}.${j}`, 'Review', VERDICT))))
      .then(vs => ({ id: `${k}-${i}`, lens: k, severity: f.severity, title: f.title.slice(0, 100), file: f.file, ...judge(f, vs), why: vs.filter(Boolean).map(v => v.verdict + ': ' + v.evidence.slice(0, 300)) }))))
    .then(rows => ({ lens: k, dead: false, rows: rows.filter(Boolean), lost: rows.filter(x => !x).length })))
const deadLenses = LENSES.map(([k]) => k).filter(k => !reviewed.some(x => x && x.lens === k && !x.dead))
if (deadLenses.length) return stop('Review', `lens(es) returned nothing: ${deadLenses.join(', ')}`)   // relaunch re-runs only those
const rows = reviewed.flatMap(x => x.rows)
const kept = rows.filter(x => x.real), dropped = rows.filter(x => !x.real)
log(`review: ${rows.length} findings; kept ${kept.length} (${kept.filter(x => x.status === 'unverified').length} unverified, ${kept.filter(x => x.severity === 'blocker').length} blockers); refuted ${dropped.length}; verify rows lost ${reviewed.reduce((n, x) => n + (x.lost || 0), 0)}`)
```

Why these rules: under the old rule a blocker that needs a heavy run to confirm got two "cannot confirm, so
refuted" votes and vanished, and a dead verifier counted as nothing. Now a dead or unable verifier never removes
anything, a blocker needs two evidenced refutations, and minors (the bulk) cost one verifier, which roughly halves
the verify queue at 2-wide. A finding that only restates an owner decision is still removed, but by a verifier
that cites the decision id.

Collate and critic by path. The table the script passes is ids, severities, titles cut to 100 characters and
status: about 150 characters a row, so 60 findings are 9 kB and nothing is cut silently.

```js
const table = xs => xs.map(x => `${x.id} [${x.severity}/${x.status}] ${x.title} (${x.file})`).join('\n')
const critic = await agent(`Critic of release B1 ... worktree /home/user/wt/review-critic ... The five lenses' full findings are in ${RV}/<lens>.json (id = lens-index). KEPT after verification (${kept.length}):\n${table(kept)}\nREFUTED and dropped (${dropped.length}); reopen any you can show is real, with new evidence:\n${dropped.map(x => `${x.id} [${x.severity}] ${x.title} :: ${x.why.join(' / ')}`).join('\n')}\nOpen-items ledger: section 'Carried' of ${N('Integrate')}. What is missing: ...old list... Write your findings to ${RV}/critic.json as well. Return findings in the same shape; severity blocker = BLOCK; a reopened finding keeps its old id in the title.`, OPTS('review:critic', 'Review', FIND))
if (!critic) return stop('Review', 'critic returned nothing')
const fixIds = [...kept.map(x => x.id), ...critic.findings.map((f, i) => `critic-${i}`)]
const blockers = [...kept.filter(x => x.severity === 'blocker').map(x => x.id), ...critic.findings.map((f, i) => f.severity === 'blocker' ? `critic-${i}` : null).filter(Boolean)]
```

## 5. Fix loop (replaces old lines 65-80)

```js
phase('Fix')
const RECHECK = { type: 'object', properties: { head: { type: 'string' }, stillOpen: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, severity: { type: 'string', enum: ['blocker', 'major', 'minor'] }, why: { type: 'string' } }, required: ['id', 'severity', 'why'] } }, regressions: FIND.properties.findings }, required: ['head', 'stillOpen', 'regressions'] }
let left = fixIds.map(id => ({ id })), blockersLeft = blockers
for (let round = 1; round <= 2 && left.length; round++) {
  const fx = await step(`Fix${round}`, `Fix these review findings by id: ${left.map(x => x.id).join(', ')}. Full text of each: ${RV}/<lens>.json and ${RV}/critic.json (id = lens-index)${round > 1 ? `, and ${RV}/recheck-1.json for what the re-check still found` : ''}. Each failing-first, one commit per finding or tight group; a finding marked unverified: reproduce it first, and if it does not reproduce say so with the run. Write docs/design/29-b1/notes/Fix${round}.md with EVERY id and its outcome (fixed + sha + red/green quote, not reproduced + run, needs owner -> ask). Re-check plan section 6: a mutation patch that no longer applies is not red. Worktree /home/user/wt/Fix.`, 'Fix', 1)
  { const s = check(`Fix${round}`, [fx], await sweep(`Fix${round}`, 'Fix')); if (s) return s }
  const lenses = [...new Set(left.map(x => x.id.replace(/-\d+$/, '')))]
  const rr = await parallel(lenses.map(k => () => agent(`Re-check after fixes, ${k}. In /home/user/wt/review-${k === 'critic' ? 'critic' : k}: 'git fetch && git checkout --detach origin/${BR}'. For each of these ids (text in ${RV}/${k}.json, outcomes in ${N('Fix' + round)}): ${left.filter(x => x.id.startsWith(k + '-')).map(x => x.id).join(', ')}: is it really fixed at the new head (run its red test against the fix; a fix with no failing-first test is stillOpen), and did the fix commits break anything else (regressions, same shape as a review finding)? Append your result as JSON to ${RV}/recheck-${round}.json.`, OPTS(`recheck${round}:${k}`, 'Fix', RECHECK))))
  if (rr.some(x => !x)) return stop(`Fix${round}`, 're-check agent returned nothing')
  const still = rr.flatMap(x => x.stillOpen), regs = rr.flatMap(x => x.regressions)
  log(`fix round ${round}: ${left.length} in, ${still.length} still open, ${regs.length} regressions`)
  blockersLeft = [...still.filter(x => x.severity === 'blocker').map(x => x.id), ...regs.filter(f => f.severity === 'blocker').map((f, i) => `regression-${round}-${i}`)]
  left = [...still, ...regs.map((f, i) => ({ id: `regression-${round}-${i}` }))]   // regression text is in recheck-<round>.json
}
if (blockersLeft.length) return stop('Fix', `blockers left after two fix rounds: ${blockersLeft.join(', ')}`)
if (left.length) log(`carried past Fix (non-blocking, listed in the PR body): ${left.map(x => x.id).join(', ')}`)
if (asks.length && blockingAsks().length) return stop('Fix', 'blocking owner question(s)')
```

Changes against the old flow: every lens with a fixed finding is re-checked (not only blocker lenses); Fix2 is
re-checked too; blockers left stop the run; non-blocking asks no longer skip the gate (old line 82 returned on ANY
ask, and AB2 item 5 alone would have triggered it). After this phase remove the review worktrees (put it in the
PreGate prompt): /home/user/wt/review-*, sweep stays.

## 6. Gate (replaces old lines 86-93)

Rules the snippet encodes:
- One agent call per tier group; null or `incomplete` means "call again, continue from the ledger", not a round.
- A tier that FAILS ends the epoch: fix step, one review of the fix, then a new epoch from tier 1. Tiers are never
  "continued after fixing" at a different head (guidance 5 item 1).
- Head identity: gate.md commits move the branch head, so "head unchanged" must be defined on code:
  `codeHead` = `git log -1 --format=%H origin/${BR} -- . ':(exclude)docs/design/29-b1/notes'`. Ledger lines carry
  codeHead; runs count only when it matches.
- Durability against CI churn: the ledger is appended per RUN to `${NOTES}/gate/ledger.jsonl` (survives a restart);
  gate.md is committed and pushed once per tier group (six pushes per epoch; survives a container change). I would
  not push every 10 runs once the PR is open: each push cancels the running CI jobs. Cost: a container change
  mid-group loses at most that group.

```js
phase('Gate')
const GATE = { type: 'object', properties: {
  group: { type: 'string' }, status: { type: 'string', enum: ['pass', 'fail', 'incomplete', 'over-budget'] },
  codeHead: { type: 'string' }, runsDone: { type: 'number' }, runsPlanned: { type: 'number' }, minutesUsed: { type: 'number' },
  failures: { type: 'array', items: { type: 'object', properties: { tier: { type: 'number' }, arm: { type: 'string' }, hub: { type: 'string' }, run: { type: 'number' }, what: { type: 'string' } }, required: ['tier', 'arm', 'hub', 'run', 'what'] } },
  q118: { type: 'string' }, asks: { type: 'array', items: ASK },
}, required: ['group', 'status', 'codeHead', 'runsDone', 'runsPlanned', 'minutesUsed', 'failures', 'q118', 'asks'] }
const PRE = { type: 'object', properties: { codeHead: { type: 'string' }, mainMerged: { type: 'boolean' }, estimateHours: { type: 'number' }, perArmMinutes: { type: 'string' }, baselineDone: { type: 'boolean' }, ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['codeHead', 'mainMerged', 'estimateHours', 'perArmMinutes', 'baselineDone', 'ok', 'note'] }
const GL = `${NOTES}/gate`
const GRULES = `Gate rules (plan section 5): retries 0; heavy lock, one lock per run; timed arms at taskset 0,1 and NOTHING else running; no rerun-until-green. Write ONE driver script per tier under ${GL}/ that runs in the background with a log and appends one JSON line per run to ${GL}/ledger.jsonl {codeHead, epoch, tier, arm, hub, run, result, ms, minutes, at}; poll it; never hold a foreground command past 9 minutes. codeHead = 'git log -1 --format=%H origin/${BR} -- . ":(exclude)docs/design/29-b1/notes"'. Before running anything read the ledger: runs with the current codeHead and epoch count, do not repeat them ("30 consecutive" = the 30 ledger lines of that arm at this codeHead with no failure between). On the FIRST blocking failure outside the Q118 allowance, any dropped>0, any wrap, any mutation that stays green: stop the driver, collect the flip ring and traces under ${GL}/fail-<tier>/, return status fail. Fix NOTHING. When the group is complete, update docs/design/29-b1/notes/gate.md (one file for all groups and epochs: a row per tier with codeHead, runs, failures, minutes) and push it once.`
const GROUPS = [['1-3', 'tiers 1 to 3 (cheap, decisive: suite, typecheck, lint, build, bundle, the mutation table: every patch applies and is red)'], ['4', 'tier 4'], ['5', 'tier 5'], ['6', 'tier 6'], ['7-8', 'tiers 7 and 8 (pptx-media:133 x20 head against the main baseline already in the ledger; the overload check)']]
// ^ copy each group's content from plan section 5; I did not re-read the tier list, so the texts above are placeholders.

const pre = await agent(`${COMMON}\n\nYOUR STEP: PreGate. (1) Remove /home/user/wt/review-* and verify-* worktrees. (2) If origin/main is not 4c712d2, merge it into ${BR} (a merge commit, no rebase), run the sweep checks, push. (3) Tier 0: from the minutes-per-arm table in ${N('E-arms')} and one timed run of any arm missing there, compute the hours of the whole gate; ok = estimate <= 12. (4) Tier 7's main baseline: build main in /home/user/wt/main-base and run pptx-media:133 x20 there now, into the ledger. (5) Read the draft PR's CI at the latest finished sha ('gh api repos/vrwarp/ordo/commits/<sha>/check-runs'): per-shard minutes and any red job go into notes/gate.md; a red job that is a real defect makes ok false. Fix no code.`, OPTS('gate:pre', 'Gate', PRE))
if (!pre) return stop('Gate', 'PreGate returned nothing')
if (!pre.ok) return stop('Gate', `PreGate: ${pre.note} (estimate ${pre.estimateHours} h)`, { pre })

let gatePassed = false, gateLog = []
epochs: for (let epoch = 1; epoch <= 3; epoch++) {
  for (const [g, what] of GROUPS) {
    let r = null
    for (let att = 1; att <= 4; att++) {          // 4 agent lives per group; each continues from the ledger
      r = await agent(`${COMMON}\n\nYOUR STEP: Gate, epoch ${epoch}, group ${g}, attempt ${att}: ${what}. ${GRULES} Worktree /home/user/wt/Gate at origin/${BR}.`, OPTS(`gate:e${epoch}:${g}#${att}`, 'Gate', GATE))
      if (r) { for (const a of r.asks) asks.push({ step: `Gate ${g}`, ...a }); gateLog.push({ epoch, g, att, status: r.status, runs: `${r.runsDone}/${r.runsPlanned}`, failures: r.failures.length, codeHead: r.codeHead }) }
      log(`gate e${epoch} ${g}#${att}: ${r ? r.status + ' ' + r.runsDone + '/' + r.runsPlanned : 'no result'}`)
      if (r && r.status !== 'incomplete') break
    }
    if (!r || r.status === 'incomplete') return stop('Gate', `group ${g} not finished after 4 attempts; the ledger holds the runs done`, { gateLog })
    if (r.status === 'over-budget') return stop('Gate', `12 machine-hours reached in group ${g}`, { gateLog })
    if (blockingAsks().length) return stop('Gate', 'blocking owner question', { gateLog })
    if (r.status === 'fail') {
      if (epoch === 3) return stop('Gate', `failed in group ${g} in the third epoch`, { gateLog, failures: r.failures })
      const gf = await step(`GateFix${epoch}`, `The release gate stopped in group ${g}. Evidence: ${GL}/fail-*/ and the last lines of ${GL}/ledger.jsonl; summary in ${N('gate')}. Diagnose from the flip ring and traces, fix the CAUSE failing-first (a new or existing mutation red, then green). If the cause is not found, change nothing and return a blocking ask with the evidence: no tuned constants, no loosened bound. Worktree /home/user/wt/GateFix.`, 'Gate', 1)
      { const s = check(`GateFix${epoch}`, [gf], await sweep(`GateFix${epoch}`, 'Gate')); if (s) return { ...s, gateLog } }
      const rv = await agent(`${reviewPrompt('gatefix' + epoch, 'ONLY the commits of step GateFix' + epoch + ' (listed in ' + N('GateFix' + epoch) + '): is the fix the cause or a mask, is its test honest, did it loosen anything?')}`, OPTS(`review:gatefix${epoch}`, 'Gate', FIND))
      if (!rv || rv.findings.some(f => f.severity === 'blocker')) return stop('Gate', `the gate fix of epoch ${epoch} did not pass review`, { gateLog, review: rv ? rv.findings.map(f => f.title) : null })
      continue epochs                               // new code head: everything again from tiers 1-3
    }
  }
  gatePassed = true; break
}
if (!gatePassed) return stop('Gate', 'not passed', { gateLog })
```

`reviewPrompt('gatefix1', ...)` writes to `${RV}/gatefix1.json` and uses its own worktree; fine. If labelled
`continue epochs` is not accepted by the script runner (unverified), use a flag and two `break`s.

## 7. Release tail (new; guidance 5 items 2c and 8)

```js
phase('Release')
const bump = await step('Bump', `The release's LAST commit: APP_VERSION 0.13.0 in packages/protocol/src/index.ts and whatever version.test.ts and the release-notes convention require (${G}/19-docs-pr.md sections 6 and F give the order of the last commits). Before it, as separate commits: fill the evidence fields of docs/design/29-b1/notes/pr-body.md from ${N('gate')} (codeHead, k/N for arm I with the Q118 cause, unit counts, pptx-media rates head against main, what was NOT verified, every non-blocking ask and carried finding). Then prove the gated code is what ships: 'git diff --stat <gated codeHead>..HEAD -- . ":(exclude)docs"' must show only the version files; quote it. Worktree /home/user/wt/Bump.`, 'Release', 1)
{ const s = check('Bump', [bump], await sweep('Bump', 'Release')); if (s) return s }
let fin = null
for (let att = 1; att <= 3 && !(fin && fin.status !== 'incomplete'); att++)
  fin = await agent(`${COMMON}\n\nYOUR STEP: Gate, final head, attempt ${att}: ${GROUPS[0][1]}, epoch "final", at the head after the version bump. ${GRULES} Then update the PR body from pr-body.md with 'gh api -X PATCH repos/vrwarp/ordo/pulls/${pr && pr.number ? pr.number : '<find it by head>'} -F body=@<file>'. Do NOT mark the PR ready.`, OPTS(`gate:final#${att}`, 'Release', GATE))
if (!fin || fin.status !== 'pass') return stop('Release', 'tiers 1-3 at the bumped head did not pass', { fin })
return { released: false, readyToMark: true, pr, finalCodeHead: fin.codeHead, gateLog, asks, ledger, done, note: 'Orchestrator: wait for CI on the final head, then mark the PR ready (gh api repos/vrwarp/ordo/pulls/<n>/ccr/ready_for_review). A red nightly arm I of Q118 form needs the owner rule proposed in guidance 5 item 2b.' }
```

`meta.phases` becomes: Freeze, Round2, Join, Integrate, Review, Fix, Gate, Release (a pure literal).

## What the orchestrator does at each STOP

| `at`                                            | Typical cause                             | Action, then relaunch with `resumeFromRunId`                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Freeze / Round2 / Join / Integrate, "no result" | agent died twice                          | read the worktree and notes; relaunch unchanged (the dead call was never cached, so it runs again)                                                                                                                                                                                                                                      |
| any, "head is red"                              | two green workers, red sum                | fix by hand or add a small step BELOW the last finished call; do not edit earlier prompts                                                                                                                                                                                                                                               |
| any, "blocking owner question"                  | AB2/C1-int/GateFix                        | put the answer in the plan's answers section on the branch AND in a new constant appended to prompts of steps not yet run; the `asks` array is rebuilt from cached results on resume, so also pass `args.answered = ['<q text prefix>']` and filter: `const blockingAsks = () => asks.filter(a => a.blocking && !(args && args.answered |     | []).some(p => a.q.startsWith(p)))` |
| Review, dead lens                               | terminal API error                        | relaunch unchanged; the four finished lenses and their verifiers are cached                                                                                                                                                                                                                                                             |
| Fix, blockers left                              | fix did not hold                          | owner or orchestrator decides; add a Fix3 by raising the loop bound (calls before it stay cached)                                                                                                                                                                                                                                       |
| Gate                                            | fail in epoch 3, budget, unfinished group | the ledger and notes/gate.md say where; raising the attempt or epoch bound keeps the cache                                                                                                                                                                                                                                              |

Unverified points about the runner, to check on the first relaunch: whether changing `args` alone invalidates
cached calls (the skill text says "same script + same args" gives a full hit; it does not say what different args
do); whether the cache is strictly prefix-ordered when two chains run in `parallel` (guidance 20 item 3). If args
do invalidate, hard-code the answered list in the script below the last cached call instead.

## Not covered here

- The texts of the gate tiers (copy from plan section 5) and of the C1/AB2/C1-int/E-arms/Integrate tasks beyond
  the listed additions: I kept the old wording as "...old text...".
- Whether to run guidance 20's early review lenses as a second workflow beside this one.
- I did not check that a PR for the branch does not already exist; the PR-draft step checks first.
