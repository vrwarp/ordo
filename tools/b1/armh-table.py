#!/usr/bin/env python3
"""B1 arm H ledger table: per variant the runs, the late plain GOs, and the plain
hold percentiles (link part and render part) averaged over runs. Usage: tools/b1/armh-table.py [ledger]
(default: the ledger armh-batch.sh writes, $TMPDIR/ordo-armh-logs/armH-ledger.jsonl)"""
import json, os, statistics, sys, tempfile
path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), 'ordo-armh-logs', 'armH-ledger.jsonl')
by = {}
for line in open(path):
    d = json.loads(line)
    deck = d.get('deck', 'alt')
    by.setdefault(d['variant'] + ('' if deck == 'alt' else f'/{deck}'), []).append(d)
print('variant runs void lateRuns latePlainGOs gos plainP50 plainP99 plainMax(max) renderP50 renderP99 linkP99 stallRuns load1(med)')
for v, rs in by.items():
    ok = [r for r in rs if not r.get('void')]
    med = lambda k: round(statistics.median([r[k] for r in ok if k in r]), 1) if any(k in r for r in ok) else '-'
    print(v, len(rs), len(rs) - len(ok), sum(1 for r in ok if r['latePlain']), sum(r['latePlain'] for r in ok),
          sum(r['gos'] for r in ok), med('plainP50'), med('plainP99'), max((r['plainMax'] for r in ok), default='-'),
          med('plainRenderP50'), med('plainRenderP99'), med('plainLinkP99'), med('stallRuns'), med('load1'))

# The 'pairs' deck's split: plain GOs leaving a pictured cue against those leaving a plain one (medians over runs).
split = [(v, rs) for v, rs in by.items() if any('plain_afterPlain_n' in r for r in rs)]
if split:
    print('variant/deck runs afterPic(P50 P99 renderP99) afterPlain(P50 P99 renderP99)')
    for v, rs in split:
        ok = [r for r in rs if not r.get('void') and 'plain_afterPlain_n' in r]
        med = lambda k: round(statistics.median([r[k] for r in ok]), 1)
        print(v, len(ok), med('plain_afterPic_P50'), med('plain_afterPic_P99'), med('plain_afterPic_renderP99'),
              med('plain_afterPlain_P50'), med('plain_afterPlain_P99'), med('plain_afterPlain_renderP99'))
