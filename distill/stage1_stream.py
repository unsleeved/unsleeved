#!/usr/bin/env python3
"""Stage 1: stream the Discogs monthly releases dump (CC0) and keep only what Unsleeved needs.

Never saves the dump. Reads gzip XML from a URL or a local file and writes a small SQLite file with:
  candidates  vinyl releases whose notes or format text loosely mention a download (stage 2 refines)
  label_year  every vinyl release counted per label and year, for the "Likely" stats
  meta        dump name, counts, timing

Usage:
  python3 -I stage1_stream.py https://data.discogs.com/data/2026/discogs_20261201_releases.xml.gz out/stage1.sqlite
  python3 -I stage1_stream.py --limit-mb 300 <url> out/sample.sqlite     # sample run
"""
import gzip
import http.client
import json
import re
import sqlite3
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET

# One place for the repo address and the version. Keep VERSION in step with MARKETING_VERSION in project.yml.
REPO_URL = "https://github.com/unsleeved/unsleeved"
VERSION = "0.1.0"
UA = f"Unsleeved-distiller/{VERSION} +{REPO_URL}"

# Broad on purpose: stage 2 decides. Missing a real code here is worse than keeping noise.
BROAD = re.compile(
    r"download|digital|\bmp3\b|flac|\bwav\b|coupon|voucher|redeem|bandcamp|\bcode\b|\bcard\b|"
    r"t[ée]l[ée]charg|herunterlad|downloadcode|descarg|scaric|codice|c[oó]digo|"
    r"ダウンロード|コード|下载|다운로드",
    re.I,
)


class CountingReader:
    """Wraps a byte stream, counts compressed bytes read, stops after a limit.

    For URLs it knows the full length and, when the connection drops early, reconnects with an HTTP Range
    request from the exact byte it reached, so the gzip stream carries on as if nothing happened.
    """

    def __init__(self, src, limit=None):
        self.src, self.limit, self.n = src, limit, 0
        self.total = None
        self.raw = self._open(0)

    def _open(self, offset):
        if not self.src.startswith("http"):
            f = open(self.src, "rb")
            f.seek(offset)
            return f
        headers = {"User-Agent": UA}
        if offset:
            headers["Range"] = f"bytes={offset}-"
        resp = urllib.request.urlopen(urllib.request.Request(self.src, headers=headers), timeout=120)
        if offset == 0:
            self.total = int(resp.headers.get("Content-Length") or 0) or None
        elif resp.status != 206:
            raise IOError(f"server ignored Range request (status {resp.status})")
        return resp

    def read(self, size=-1):
        if self.limit is not None and self.n >= self.limit:
            return b""
        want = size if size and size > 0 else 1 << 20
        for attempt in range(8):
            try:
                chunk = self.raw.read(want)
            except (OSError, http.client.HTTPException) as e:
                chunk, err = b"", e
            else:
                err = None
            if chunk or self.total is None or self.n >= self.total:
                self.n += len(chunk)
                return chunk
            # Empty read before the end: the connection dropped. Resume from where we are.
            print(f"connection dropped at {self.n:,} of {self.total:,} bytes ({err or 'early EOF'}); resuming", flush=True)
            time.sleep(min(60, 2 ** attempt))
            try:
                self.raw = self._open(self.n)
            except Exception as e:  # keep trying
                print(f"reconnect failed: {e}", flush=True)
        raise IOError("gave up after 8 reconnects")


def open_source(src, limit):
    counter = CountingReader(src, limit)
    return counter, gzip.GzipFile(fileobj=counter)


def text(el, path):
    found = el.find(path)
    return (found.text or "").strip() if found is not None and found.text else ""


def main(argv):
    limit = None
    if argv and argv[0] == "--limit-mb":
        limit, argv = int(argv[1]) * 1024 * 1024, argv[2:]
    src, out = argv
    db = sqlite3.connect(out)
    db.executescript(
        """
        PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
        DROP TABLE IF EXISTS candidates; DROP TABLE IF EXISTS label_year; DROP TABLE IF EXISTS meta;
        CREATE TABLE candidates(id INTEGER PRIMARY KEY, master_id INTEGER, title TEXT, artists TEXT,
          labels TEXT, year INTEGER, country TEXT, formats TEXT, notes TEXT);
        CREATE TABLE label_year(label_id INTEGER, year INTEGER, vinyl INTEGER, broad INTEGER,
          PRIMARY KEY(label_id, year));
        CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
        """
    )
    counter, stream = open_source(src, limit)
    stats = {}
    seen = kept = vinyl = 0
    batch = []
    t0 = time.time()
    try:
        for _, el in ET.iterparse(stream, events=("end",)):
            if el.tag != "release":
                continue
            seen += 1
            formats = []
            is_vinyl = False
            for f in el.iterfind("formats/format"):
                name = f.get("name", "")
                is_vinyl |= name == "Vinyl"
                formats.append(
                    {"name": name, "qty": f.get("qty", ""), "text": f.get("text", ""),
                     "descriptions": [d.text or "" for d in f.iterfind("descriptions/description")]}
                )
            if is_vinyl:
                vinyl += 1
                released = text(el, "released")
                year = int(released[:4]) if released[:4].isdigit() else 0
                labels = [{"id": int(l.get("id") or 0), "name": l.get("name", ""), "catno": l.get("catno", "")}
                          for l in el.iterfind("labels/label")]
                notes = text(el, "notes")
                blob = notes + " " + " ".join(f["text"] + " " + " ".join(f["descriptions"]) + " " + f["name"] for f in formats)
                hit = bool(BROAD.search(blob)) or any(f["name"] in ("File", "All Media") for f in formats)
                for l in labels[:1]:  # first label is the releasing label
                    key = (l["id"], year)
                    s = stats.setdefault(key, [0, 0])
                    s[0] += 1
                    s[1] += hit
                if hit:
                    kept += 1
                    master = text(el, "master_id")
                    artists = [text(a, "name") for a in el.iterfind("artists/artist")]
                    batch.append((int(el.get("id")), int(master) if master.isdigit() else None, text(el, "title"),
                                  json.dumps(artists, ensure_ascii=False), json.dumps(labels, ensure_ascii=False),
                                  year, text(el, "country"), json.dumps(formats, ensure_ascii=False), notes))
                    if len(batch) >= 5000:
                        db.executemany("INSERT OR REPLACE INTO candidates VALUES(?,?,?,?,?,?,?,?,?)", batch)
                        db.commit()
                        batch.clear()
            el.clear()
            if seen % 200000 == 0:
                mb = counter.n / 1048576
                print(f"{seen:,} releases · {vinyl:,} vinyl · {kept:,} kept · {mb:,.0f} MB read · {time.time()-t0:,.0f}s", flush=True)
    except (EOFError, ET.ParseError) as e:
        if limit is None:
            raise
        print(f"stopped at sample limit ({e.__class__.__name__})", flush=True)
    db.executemany("INSERT OR REPLACE INTO candidates VALUES(?,?,?,?,?,?,?,?,?)", batch)
    db.executemany("INSERT INTO label_year VALUES(?,?,?,?)", [(k[0], k[1], v[0], v[1]) for k, v in stats.items()])
    for k, v in {"source": src, "releases_seen": seen, "vinyl": vinyl, "candidates": kept,
                 "sample": limit is not None, "seconds": round(time.time() - t0)}.items():
        db.execute("INSERT INTO meta VALUES(?,?)", (k, json.dumps(v)))
    db.commit()
    print(f"done: {seen:,} releases, {vinyl:,} vinyl, {kept:,} candidates in {time.time()-t0:,.0f}s", flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
