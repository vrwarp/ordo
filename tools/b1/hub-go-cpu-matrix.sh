#!/bin/bash
# Track D item 8: hub CPU and GO latency at the GO, pictures on vs off, 2 CPUs, sequential windows.
cd "$(dirname "$0")/../.." || exit 1
OUT=${OUT:-${TMPDIR:-/tmp}/ordo-hub-go-cpu.jsonl}
T="taskset -c 0,1 apps/hub/node_modules/.bin/tsx tools/b1/hub-go-cpu.ts --heavy 20 --gos 40 --gap 300"
date -u >> $OUT.log
# seed once first: taskset -c 0,1 apps/hub/node_modules/.bin/tsx tools/b1/hub-go-cpu.ts --heavy 20 --setting on --seed

for rep in 1 2 3; do
  for v in "on none" "off none" "on all" "on screen" "off all"; do
    set -- $v
    $T --setting $1 --fill $2 >> $OUT 2>>$OUT.log
  done
done
date -u >> $OUT.log
