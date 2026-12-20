#!/usr/bin/env python3
"""Corpus helper: validate a downloaded PPTX, detect renderer-relevant
features inside it, and append a provenance row to manifest.csv/json.

Usage:
  python3 corpus.py add <file> <category> <source_url> [source_page] [topic]
  python3 corpus.py scan   # re-print summary counts from manifest
"""
import csv, hashlib, json, os, re, sys, zipfile
from datetime import date

BASE = os.path.dirname(os.path.abspath(__file__))
MANIFEST_CSV = os.path.join(BASE, "manifest.csv")
MANIFEST_JSON = os.path.join(BASE, "manifest.json")
FIELDS = ["id", "filename", "category", "topic", "source_name", "source_url",
          "source_page", "retrieved", "size_bytes", "sha256", "valid_pptx",
          "slides", "features", "notes"]

def detect_features(zf: zipfile.ZipFile):
    names = zf.namelist()
    feats = set()
    slides = [n for n in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)]
    if any(n.startswith("ppt/media/") and n.lower().endswith((".mp4", ".mov", ".avi", ".wmv", ".m4v", ".webm")) for n in names):
        feats.add("embedded-video")
    if any(n.startswith("ppt/media/") and n.lower().endswith((".mp3", ".wav", ".m4a", ".wma")) for n in names):
        feats.add("embedded-audio")
    if any(n.startswith("ppt/diagrams/") for n in names):
        feats.add("smartart")
    if any(n.startswith("ppt/charts/") and n.endswith(".xml") for n in names):
        feats.add("chart")
    if any(n.startswith("ppt/embeddings/") for n in names):
        feats.add("ole-embedding")
    if any(n.startswith("ppt/notesSlides/") and n.endswith(".xml") for n in names):
        feats.add("speaker-notes")
    if any("comments" in n and n.endswith(".xml") for n in names):
        feats.add("comments")
    if any(n.lower().endswith(".glb") for n in names):
        feats.add("3d-model")
    if "ppt/vbaProject.bin" in names:
        feats.add("macros-pptm")
    if any(n.startswith("ppt/fonts/") for n in names):
        feats.add("embedded-fonts")
    # slide-level XML checks: transitions, animation timing, ink, tables, groups
    trans = anim = ink = table = False
    for s in slides:
        try:
            xml = zf.read(s).decode("utf-8", "ignore")
        except Exception:
            continue
        if "<p:transition" in xml: trans = True
        if "<p:timing" in xml: anim = True
        if "ink" in xml.lower() and ("<a14:ink" in xml or "contentType=\"ink" in xml or "<ink" in xml): ink = True
        if "<a:tbl>" in xml: table = True
    if trans: feats.add("transition")
    if anim: feats.add("animation-timing")
    if ink: feats.add("ink")
    if table: feats.add("table")
    if any(n.startswith("ppt/media/") and n.lower().endswith((".png", ".jpg", ".jpeg", ".gif", ".bmp", ".svg", ".emf", ".wmf")) for n in names):
        feats.add("images")
    return sorted(feats), len(slides)

def inspect(path):
    info = {"valid_pptx": False, "slides": 0, "features": []}
    try:
        with zipfile.ZipFile(path) as zf:
            if "[Content_Types].xml" in zf.namelist():
                feats, nslides = detect_features(zf)
                info = {"valid_pptx": True, "slides": nslides, "features": feats}
    except Exception as e:
        info["error"] = str(e)
    return info

def load_rows():
    if os.path.exists(MANIFEST_JSON):
        with open(MANIFEST_JSON) as f:
            return json.load(f)
    return []

def save_rows(rows):
    with open(MANIFEST_JSON, "w") as f:
        json.dump(rows, f, indent=1)
    with open(MANIFEST_CSV, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in FIELDS})

def add(path, category, source_url, source_page="", topic="", notes=""):
    from urllib.parse import urlparse
    info = inspect(path)
    with open(path, "rb") as f:
        data = f.read()
    row = {
        "id": "",
        "filename": os.path.basename(path),
        "category": category,
        "topic": topic,
        "source_name": urlparse(source_url).netloc or source_url,
        "source_url": source_url,
        "source_page": source_page,
        "retrieved": date.today().isoformat(),
        "size_bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "valid_pptx": info["valid_pptx"],
        "slides": info["slides"],
        "features": ";".join(info["features"]),
        "notes": notes,
    }
    rows = load_rows()
    # dedupe by sha256: if identical bytes already logged, report and skip
    for r in rows:
        if r["sha256"] == row["sha256"]:
            print(f"DUPE (same sha256 as {r['filename']}): {row['filename']}")
            return "dupe"
    row["id"] = len(rows) + 1
    rows.append(row)
    save_rows(rows)
    print(f"ADDED #{row['id']} {row['filename']} valid={row['valid_pptx']} slides={row['slides']} features={row['features']}")
    return "added"

if __name__ == "__main__":
    if sys.argv[1] == "add":
        add(sys.argv[2], sys.argv[3], sys.argv[4],
            sys.argv[5] if len(sys.argv) > 5 else "",
            sys.argv[6] if len(sys.argv) > 6 else "",
            sys.argv[7] if len(sys.argv) > 7 else "")
    elif sys.argv[1] == "scan":
        rows = load_rows()
        from collections import Counter
        print("total:", len(rows))
        print("by category:", Counter(r["category"] for r in rows))
        print("valid:", sum(1 for r in rows if r["valid_pptx"]))
        fc = Counter()
        for r in rows:
            for f in str(r["features"]).split(";"):
                if f: fc[f] += 1
        print("features:", dict(fc))
