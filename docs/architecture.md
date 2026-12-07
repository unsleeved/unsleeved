# How Unsleeved works

This page is for people who want to read or change the code. If you only want to use the app, the [README](../README.md) is enough.

```
Discogs monthly data dump (CC0, ~11 GB)
        │  distill/stage1_stream.py   streams it, keeps vinyl that loosely mentions a download
        ▼
stage1.sqlite (~200 MB, never published)
        │  unsleeved-distill          runs the app's own detector, merges corrections/
        ▼
codes.sqlite (~12 MB)  ──►  GitHub release asset, once a month
        │
        ├──►  Mac app: bundled in the download, refreshed with File › Update Code Index
        └──►  Web version: loaded into Cloudflare D1 with web/scripts/load-index.sh
```

## Where things live

| Path | What it is |
| --- | --- |
| `Sources/Core/` | The rules, shared by the app and the command-line tools: detector, verdicts, marks, CSV import, filing, Discogs client, SQLite wrapper. |
| `Sources/App/` | The SwiftUI Mac app. |
| `Sources/Distill/` | `unsleeved-distill`, stage 2 of the index build. |
| `Sources/Fixtures/` | `unsleeved-fixtures`, which writes `fixtures/` from the Swift rules. |
| `Tests/` | XCTest for the Mac app and the rules. |
| `distill/` | Stage 1 of the index build (Python, standard library only) and its smoke test. |
| `fixtures/` | What the Swift rules answer for a fixed set of inputs. Generated, never edited by hand. |
| `corrections/` | Collectors' corrections, merged into every monthly index. |
| `web/` | The web version: a Cloudflare Worker, a D1 database and a small TypeScript page. See [web.md](web.md). |
| `project.yml` | The Xcode project, generated with xcodegen. It holds the version number. |

## The index

Discogs publishes its whole database once a month as a data dump under CC0. We never query Discogs release by release to build the index. Two stages turn the dump into a small file:

1. **Stage 1** (`distill/stage1_stream.py`) streams the gzipped releases XML, from a URL or a file, and never saves it. For vinyl releases it keeps the ones whose notes or format text loosely mention a download, plus a count of vinyl releases per label and year. It is broad on purpose: stage 2 decides.
2. **Stage 2** (`unsleeved-distill`) runs the same `Detector` the app uses over every candidate, merges `corrections/*.jsonl`, and writes `codes.sqlite`.

A GitHub Action (`.github/workflows/index.yml`) runs both stages on the 3rd of each month and publishes `codes.sqlite` as a release asset. Build times, disk use and the full schema are in [distill/README.md](../distill/README.md).

## The detector

`Detector.detect(notes:formats:)` in `Sources/Core/Detection.swift` reads one release's notes and formats and returns a `Detection`, or nothing.

- **Notes.** Discogs markup (`[url=…]`, `[a=…]` and so on) is cleaned, and the notes are split into sentences. A sentence counts when it has a strong phrase ("download code", "includes a digital download", "redeem at", and the same in German, French, Spanish, Italian, Dutch and Japanese), no negation in the same sentence ("no download card"), and does not only describe distribution elsewhere ("also available on Bandcamp") unless it also names something physical (a card, a code, a sticker).
- **Formats.** If no sentence counts, a digital `File` entry next to the vinyl, or format text that mentions a download, also counts.
- **Where it hides.** Spots (card, sticker, inner sleeve, obi, gatefold, booklet, back cover, printed) come only from the sentence that mentions the code, and only when the sentence ties the code to that place.
- **Where to redeem.** The first link in the notes that looks like a redeem page. If the notes mention Bandcamp but give no link, `bandcamp.com/yum`.
- **Expiry.** A "valid until" date, kept as written. `Detector.parseDate` reads it strictly: numbers are day first, a two-digit year is 20xx, month first only when day first is impossible (12/31/20), ISO and worded dates as written, a month or year alone means the end of it. Impossible dates and years before 1990 are ignored, and an unreadable date never counts as expired.

The detector is tested with real false positives in `Tests/DetectionTests.swift`.

## Verdicts

`CodeIndex.verdict(for:)` gives one of four answers. The first rule that fits wins:

1. **Code confirmed**: the release is in the index.
2. **Not checked yet**: the release id is newer than the newest release in the index. With a token, the app checks it live (one signed Discogs call per release); without one, or if Discogs refuses the token, it stays Not checked yet and offers Connect Discogs.
3. **No sign of a code**: the release has no year, or is from before 2006. Download cards are a late-2000s habit.
4. **Code likely**: another vinyl pressing of the same album (same master) is in the index, or the label put a code in at least half of its vinyl releases that year (and made at least five).
5. Otherwise **No sign of a code**.

A CSV export has no master ids, so the sister-pressing rule doesn't apply to a CSV crate.

The detail view also shows hints that are not verdicts: how many of the label's other vinyl releases have a code, and the two redeem sites the label's notes name most often, with counts.

## Your marks

`Marks.apply` in `Sources/Core/Marks.swift` lets your own copy win:

- **Found a code** makes any record confirmed for you.
- **No code in mine** makes it "no sign".
- **An address off your card** fills in the redeem link when the notes don't give one.

Marks also drive contributions. A code Discogs doesn't mention, or an address it lacks, becomes a line for the release notes (`Correction.discogsNote` and `addressNote`), written so the detector reads it back with the same spot and link. A contribution moves from "Not on Discogs yet" to "Goes live with next month’s index" when you open the edit page, and to "Live for everyone" once the index reads it from Discogs.

**File › Export Corrections…** writes the marks that disagree with the index as JSON lines (release data only). See [corrections/README.md](../corrections/README.md) for how the monthly build merges them.

## The Mac app

A SwiftUI app for macOS 14 and later, with no third-party packages.

- **Collection.** With a personal access token (kept in the login Keychain) the app reads the collection 100 records per API call. With a CSV export it reads the file and needs no token, but gets no covers and no master ids.
- **Saved on your Mac** in `~/Library/Application Support/Unsleeved/`: `collection.json`, your marks in `state.json`, cached covers in `covers/`, and a downloaded `codes.sqlite`. A few settings (source, when the collection was read, the library folder) are in the app's user defaults.
- **Freshness.** A collection read through the API is read again once the last read is more than 6 hours old: when the app opens, and while it stays open. Live-checked notes follow the same schedule. Covers older than 6 hours are fetched again, and covers of records that left the collection are deleted. A CSV crate is your own file and is never re-read. If a re-read fails, the crate stays up with a quiet banner saying when it was read, and a Try again button; the app tries again on its own at most every 15 minutes. Only one read runs at a time.
- **Rate limits.** The client waits about one second between calls. On HTTP 429 it waits a minute and says so on screen, up to three times. When Discogs says only two calls are left in the window, it pauses 30 seconds.
- **Filing.** `LibraryFiler` takes a zip, a folder or loose audio files and puts the audio (plus cover art, booklet PDFs, cue and log files) into `<library>/Artist/Album (Year)/`. The library defaults to `~/Music/Unsleeved`. Code downloads are copied, so the zip stays in Downloads. Your own rips are moved, and an emptied folder or zip goes to the Trash. The app also suggests zips from the last 30 days in Downloads whose names match the album.
- **Index.** The app uses `codes.sqlite` from Application Support if there is one, else the copy bundled in the app. **Update Code Index** downloads `releases/latest/download/codes.sqlite` from the repository and only replaces the current index once the new file opens as a valid index.
- **Debug only.** `Snapshotter.swift` renders every screen, and the app icon, to PNG files (`--snapshot <dir>`). It is compiled into Debug builds only. The icon in `Resources/AppIcon.icns` is drawn by the app itself this way (`scripts/release.sh --icon`).

## Fixtures: the contract between Swift and TypeScript

The web version re-implements the detector, verdicts, marks and note lines in TypeScript (`web/src/shared/`). Swift is the source of truth. The fixtures keep the two equal:

| File | Pins down |
| --- | --- |
| `fixtures/detection-inputs.json` | Hand-picked notes and formats (input, edited by hand). |
| `fixtures/detection.json` | Those inputs plus 50 real notes from the dump, with what `Detector.detect` returns. |
| `fixtures/expiry.json` | Hand-picked expiry strings and every one in the index, with the day `parseDate` reads and whether it has passed at a fixed time. |
| `fixtures/verdicts.json` | Records with the verdict and reason `CodeIndex.verdict(for:)` gives. |
| `fixtures/index-subset.sql` | The slice of `codes.sqlite` those records need, so the web tests run on a tiny database. |
| `fixtures/marks.json` | Index verdicts plus marks, with what `Marks` answers. |
| `fixtures/notes.json` | Spots and addresses, with the Discogs note line. |

`unsleeved-fixtures` writes all of them except `detection-inputs.json`. `Tests/FixtureTests.swift` fails when the Swift rules move without the fixtures being regenerated, and the web tests (`web/test/*.test.ts`) fail until the TypeScript gives the same answers. [CONTRIBUTING.md](../CONTRIBUTING.md) has the steps.
