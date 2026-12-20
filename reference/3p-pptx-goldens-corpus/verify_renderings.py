#!/usr/bin/env python3
"""Verify PowerPoint web renderings against the corpus manifest.

Checks every deck in manifest.csv for a matching
renderings/<category>/<deck-stem>/ folder and counts slide-NN.jpg files
against the manifest's slide count.

Usage:
    python3 verify_renderings.py [--missing] [--json]

Exit code 0 when every deck is complete, 1 otherwise.
"""
import argparse
import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MANIFEST = ROOT / "manifest.csv"
RENDERINGS = ROOT / "renderings"


def check():
    rows = list(csv.DictReader(open(MANIFEST, newline="", encoding="utf-8")))
    results = []
    for row in rows:
        stem = Path(row["filename"]).stem
        expected = int(row["slides"])
        folder = RENDERINGS / row["category"] / stem
        found = sorted(p.name for p in folder.glob("slide-*.jpg")) if folder.is_dir() else []
        status = (
            "empty" if expected == 0
            else "complete" if len(found) == expected
            else "partial" if found else "missing"
        )
        results.append({
            "deck": stem,
            "category": row["category"],
            "expected": expected,
            "found": len(found),
            "status": status,
            "folder": str(folder.relative_to(ROOT)),
        })
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--missing", action="store_true",
                        help="only list decks that are not complete")
    parser.add_argument("--json", action="store_true",
                        help="emit the per-deck report as JSON")
    args = parser.parse_args()

    results = check()
    complete = [r for r in results if r["status"] == "complete"]
    partial = [r for r in results if r["status"] == "partial"]
    missing = [r for r in results if r["status"] == "missing"]
    empty = [r for r in results if r["status"] == "empty"]
    renderable = [r for r in results if r["status"] != "empty"]
    done_slides = sum(r["found"] for r in results)
    total_slides = sum(r["expected"] for r in results)

    if args.json:
        print(json.dumps({
            "decks_complete": len(complete),
            "decks_partial": len(partial),
            "decks_missing": len(missing),
            "decks_empty": len(empty),
            "decks_total": len(results),
            "decks_renderable": len(renderable),
            "slides_found": done_slides,
            "slides_total": total_slides,
            "results": results,
        }, indent=2))
    else:
        print(f"Decks: {len(complete)}/{len(renderable)} with slides complete "
              f"({len(partial)} partial, {len(missing)} missing, "
              f"{len(empty)} empty 0-slide decks)")
        print(f"Slides: {done_slides}/{total_slides} rendered")
        show = missing + partial if args.missing else results
        for r in show:
            if r["status"] in ("missing", "partial"):
                print(f"  {r['status'].upper():8} {r['category']}/{r['deck']}: "
                      f"{r['found']}/{r['expected']} slides")
    return 0 if len(complete) == len(renderable) else 1


if __name__ == "__main__":
    sys.exit(main())
