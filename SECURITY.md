# Security

## Reporting a problem

Please report security problems privately through GitHub's private vulnerability reporting on this repository: open the **Security** tab and choose **Report a vulnerability**, or go straight to [the report form](https://github.com/unsleeved/unsleeved/security/advisories/new). Don't open a public issue.

Tell us what you found, how to reproduce it, and what someone could do with it. We'll answer in the report, keep you posted while we fix it, and credit you in the advisory if you'd like.

## Supported versions

We fix security problems in the latest release only. Unsleeved is at 0.1, so please update before you report.

| Version | Supported |
| --- | --- |
| 0.1.x (latest) | Yes |
| Anything older | No |

## Scope

In scope:

- The Mac app (`Sources/`), including how it stores the Discogs token and handles downloaded files.
- The web version (`web/`): the Worker, sign-in, the sealed cookies, security headers and the page.
- The index build and release workflows (`distill/`, `scripts/`, `.github/workflows/`), including anything that could put a tampered `codes.sqlite` or app in a release.

Out of scope:

- Discogs itself, and the redeem sites that download codes point to. Report those to their owners.
- Someone else's self-hosted copy of the web version, unless the problem is in our code.
- Problems that need someone to already control your Mac or your browser.

## What we store, and where

| What | Where | Notes |
| --- | --- | --- |
| Discogs personal access token (Mac) | Your login Keychain | Deleted with **Disconnect Discogs**. |
| Your collection, covers and marks (Mac) | `~/Library/Application Support/Unsleeved/` on your Mac | Covers are for display only and refreshed with the collection. |
| Discogs access token and username (web) | An encrypted, `HttpOnly`, `Secure` cookie in your browser | AES-256-GCM, key derived from the server's `SESSION_KEY`, valid for 30 days. The server keeps no copy. |
| Your crate and marks (web) | Your browser's IndexedDB | **Forget this crate** deletes it. |
| The code index | The app, and the web version's D1 database | Public data from the Discogs CC0 dump. |

The server keeps no user accounts, sessions or collections. Because sessions are stateless, signing out clears the cookie in that browser but can't revoke a copied cookie before it expires; rotating `SESSION_KEY` signs everyone out. More in [docs/web.md](docs/web.md).

## Unsigned builds

The Mac app is not signed with an Apple Developer ID or notarised yet. Each release has a SHA-256 checksum file; check your download against it (see the [README](README.md#download-and-install)).
