# How the web version works

The web version answers the same questions as the Mac app in a browser: sign in with Discogs or drop the CSV export, see the crate, open a record, redeem the code, and add what Discogs is missing. It can't file downloads into a music folder; that stays a Mac app feature.

It is one Cloudflare Worker that serves the page as static files and answers a few API routes, plus a D1 database that holds the code index. To run your own copy, see [web/README.md](../web/README.md).

## Pieces

| Path | What it is |
| --- | --- |
| `web/src/worker/` | The Worker: routes, Discogs OAuth, sealed cookies, index lookups, security headers. |
| `web/src/shared/` | Ported rules used by both the Worker and the page: detector, marks, note lines, CSV parsing, types. |
| `web/page/` | The page: plain TypeScript and CSS, bundled with esbuild into `web/public/`. No UI framework. |
| `web/scripts/load-index.sh` | Loads `codes.sqlite` into D1. |
| `web/test/` | Vitest. Worker tests run in the Workers runtime; the rest run in Node. Many read `fixtures/`. |

## Routes

| Route | Method | What it does |
| --- | --- | --- |
| `/api/config` | GET | `{ "signIn": true }` when Discogs sign-in is set up on this server. |
| `/api/meta` | GET | The index's dump month, newest release id and code count. |
| `/api/verdicts` | POST | Verdicts for up to 100 records (ids, master ids, years, labels). Used for CSV crates. |
| `/api/label-hosts` | GET | Where a label's other codes were redeemed, from the index. |
| `/api/me` | GET | The signed-in Discogs username, or 401. |
| `/api/collection?page=n` | GET | One page (100 records) of the signed-in collection with verdicts, or 401. |
| `/api/release/<id>` | GET | One release's notes and formats for a live check, signed with the visitor's session, or 401. |
| `/auth/start` | GET | Starts Discogs sign-in. |
| `/auth/callback` | GET | Where Discogs sends the visitor back. |
| `/auth/out` | POST | Signs out (clears the session cookie). |

Anything else is a static file. A known route with the wrong method answers 405 with `Allow`.

## The index in D1

D1 holds the `codes`, `label_year`, `master_codes` and `meta` tables from `codes.sqlite`, unchanged, plus three indexes from `INDEX_SQL` in `web/src/worker/verdicts.ts` (label id and label name on `codes`, label name and year on `label_year`). A page of 100 records is answered with a few batched queries, never one query per record. The index meta is cached in the Worker for five minutes.

`load-index.sh` loads rows into side tables (`codes_new` and so on) and swaps them in with one final file, so a failed load leaves the previous index serving. See the comment at the top of the script for what is proven about the swap.

## Sign-in

Discogs uses OAuth 1.0a. The Worker signs requests with HMAC-SHA1 through WebCrypto.

1. `/auth/start` asks Discogs for a request token with `oauth_callback` set to `<PUBLIC_ORIGIN>/auth/callback`, checks that Discogs confirmed the callback, keeps the token secret in a short-lived cookie (10 minutes) and redirects to Discogs.
2. `/auth/callback` checks the returning token against that cookie, swaps it for an access token, reads the username and sets the session cookie. The short-lived cookie is cleared whatever happens.
3. `/auth/out` clears the session cookie.

`PUBLIC_ORIGIN` decides where Discogs sends people back. Without it, sign-in only works on `127.0.0.1`, `localhost` or `[::1]`, using the request's own address. On any other host sign-in counts as not configured: `/api/config` says `signIn: false`, `/auth/start` answers 503, and `/api/me`, `/api/collection` and `/api/release/<id>` answer 401. The page then offers the CSV path only.

When a sign-in navigation fails, the browser gets a small HTML page with one plain sentence and a link home. `fetch()` callers get JSON.

## Sealed cookies

There is no user database. The Discogs access token, its secret and the username live in the visitor's own browser, in an encrypted cookie.

- **Names.** `__Host-uns_oauth` (during sign-in) and `__Host-uns_session`. Both are `HttpOnly; Secure; SameSite=Lax; Path=/`, and the `__Host-` prefix means a sibling subdomain can't set or shadow them.
- **Encryption.** AES-256-GCM with a key derived from the `SESSION_KEY` secret by HKDF-SHA256. Each value is bound to its purpose ("oauth" or "session") as additional data, so one cookie never opens as the other.
- **Age.** Each value carries its issue time. Sessions older than 30 days, and sign-in cookies older than 10 minutes, don't open.
- **Key strength.** `SESSION_KEY` must be at least 32 bytes, as base64 or hex, and not obviously repetitive. A weak or missing key means sign-in is not configured.
- **Stateless.** Signing out clears the cookie in that browser, but the server keeps no list of sessions, so a copied cookie keeps working until it is 30 days old. Changing `SESSION_KEY` signs everyone out.
- If Discogs answers 401 for a session (access revoked, say), the session cookie is cleared and the page offers sign-in again.

## The crate lives in the browser

- **Signed in.** The page asks for `/api/collection?page=1`, `page=2` and so on, one at a time. Each request makes one signed Discogs call and returns those 100 records with their verdicts. The Worker doesn't cache or store them.
- **CSV.** The page parses the export in the browser and posts only release ids, years and labels to `/api/verdicts`, 100 at a time. Titles, artists and dates never leave the browser. As on the Mac, a CSV has no master ids or covers. A CSV crate gets no live checks (below).
- **Kept in IndexedDB.** The record list, verdicts, live-check results and your marks (found it, no code in mine, spot, card address, sent to Discogs, unsleeved) are saved in the browser's IndexedDB, so a second visit opens the crate at once. **Forget this crate** clears it. In a private window that refuses storage, the crate lasts for the visit only.
- **Freshness.** A crate read through sign-in is read again once the last read is more than 6 hours old: on open, and while the page stays open. A failed quiet refresh is tried again at most every 15 minutes. A CSV crate is your own file and is never re-read. If the re-read fails, the crate stays as it was with a line saying so, and the header says when it was read.
- **Covers.** Shown straight from Discogs' image servers (`i.discogs.com` and friends). The page doesn't store them.

## Live checks

Releases newer than the index (`id` above `max_release_id`) are checked live, and only when you are signed in, because Discogs answers unsigned release lookups with 401.

- The page asks the Worker for `GET /api/release/<id>`, paced at 24 a minute. The Worker makes one Discogs call signed with your own session (Discogs allows 60 signed calls a minute) and passes back only the release's notes and formats, plus Discogs' `x-discogs-ratelimit-remaining`. Nothing is cached or stored, and the answer is `private, no-store`.
- The page runs the ported detector on the notes and keeps the answer with its time. A 429 waits a minute, or Discogs' `Retry-After` when that is longer (the Worker passes it on), and retries once. If the retry is limited too, the next release waits as long before its first call. A 401 ends the run and the page offers sign-in again. Signing out stops a run at once, even one waiting out a 429.
- A release whose check fails (404, a Discogs error, offline, still rate-limited) is left alone for 15 minutes before it is tried again.
- Answers older than 6 hours are checked again (on open and while the page stays open), and once a monthly index covers a release, the index verdict takes over. An answer that is older than 6 hours and couldn't be checked again goes, signed in or not, and the record shows the index's line again.
- **Not signed in** (a CSV crate, or signed out): the page never calls Discogs. These records keep the index's "Added to Discogs after the <month> index" with a line asking you to sign in with Discogs to check them, or saying sign-in isn't switched on here.
- **From a CSV crate**, that sign-in link brings you back to your collection read from Discogs, with your marks kept (they are stored by release id). If you come back without signing in, the CSV crate stays as it was. A CSV crate is never swapped for the Discogs collection otherwise.

## Security headers

Every response, from the Worker or as a static file (`web/public/_headers`), carries:

- a Content Security Policy that allows only our own script and stylesheet, images from Discogs' image hosts, and `fetch` to our own routes (the page never calls Discogs directly);
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` with `frame-ancestors 'none'`, and a minimal `Permissions-Policy`.

Responses that depend on who is signed in (`/api/me`, `/api/collection`, `/api/release/<id>`, everything under `/auth/`) are sent with `Cache-Control: private, no-store`.

## Keeping it equal to the Mac app

The detector, marks, note lines and expiry dates in `web/src/shared/` are ports of the Swift code. The web tests read the same `fixtures/` files that `unsleeved-fixtures` writes from Swift, and verdicts are checked against `fixtures/index-subset.sql` and `fixtures/verdicts.json`. See [architecture.md](architecture.md#fixtures-the-contract-between-swift-and-typescript).
