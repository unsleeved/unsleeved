# Demo collection

`collection.csv` is a small record collection you can use to try Unsleeved without a Discogs account. It has 55 real releases in the same format as a Discogs collection export (Collection → Export in your Discogs settings).

## What's in it

With the December 2026 code index, the crate shows:

- 25 records with a code confirmed. The code hides on a card, a sticker, the inner sleeve or a lyric insert, and some notes name the place to redeem it.
- 7 records where a code is likely, because the label put one in most of its vinyl that year.
- 22 records with no sign of a code, older classics among them.
- 1 release added to Discogs after the index was built. With a Discogs token the app checks it live; without one it waits as "not checked yet".

## Where the data comes from

Release ids, titles, artists, labels, catalog numbers, formats and years come from the Discogs monthly data dump, which Discogs publishes under CC0. The one release newer than the dump was matched through its public MusicBrainz link (also CC0). Data provided by Discogs. There are no cover images in this folder: CSV imports show the app's own printed-sleeve art.

The "Date Added" and "CollectionFolder" columns are made up, as they would be in anyone's export.

## Try it

- **Mac app:** on the welcome screen press **Import a CSV export** and pick `demo/collection.csv`.
- **Web page:** on the welcome screen press **Drop your CSV** (or drop the file on it) and pick the same file.

Nothing is sent anywhere: the file is read on your Mac or in your browser.
