# The code index

`codes.sqlite` lists every vinyl release on Discogs whose notes or formats say a download came with it. It is built once a month from the Discogs data dump, which Discogs publishes under CC0. The app and the web version only read it.

The December 2026 index has 83,640 releases (81,434 from notes, 2,205 from formats, 1 from a collector's correction) out of about 8.1 million vinyl releases in the dump.

## Building it

Stage 1 streams the dump and never saves it. Stage 2 is the app's own detector, built as a command-line tool.

```bash
# Stage 1: Python 3, standard library only. Give it the dump's URL or a local .xml.gz file.
mkdir -p out
python3 -I distill/stage1_stream.py \
  "https://data.discogs.com/?download=data%2F2026%2Fdiscogs_20261201_releases.xml.gz" out/stage1.sqlite

# Stage 2: build the tool, then run it. The last argument is the corrections folder.
xcodegen generate
xcodebuild -scheme unsleeved-distill -configuration Release -derivedDataPath build/dd build
build/dd/Build/Products/Release/unsleeved-distill out/stage1.sqlite out/codes.sqlite corrections
```

`--limit-mb <n>` before the URL stops stage 1 after that many compressed megabytes, for a quick sample. If the connection drops, stage 1 picks up from the byte it reached with an HTTP Range request.

### Time and disk

From our December 2026 run on a Mac:

| | |
| --- | --- |
| Dump streamed by stage 1 | about 11.4 GB compressed, 19.7 million releases |
| Stage 1 time | about 20 minutes (most of it is the download, so your connection decides) |
| `stage1.sqlite` | about 200 MB (232,443 candidates and the label-year counts) |
| Stage 2 time | about 40 seconds |
| `codes.sqlite` | about 12 MB |

Nothing else is written: the dump itself is never on disk. `out/` is ignored by git.

### Smoke test

`distill/smoke_test.sh` runs stage 1 on a tiny made-up sample (`testdata/sample-releases.xml.gz`, nine releases) and checks the tables. Pass it a built `unsleeved-distill` to run stage 2 as well. It takes under a second.

```bash
distill/smoke_test.sh build/dd/Build/Products/Release/unsleeved-distill
```

CI runs the same test on every push and pull request.

## Schema

```sql
CREATE TABLE codes(id INTEGER PRIMARY KEY, master_id INTEGER, label_id INTEGER, label_name TEXT, year INTEGER,
  kind TEXT, snippet TEXT, spots TEXT, redeem TEXT, expiry TEXT, bandcamp INTEGER);
CREATE TABLE label_year(label_id INTEGER, label_name TEXT, year INTEGER, vinyl INTEGER, coded INTEGER,
  PRIMARY KEY(label_id, year));
CREATE TABLE master_codes(master_id INTEGER PRIMARY KEY, coded INTEGER);
CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE reports(release_id INTEGER, has_code INTEGER, spot TEXT, redeem TEXT, index_said TEXT,
  reported_on TEXT, file TEXT);
CREATE INDEX lyname ON label_year(label_name, year);
```

- **codes**: one row per release with a code. `id` is the Discogs release id. The label is the first (releasing) label. `kind` is `notes`, `format` or `collector`. `snippet` is the sentence that proves it, cleaned of Discogs markup. `spots` is a comma-separated list (`card`, `sticker`, `innerSleeve`, `printed`, `obi`, `backCover`, `gatefold`, `booklet`). `redeem` is the address from the notes, if any. `expiry` is the "valid until" date as written. `bandcamp` is 1 when the notes mention Bandcamp.
- **label_year**: vinyl releases and coded releases per label and year, only where at least one had a code. It feeds the "Code likely" rule (at least half of a label's vinyl that year, out of five or more).
- **master_codes**: how many vinyl pressings of an album (Discogs master) had a code. It feeds the sister-pressing "Code likely" rule.
- **meta**: `dump` (for example "December 2026"), `dump_file`, `max_release_id` (releases above it are newer than the index), `codes`, `candidates`, `vinyl`, `reports`, `kinds`, `built_on` and `license`.
- **reports**: every line from `corrections/`, kept for review.

The web version loads `codes`, `label_year`, `master_codes` and `meta` into D1 with a few extra indexes (see [web/README.md](../web/README.md)).

## Monthly build

`.github/workflows/index.yml` runs on the 3rd of each month (Discogs publishes on the 1st), or by hand with a month. It tries this month's dump, then last month's, builds both stages, checks the result (all five tables, the meta keys, and at least 40,000 codes) and publishes `codes.sqlite` as a release tagged `index-YYYYMM`. That release also carries the newest app's `Unsleeved.dmg` and its checksum, so the latest release always has both. A run by hand for a month older than the newest `index-*` release is published but not marked latest (`scripts/index-is-newest.sh` decides), so the app's **Update Code Index** never goes back to an older index.

## Corrections

The build merges every `*.jsonl` file in [`corrections/`](../corrections/README.md). A found code the dump doesn't mention joins `codes` as kind `collector`. An address fills in `redeem` only when the notes give none. A "no code in mine" report is kept in `reports` and changes nothing.
