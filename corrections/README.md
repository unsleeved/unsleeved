# Corrections

Discogs notes miss plenty of download codes. When your copy disagrees with Unsleeved, mark it in the app
("Found a code" or "No code in mine"), then **File → Export Corrections…** and open a pull request adding the
`.jsonl` file here.

Each line is one release: release id, master, label, year, artist, title, whether a code was in your copy, where
it was and the redeem address. Nothing about you or your account is in it.

The monthly index build merges every file in this folder:

- **Found a code** on a release the index had no proof for: it joins the index as a collector report, and its
  sister pressings and label start counting it too.
- **An address** for a release Discogs already knew had a code fills in its redeem link (never replacing one the
  notes give).
- **No code in mine** is kept for review only. A secondhand copy can simply have lost its card.

[`example.jsonl`](example.jsonl) shows the format and is merged like any other file.
