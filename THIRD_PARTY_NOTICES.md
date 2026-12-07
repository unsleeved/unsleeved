# Third-party notices

Unsleeved itself is MIT licensed (see `LICENSE`). This file lists what else it uses.

## Mac app

The Mac app has no third-party packages. It uses only Apple's system frameworks and the SQLite that ships with macOS.

## Web version (`web/`)

The web version has no runtime dependencies. The page and the Worker are our own code, bundled with esbuild. Everything below is used to build and test it, and none of it ships in the page or the Worker bundle.

Direct dependencies, read from `web/node_modules/*/package.json` at the pinned versions in `web/package.json`:

| Package | Version | Licence |
| --- | --- | --- |
| @cloudflare/vitest-plugin | 1.10.4 | MIT |
| @cloudflare/workers-types | 5.20261203.1 | MIT OR Apache-2.0 |
| esbuild | 0.28.2 | MIT |
| happy-dom | 21.0.4 | MIT |
| tsx | 4.23.15 | MIT |
| typescript | 5.9.3 | Apache-2.0 |
| vitest | 4.1.12 | MIT |
| wrangler | 4.171.1 | MIT OR Apache-2.0 |

Transitive dependencies: we scanned every package in `web/node_modules` (including nested ones). Almost all are MIT (108), Apache-2.0 (8), MIT OR Apache-2.0 (5), ISC (3), BSD-2-Clause (3) or BSD-3-Clause (2). Four are different, and all four are installed only as part of the development tools (wrangler and vitest), never in what we publish:

- `@img/sharp-libvips-darwin-arm64` 1.3.4: LGPL-3.0-or-later (a prebuilt image library used by wrangler's local emulator)
- `lightningcss` and `lightningcss-darwin-arm64` 1.33.0: MPL-2.0
- `@speed-highlight/core` 1.2.24: CC0-1.0

Run `npm ci` in `web/` and read the licence files in `node_modules` for the full texts.

## Python distiller (`distill/`)

The distiller uses only the Python standard library.

## Data and services

- **Discogs data.** The monthly index is built from the Discogs data dump, which Discogs releases under CC0 1.0 (public domain dedication). See https://data.discogs.com.
- **Discogs API.** The apps call the Discogs API with each person's own token or sign-in and follow the Discogs API Terms of Use (https://support.discogs.com/hc/en-us/articles/360009334593-API-Terms-of-Use).
- **Trademark.** This application uses Discogs' API but is not affiliated with, sponsored or endorsed by Discogs. 'Discogs' is a trademark of Zink Media, LLC.
