#!/bin/bash
# B1 arm H batch driver (Q124.a, Q140): run e2e/prerender-lo.spec.ts N times
# for one variant, one fresh hub per run, each run pinned to the CPUs in ARMH_CPUS (default 0,1; not niced), the ledger line
# appended to <logdir>/armH-ledger.jsonl (ARMH_LEDGER overrides) (a run that fails before its summary gets a "void" line).
#   tools/b1/armh-batch.sh <variant> <runs> [logdir]   (ARMH_DECK=pairs passes through: the deck, see the spec)
# logdir defaults to $TMPDIR/ordo-armh-logs (/tmp when TMPDIR is unset). Run one batch at a time: the runs measure
# CPU time on the pinned CPUs, so nothing else heavy should run on them.
# Variants: off on order nonext norows admit nofill defer. Needs a build (pnpm build) of the code under test.
set -u
v=$1
n=$2
logs=${3:-${TMPDIR:-/tmp}/ordo-armh-logs}
root=$(cd "$(dirname "$0")/../.." && pwd)
ledger=${ARMH_LEDGER:-$logs/armH-ledger.jsonl}
cpus=${ARMH_CPUS:-0,1}
mkdir -p "$logs"
for i in $(seq 1 "$n"); do
  run="$v-$(date -u +%Y%m%dT%H%M%SZ)-$i"
  log=$logs/$run.log
  before=$(wc -l < "$ledger" 2>/dev/null || echo 0)
  bash -c "cd '$root' && echo \"uptime: \$(uptime)\" > '$log' && ARMH_VARIANT=$v ARMH_DECK=${ARMH_DECK:-alt} ARMH_RUN=$run ARMH_CPUS=$cpus ARMH_LEDGER='$ledger' taskset -c $cpus pnpm -s exec playwright test e2e/prerender-lo.spec.ts --project=chromium --retries=0 --reporter=list -g \"arm H:\" >> '$log' 2>&1"
  code=$?
  after=$(wc -l < "$ledger" 2>/dev/null || echo 0)
  if [ "$after" = "$before" ]; then
    echo "{\"ts\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"variant\":\"$v\",\"run\":\"$run\",\"void\":\"no summary (exit $code)\",\"log\":\"$log\"}" >> "$ledger"
  fi
  echo "$run exit $code $(grep -o '"latePlain":[0-9]*' "$log" | head -1) $(grep -o '"plainMax":[0-9.]*' "$log" | head -1)"
done
