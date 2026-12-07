# Changelog

All notable changes to Unsleeved are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the version numbers follow [Semantic Versioning](https://semver.org/).

The code index has its own monthly releases (`index-YYYYMM`) and is not listed here.

## [Unreleased]

Nothing yet.

## [0.1.0] - 2026-12-07

The first public release.

### Mac app

- Reads your Discogs collection with a personal access token (kept in the Keychain) or a CSV export.
- Checks every release against the monthly code index and gives a verdict: code confirmed, code likely, no sign, or not checked yet. Releases newer than the index are checked live.
- Shows the proof from the release notes, where the code hides, any expiry date, and where to redeem it, including the sites the label's other notes name.
- Your own marks win: found a code, no code in mine, where it was, and the address off your card.
- Add it to Discogs: a ready-made line for the release notes and the release's edit page. Your Contributions tracks what's to add, waiting and live. Export Corrections writes them as JSON lines for `corrections/`.
- Files downloads and your own rips into `Artist/Album (Year)/` in a library folder for Roon, with a guide for adding it to Roon.
- Reads an API collection again once it is 6 hours old, on open and while the app stays open, and covers with it, as the Discogs API terms ask.
- Plain error messages with a next step, a notice while Discogs asks us to slow down, VoiceOver labels, Command-F to search, and a layout that fits a 13-inch screen.
- The required Discogs notice in the About window and the footers, and "Data provided by Discogs" linked to the release in every record's detail view.

### Web version

- The same crate in a browser, as a Cloudflare Worker with the index in D1, for self-hosting.
- Discogs sign-in (OAuth 1.0a) with encrypted, purpose-bound, 30-day `__Host-` cookies and no server-side storage, or a CSV export with no sign-in.
- The crate and your marks are kept in your browser's IndexedDB. Releases newer than the index are checked from the browser.
- Security headers on every response, keyboard and screen reader support, and a layout for phones.

### Index and project

- `distill/` streams the Discogs CC0 monthly dump and builds `codes.sqlite` with the app's own detector, merging collectors' corrections. A monthly workflow publishes it.
- Shared fixtures keep the Swift rules and the TypeScript port equal.
- CI for the Mac app, the web version and the distiller; a release workflow that builds an unsigned disk image with a checksum.

[Unreleased]: https://github.com/unsleeved/unsleeved/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/unsleeved/unsleeved/releases/tag/v0.1.0
