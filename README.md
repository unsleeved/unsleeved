# Unsleeved

[![Latest release](https://img.shields.io/github/v/release/unsleeved/unsleeved?filter=v*&label=release&color=2E7C77)](https://github.com/unsleeved/unsleeved/releases/latest)
[![CI](https://github.com/unsleeved/unsleeved/actions/workflows/ci.yml/badge.svg)](https://github.com/unsleeved/unsleeved/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-2E7C77)](LICENSE)

**Your records came with free downloads. Let's go find them.**

Lots of vinyl from the last twenty years shipped with a download code: a card in the sleeve, a sticker on the shrink wrap, a code printed on the inner sleeve. Most of them never get redeemed. Unsleeved is a free, open-source Mac app for your Discogs collection (your crate, as the app calls it). It:

1. reads your collection, with a Discogs personal access token or the CSV export Discogs gives you,
2. checks every release against an index of the vinyl releases whose Discogs notes or formats say a download came with them (83,640 in the December 2026 index),
3. shows the proof, **where the code hides** (card, sticker, inner sleeve, obi, gatefold…) and **where to redeem it**,
4. lets you mark records as unsleeved once you've got the music, and pass what you found back to Discogs,
5. files what you download into one folder, as `Artist/Album (Year)/`, so **Roon** (or any player that watches a folder) picks it up.

There is also a [web version](#web-version) you can host yourself.

![The crate: records with a download code waiting, their covers and verdicts](docs/screenshots/crate.png)

## Download and install

Unsleeved needs **macOS 14 (Sonoma) or later**.

1. Download `Unsleeved.dmg` from the [latest release](https://github.com/unsleeved/unsleeved/releases/latest).
2. Open it and drag Unsleeved to Applications.

The app is not signed with an Apple Developer ID or notarised yet, so macOS stops it the first time:

1. Open Unsleeved once. macOS warns that it can't verify the app. Choose **Done**, not **Move to Trash**.
2. Open **System Settings › Privacy & Security**, scroll down, and click **Open Anyway** next to Unsleeved. Confirm.

On macOS 15 and later that is the only way in Finder. On macOS 14 you can also right-click the app and choose **Open**.

Or, in Terminal:

```bash
xattr -dr com.apple.quarantine /Applications/Unsleeved.app
```

Each release has a `Unsleeved.dmg.sha256` file. To check your download, put it next to the dmg and run `shasum -a 256 -c Unsleeved.dmg.sha256`.

The monthly code index releases attach the same app and checksum next to a newer `codes.sqlite`, so the latest release always has the newest of both. The app picks up the newer index with **File › Update Code Index**.

## First run

- **Connect Discogs** with a personal access token. Make one under [Settings › Developers](https://www.discogs.com/settings/developers) on Discogs and paste it in. The app reads your collection 100 records at a time, with covers.
- **Or import a CSV export.** On Discogs go to Collection › Export, download the CSV, and choose **Import a CSV export**. No token needed, but no covers, records newer than the index stay unchecked until you connect, and without Discogs master ids the "another pressing had a code" rule can't apply.

The app comes with the code index built in. **File › Update Code Index** gets the newest one; a new index is published every month.

## How it decides

| Verdict | Meaning |
| --- | --- |
| **Code confirmed** | The release notes or formats on Discogs say a download came with this pressing. The sentence is quoted, with a link to the release. |
| **Code likely** | Nothing on this pressing, but another vinyl pressing of the same album had a code, or the label put a code in at least half of its vinyl that year (out of five or more). |
| **No sign of a code** | Nothing on Discogs. Pressings from before 2006 land here unless their own notes mention a code. |
| **Not checked yet** | Added to Discogs after the index was built. With a token, the app checks it live. Without one it stays unchecked: Discogs only answers requests signed with a token. |

Open a record to see the proof, where to look (from the notes, or the usual hiding places when they don't say), any expiry date, and a redeem button. When the notes give no address, the app shows the sites the same label's other notes name, with counts. Drop the downloaded zip on the record to file it, or press **Look in my Downloads** to find a matching zip from the last 30 days.

## Your copy wins

- **Found a code** makes any record confirmed for you. Say where it was and type the address off the card.
- **No code in mine** turns it into "no sign".
- **Got the card? Add its address.** Most notes say there's a code but not where it redeems. The address on your card becomes your redeem button.
- **Digitised it yourself?** Drop your own rip on a record without a code and it moves into the library folder too.
- **Mark as unsleeved** once you have the music.

## Give it back

- **Add it to Discogs** copies one line for the release notes (written so the next index reads it back with the same spot and address) and opens the release's edit page. Discogs keeps the history and its voters check it, and the next monthly index carries it to everyone. **Your Contributions** shows what's to add, waiting and live.
- **File › Export Corrections…** writes the marks that disagree with the index as a `.jsonl` file with release data only. Add it to [`corrections/`](corrections/README.md) in a pull request and the next monthly index carries it.

## Roon

Your library folder is `~/Music/Unsleeved` unless you change it. In Roon, open **Settings › Storage**, press **Add Folder** and choose it. Roon watches it from then on. Running Roon on a NAS or Nucleus? Share the folder, or move it there: press **Roon folder** in the crate, then **Change…**.

Code downloads are copied, so the zip stays in Downloads. Your own rips are moved, and an emptied zip or folder goes to the Trash.

## Privacy

- Your token is stored in your login Keychain, nowhere else.
- Your collection, covers and marks stay on your Mac, in `~/Library/Application Support/Unsleeved/`.
- What goes to Discogs: your token, one request to learn your username, requests for your collection (one per 100 records), one request per release that is newer than the index, and cover images. Nothing else, and nothing to anyone else.
- What comes from GitHub: the code index, when you choose Update Code Index.
- **Disconnect Discogs** removes the token, the saved collection and the covers. Your marks stay.
- The web version keeps your crate in your browser (IndexedDB). The server only sets an encrypted sign-in cookie that stays in your browser, and never stores your collection.

## Fresh Discogs data

Discogs' terms ask that API data is never shown more than six hours older than Discogs.

- A collection read from Discogs is read again once the last read is more than 6 hours old: when you open the app, and while it stays open. Release notes checked live are checked again on the same schedule, and dropped after six hours if they can't be. The crate says when it was read.
- A CSV import is your own file, so it isn't re-read. Import a new export when your collection changes.
- If a refresh fails (you're offline or signed out, say), you still see your crate, with when it was read and a way to try again. The app tries again on its own at most every 15 minutes.

More in [docs/discogs-terms.md](docs/discogs-terms.md).

## Limitations and FAQ

**Why do my older records all say "no sign"?** Download cards became common in the late 2000s. Pressings from before 2006 rarely had one, so the app doesn't guess for them.

**Will the code still work?** We can't tell. The code is printed on your card, and nobody can check it before you try it. Some labels' download sites have closed.

**The app says "no sign", but I have a card.** Discogs notes miss plenty. Many labels slip a card into every record without anyone writing it down, so a quick look in the sleeve is worth it. Mark **Found a code** and consider adding it to Discogs.

**What about expired codes?** When the notes give a "valid until" date, the detail view shows it and warns once it has passed. Try anyway, then write to the label with a photo of the card. Dates are read day first (8.12.26 is 8 December 2026), and a two-digit year is 20xx. A date is read month first only when day first is impossible (12/31/20).

**How do I search?** Press Command-F, or click the search field. It searches artist, album and label.

**Other languages? Dark mode?** English only for now, and light mode only.

**Where did the icon come from?** The app draws it itself, in SwiftUI. A Debug build renders it to `Resources/AppIcon.icns` (`scripts/release.sh --icon`).

## Web version

[`web/`](web/README.md) is the same crate in a browser: sign in with Discogs or drop the CSV export, open a record, redeem, contribute. It runs on Cloudflare (a Worker and a D1 database) and you can host your own copy. It can't file downloads into a music folder; that stays a Mac app feature. Records added to Discogs after the index are checked live only when you sign in with Discogs (Discogs answers only signed lookups); with a CSV they show as "Added to Discogs after the index". How it works: [docs/web.md](docs/web.md).

## Build from source

You need Xcode 15.3 or later (the project uses Swift 5.10) and [XcodeGen](https://github.com/yonaskolb/XcodeGen).

```bash
brew install xcodegen
xcodegen generate
open Unsleeved.xcodeproj        # or build from the command line:
xcodebuild -project Unsleeved.xcodeproj -scheme Unsleeved -configuration Release -derivedDataPath build/dd build
```

A build without `Resources/codes.sqlite` has no index until you choose **Update Code Index**. `scripts/release.sh path/to/codes.sqlite` builds the app with an index inside and makes the disk image.

Tests: `xcodebuild -project Unsleeved.xcodeproj -scheme Unsleeved -destination 'platform=macOS' test`. More in [CONTRIBUTING.md](CONTRIBUTING.md), and how the pieces fit in [docs/architecture.md](docs/architecture.md).

## The index

Discogs publishes its whole database every month as a data dump under CC0. We stream it once, never saving it, and keep only what the app needs: about 12 MB. A GitHub Action rebuilds it every month and attaches it to a release. How to build it yourself, how long it takes and its schema: [distill/README.md](distill/README.md).

## Contributing

Bug reports, corrections and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and our [Code of Conduct](CODE_OF_CONDUCT.md). Security problems go through [SECURITY.md](SECURITY.md), not public issues.

## Licence and Discogs

Unsleeved is MIT licensed, © The Unsleeved contributors. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.

[Data provided by Discogs](https://www.discogs.com). The code index is built from the Discogs monthly data dump, which Discogs publishes under CC0.
