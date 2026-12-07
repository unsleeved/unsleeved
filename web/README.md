# Unsleeved for the web

The same crate as the Mac app, in a browser: sign in with Discogs or drop the CSV export, see which records came with a download code, where it hides and where to redeem it, and add what Discogs is missing. It doesn't file downloads into a music folder; that stays a Mac app feature.

It is a Cloudflare Worker that serves a small TypeScript page and answers a few API routes, with the code index in a D1 database. Your crate stays in your browser. How it works inside: [docs/web.md](../docs/web.md).

This page is about running your own copy, locally or on Cloudflare.

## What you need

- Node.js 22 (what CI uses) and npm.
- Python 3, which `scripts/load-index.sh` uses to turn the index into SQL.
- A code index, `codes.sqlite`. Download the newest one, or build it yourself ([distill/README.md](../distill/README.md)). From the repository root:

  ```bash
  mkdir -p out
  curl -L -o out/codes.sqlite https://github.com/unsleeved/unsleeved/releases/latest/download/codes.sqlite
  ```

  `scripts/load-index.sh` reads `out/codes.sqlite` at the repository root unless you set `INDEX=path/to/codes.sqlite`.
- For Discogs sign-in: a Discogs account and an app registered with Discogs (below). Without one the site still works with CSV exports.
- To put it online: a Cloudflare account.

All other commands on this page run in `web/`.

## Run it on your Mac

```bash
npm ci
cp .dev.vars.example .dev.vars      # then fill it in, see below
scripts/load-index.sh --local       # the index into the local D1 database (.wrangler/)
npm run dev                         # builds the page, serves http://127.0.0.1:8787
```

`.dev.vars` holds your local secrets and is ignored by git:

```bash
DISCOGS_KEY=...        # from your Discogs app
DISCOGS_SECRET=...     # from your Discogs app
SESSION_KEY=...        # output of: openssl rand -base64 32
```

Leave `PUBLIC_ORIGIN` out locally: on `127.0.0.1` and `localhost` the Worker uses the request's own address.

**Use Chrome or Firefox for local sign-in.** The session cookie is `Secure`, and Safari doesn't send `Secure` cookies back over `http://127.0.0.1`, so sign-in seems to do nothing there. Chrome and Firefox treat `127.0.0.1` and `localhost` as secure.

## Tests

```bash
npm run typecheck
npm test
npm run build:page
```

The Worker tests run inside the Workers runtime (through `@cloudflare/vitest-plugin`), which needs to open a local port. The rest run in Node. Many tests read the shared `../fixtures/`; see [CONTRIBUTING.md](../CONTRIBUTING.md) before changing detection or verdict logic.

## Register a Discogs app

1. Open [discogs.com/settings/developers](https://www.discogs.com/settings/developers) and create an application. Discogs' naming policy doesn't allow "Discogs" in the app's name.
2. Set the **Callback URL** to `https://<your-host>/auth/callback` for your site, or `http://127.0.0.1:8787/auth/callback` for local use. A separate app for local testing keeps the two apart.
3. Copy the **Consumer Key** and **Consumer Secret**. They become `DISCOGS_KEY` and `DISCOGS_SECRET`.

Your app's use of the API falls under the [Discogs API Terms of Use](https://support.discogs.com/hc/en-us/articles/360009334593-API-Terms-of-Use). [docs/discogs-terms.md](../docs/discogs-terms.md) says how the code follows them.

## Put it on Cloudflare

```bash
npx wrangler login
npx wrangler d1 create unsleeved              # prints the database_id
cp wrangler.example.jsonc wrangler.production.jsonc
```

Edit `wrangler.production.jsonc`:

- `name`: your Worker's name. It is served at `<name>.<your-subdomain>.workers.dev` until you add a domain.
- `database_id`: the id `wrangler d1 create` printed.
- `PUBLIC_ORIGIN`: where people open the site, with `https://` and no path, for example `https://unsleeved.example.com`. Discogs sends people back to `<PUBLIC_ORIGIN>/auth/callback`, so it must match the callback host in your Discogs app. Only `https` works here (plain `http` only on `127.0.0.1` or `localhost`).

Then build, deploy, add the secrets and load the index:

```bash
npm run build:page
npx wrangler deploy --config wrangler.production.jsonc

npx wrangler secret put DISCOGS_KEY --config wrangler.production.jsonc
npx wrangler secret put DISCOGS_SECRET --config wrangler.production.jsonc
openssl rand -base64 32        # paste the output into the next prompt
npx wrangler secret put SESSION_KEY --config wrangler.production.jsonc

scripts/load-index.sh --remote --config wrangler.production.jsonc
```

`SESSION_KEY` must be at least 32 random bytes, as base64 or hex. A passphrase is not enough: a missing, short or repetitive key turns sign-in off. Don't reuse the local key.

**Let the first remote load finish before you share the site.** Until it does, the Worker has no index to answer from.

Each month, download the new `codes.sqlite` and run the same `load-index.sh --remote` line again.

### Cloudflare's Free plan

Checked against Cloudflare's docs on 7 December 2026; they may have changed since.

- **Workers Free**: 100,000 requests a day, 10 ms CPU time per request, 50 subrequests per request. Each of our API requests makes at most one call to Discogs and a few batched D1 queries.
- **D1 Free**: 500 MB per database, 5 GB per account, 5 million rows read and 100,000 rows written a day, reset at 00:00 UTC. Over a daily limit, queries fail until the reset.

The index itself is small (about 12 MB), but loading it writes about 157,000 rows (December 2026: 83,640 codes, 28,905 label-year rows and 44,414 master rows), plus index entries. That is more than the Free plan's 100,000 rows written a day, so a remote load is unlikely to finish on the Free plan. We haven't tried it. Plan for the Workers Paid plan, at least while you load the index, and check Cloudflare's current [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/).

## How loading the index works

`scripts/load-index.sh --local|--remote [more wrangler d1 execute flags]`

1. It drops leftovers of an earlier run (`<table>_old`, `<table>_new`).
2. It loads every row into side tables (`codes_new`, `label_year_new`, `master_codes_new`, `meta_new`), in files of 5,000 lines.
3. One last file swaps them in: live tables become `<table>_old`, the new ones become live, the extra indexes from `INDEX_SQL` in `src/worker/verdicts.ts` are created, and the old tables are dropped.

A failure in steps 1 or 2 leaves the live index as it was. What we know about step 3:

- **Local:** wrangler runs the file as one D1 batch, which is one transaction. We injected a failure between the renames and the whole file rolled back.
- **Remote:** wrangler sends the file through D1's import API and prints that a failed execution leaves the database in its original state. D1's own docs don't promise this, and we haven't tried a failing remote swap. If one is ever left half done, the data is in `<table>_old` or `<table>_new`: run the script again.

Extra flags go straight to `wrangler d1 execute`, for example `--config wrangler.production.jsonc`, or `--persist-to <dir>` for a scratch local database.

## Sign-in, cookies and sessions

- **Not configured** (no Discogs key or secret, a weak `SESSION_KEY`, or no `PUBLIC_ORIGIN` on a public host): `/api/config` answers `{"signIn":false}`, the page offers only the CSV path, `/auth/start` answers 503, and `/api/me`, `/api/collection` and `/api/release/<id>` answer 401.
- **Cookies**: `__Host-uns_oauth` lives for 10 minutes during sign-in. `__Host-uns_session` holds the sealed Discogs access token and username for up to 30 days. Both are `HttpOnly`, `Secure`, `SameSite=Lax`.
- **Stateless sessions**: the server keeps no session list. Signing out clears the cookie in that browser, but a copied cookie keeps working until it is 30 days old. Rotating `SESSION_KEY` (`wrangler secret put SESSION_KEY` with a new value) signs everyone out.
- If Discogs stops accepting a session's token (someone revoked the app's access), the Worker clears the cookie and the page asks to sign in again.

## What your server keeps

Nothing about your visitors. The Worker reads each page of a collection from Discogs and passes it to the visitor's browser; the crate and marks are saved in that browser's IndexedDB. The D1 database holds only the public code index. The code logs nothing but unhandled errors (`console.error`, without request bodies), which you see with `wrangler tail` or Workers Logs if you turn them on. Cloudflare's own request logs follow your account settings.

## Files

| File | What it is |
| --- | --- |
| `wrangler.jsonc` | Local development and tests (`database_id: "local"`). Leave it as it is. |
| `wrangler.example.jsonc` | A template for your own deployment. |
| `.dev.vars.example` | A template for your local secrets. |
| `public/_headers` | Security headers for static files; `src/worker/headers.ts` has the same for Worker responses, and a test keeps them in step. |
| `scripts/compare.ts` | Posts the Mac app's saved collection to a local dev server and compares every verdict with a Mac snapshot report. A check for maintainers. |
