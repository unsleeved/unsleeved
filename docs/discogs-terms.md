# How we follow the Discogs API Terms of Use

Unsleeved uses the Discogs API and Discogs data. This page says how we follow the [Discogs API Terms of Use](https://support.discogs.com/hc/en-us/articles/360009334593-API-Terms-of-Use). We read them on 7 December 2026; the page said it was last updated on 27 May 2025. If the terms change, this page and the code should change with them. Please [open an issue](https://github.com/unsleeved/unsleeved/issues) if you spot a gap.

This is our reading of the terms, not legal advice. If you host your own copy of the web version, you are the one using the API with your own Discogs app, so read the terms yourself.

## Notice

Both apps and the README show this notice, word for word:

> This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.

On the Mac it is in the About window and in the footer of the welcome screen and the crate. On the web it is in the page footer.

The app's name does not use "Discogs". We only say "for your Discogs collection" as a plain description.

## Attribution next to the data

Every record's detail view says "Data provided by Discogs" next to the release data, linked to that release's page on discogs.com (`https://www.discogs.com/release/<id>`). The quoted release notes carry the same link. The links have no `rel="nofollow"`; the web page uses `rel="noopener"` only.

## Fresh data (6 hours)

The terms don't let us show API data that is more than six hours older than Discogs, or keep it longer than needed.

- A collection read through the API (Mac token or web sign-in) is read again once the last read is more than 6 hours old: when you open the app or page, and while it stays open. The crate says when it was read ("Read from Discogs 2 hours ago").
- Release notes checked live (for releases newer than the index) are checked again on the same schedule. They are dropped once the monthly index covers the release, and dropped after six hours when there is no token or sign-in to check them again.
- If a re-read fails, or you have signed out or removed your token, the crate stays on screen with when it was read and a way to try again or sign in. The terms make no exception for this. It is our choice: hiding your own records until you sign in again would only get in your way, so the crate shows its age instead. A quiet refresh that failed is tried again at most every 15 minutes.
- A collection imported from a CSV export is your own file, not API data, so it is not re-read.
- The code index is built from the monthly data dump, which Discogs publishes under CC0. It is not API data.

## Collections stay with their owner

The terms treat a user's collection as restricted user data: no passing it to third parties and no commercial use.

- **Mac app.** The collection is read with your own token and saved only on your Mac. The token is in your Keychain.
- **Web version.** The Worker passes each page of your collection from Discogs to your browser and keeps nothing. There is no database of users or collections; the crate is saved in your browser's IndexedDB. The only thing the server sets is your sealed sign-in cookie, which stays in your browser.
- **Corrections** you export hold release data only (release id, label, year, artist, title, what you found). Nothing about you or your account.
- We have no analytics, no ads and no tracking.

## Free

Unsleeved is free and open source under the MIT licence. We don't charge for the app, the index or the web version.

## User-Agent

Every request we make to Discogs says who we are: `Unsleeved/<version> +https://github.com/unsleeved/unsleeved` from the Mac app and the Worker, and `Unsleeved-distiller/<version> +…` when the index build downloads the dump. The web page never calls Discogs itself: its live checks go through the Worker, which sends our User-Agent.

## Rate limits

- **Mac app.** About one request a second. On HTTP 429 it waits a minute, shows "Discogs asked us to slow down", and tries again, up to three times. When Discogs reports only two requests left in the window, it pauses 30 seconds. The collection takes one call per 100 records.
- **Web, collection.** One signed Discogs call per page of 100 records, one page at a time. If Discogs answers 429, the page stops and says Discogs didn't answer.
- **Web, live checks.** Only when signed in: the page asks the Worker, which makes one call signed with the visitor's own session, paced at 24 a minute (Discogs allows 60 signed calls a minute). A 429 waits a minute, or Discogs' `Retry-After` when longer (the Worker passes it on), and retries once; if that is limited too, the next release waits as long first. A release that fails is not tried again for 15 minutes. A CSV crate, or a signed-out one, makes no live checks.

## Images

Cover images are for display only.

- **Mac app.** Covers are cached on your Mac so the crate can show them. They are fetched again with the collection when they are more than 6 hours old, deleted when the record leaves your collection, and deleted when you disconnect Discogs.
- **Web version.** Covers load straight from Discogs' image servers. We don't store or proxy them.

## The index

The code index comes from the Discogs monthly data dump, under CC0. Building it streams the dump once and never calls the API. See [distill/README.md](../distill/README.md).
