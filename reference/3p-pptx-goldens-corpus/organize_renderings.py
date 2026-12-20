#!/usr/bin/env python3
"""Organize PowerPoint-web image-export ZIPs (from browser downloads) into
renderings/<category>/<deck>/slide-NN.jpg and verify counts against manifest.csv.

Idempotent: re-running overwrites with identical content. Prints one line per
deck: OK / MISMATCH / MISSING, plus a summary.
"""
import csv, re, sys, zipfile
from pathlib import Path

CORPUS = Path(__file__).parent
DOWNLOADS = Path.home() / "workspace" / "browser_downloads"

rows = {r["filename"][:-5]: r for r in csv.DictReader(open(CORPUS / "manifest.csv"))}

found = {}
for zp in DOWNLOADS.rglob("browser-download-*.zip"):
    m = re.match(r"browser-download-.*Z-\d+-(.+)\.zip$", zp.name)
    if m and m.group(1) in rows:
        # keep the largest copy if duplicated
        if m.group(1) not in found or zp.stat().st_size > found[m.group(1)].stat().st_size:
            found[m.group(1)] = zp

ok = mismatch = 0
done_decks = set()
for deck, zp in sorted(found.items()):
    r = rows[deck]
    out = CORPUS / "renderings" / r["category"] / deck
    out.mkdir(parents=True, exist_ok=True)
    z = zipfile.ZipFile(zp)
    names = [n for n in z.namelist() if n.lower().endswith((".jpg", ".jpeg", ".png"))]
    names.sort(key=lambda x: int(re.search(r"(\d+)", x).group(1)))
    for old in out.glob("slide-*"):
        old.unlink()
    for n in names:
        num = int(re.search(r"(\d+)", n).group(1))
        (out / f"slide-{num:02d}.jpg").write_bytes(z.read(n))
    expected = int(r["slides"])
    status = "OK" if len(names) == expected else "MISMATCH"
    ok += status == "OK"
    mismatch += status != "OK"
    done_decks.add(deck)
    print(f"{status}  {r['category']}/{deck}: {len(names)}/{expected} slides")

missing = sorted(set(rows) - done_decks)
print(f"\n== organized OK: {ok}, mismatches: {mismatch}, decks done: {len(done_decks)}/{len(rows)}")
if missing:
    print("== still missing:", ", ".join(missing))
