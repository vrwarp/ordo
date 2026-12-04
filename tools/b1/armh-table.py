#!/usr/bin/env python3
"""B1 arm H ledger table (guidance 79 section 4 `--table`): per variant the runs, the late plain GOs, and the plain
hold percentiles (link part and render part) averaged over runs. Usage: tools/b1/armh-table.py [ledger]"""
import json, statistics, sys
path = sys.argv[1] if len(sys.argv) > 1 else 'docs/design/29-b1/notes/armH-ledger.jsonl'
by = {}
for line in open(path):
    d = json.loads(line)
    by.setdefault(d['variant'], []).append(d)
print('variant runs void lateRuns latePlainGOs gos plainP50 plainP99 plainMax(max) renderP50 renderP99 linkP99 stallRuns load1(med)')
for v, rs in by.items():
    ok = [r for r in rs if not r.get('void')]
    med = lambda k: round(statistics.median([r[k] for r in ok if k in r]), 1) if any(k in r for r in ok) else '-'
    print(v, len(rs), len(rs) - len(ok), sum(1 for r in ok if r['latePlain']), sum(r['latePlain'] for r in ok),
          sum(r['gos'] for r in ok), med('plainP50'), med('plainP99'), max((r['plainMax'] for r in ok), default='-'),
          med('plainRenderP50'), med('plainRenderP99'), med('plainLinkP99'), med('stallRuns'), med('load1'))
