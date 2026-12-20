#!/usr/bin/env python3
"""Harvest sermon .pptx links from soundteaching.org post content via the
WordPress REST API, download a batch, and log each to the corpus manifest."""
import json, os, re, sys, unicodedata
import urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)
import corpus

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36"}
WANT = int(sys.argv[1]) if len(sys.argv) > 1 else 38

def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()

links_path = os.path.join(BASE, "sources", "soundteaching-links.json")
links = []
if os.path.exists(links_path):
    links = json.load(open(links_path))
else:
    seen = set()
    for page in range(1, 6):
        raw = get(f"https://soundteaching.org/wp-json/wp/v2/posts?per_page=100&page={page}&_fields=link,title,content")
        posts = json.loads(raw)
        if not posts:
            break
        for p in posts:
            html = p.get("content", {}).get("rendered", "")
            title = re.sub(r"<[^>]+>", "", p.get("title", {}).get("rendered", "")).strip()
            for m in re.finditer(r'https?://soundteaching\.org/ppt/[^"\s<>]+\.pptx', html):
                url = m.group(0)
                if url not in seen:
                    seen.add(url)
                    links.append({"pptx_url": url, "post_url": p.get("link", ""), "title": title})
        print(f"page {page}: cumulative links {len(links)}", flush=True)
    json.dump(links, open(links_path, "w"), indent=1)
print(f"total harvested links: {len(links)}")

def slugify(name):
    name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    name = re.sub(r"[^A-Za-z0-9]+", "-", name).strip("-").lower()
    return name[:60] or "sermon"

added = 0
for item in links:
    if added >= WANT:
        break
    url = item["pptx_url"]
    raw_name = url.rsplit("/", 1)[-1].replace("%20", " ")
    fname = "soundteaching-" + slugify(raw_name[:-5]) + ".pptx"
    dest = os.path.join(BASE, "files", "church", fname)
    if os.path.exists(dest):
        continue
    try:
        data = get(url)
    except Exception as e:
        print(f"FAIL {url}: {e}", flush=True)
        continue
    with open(dest, "wb") as f:
        f.write(data)
    res = corpus.add(dest, "church", url, item["post_url"],
                     f"sermon: {item['title']}" if item["title"] else "sermon",
                     "via soundteaching.org WP posts API harvest")
    if res == "dupe":
        os.remove(dest)
    else:
        added += 1
    print(f"  [{added}/{WANT}] {fname} ({len(data)} bytes)", flush=True)
print(f"done, added {added}")
