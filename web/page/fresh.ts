/**
 * Discogs' API terms: what we show from the API is at most six hours older than Discogs.
 * A crate read through sign-in is read again on open once it is that old, and live-checked
 * release notes older than that are checked again. Discogs only answers signed release
 * lookups, so live checks need sign-in: a CSV crate, or a signed-out one, gets none, and a
 * live note that can't be checked again goes once it is six hours old.
 */
import type { Crate } from "./store";

export const SIX_HOURS = 6 * 60 * 60 * 1000;

/** Nothing recorded counts as old: crates saved before the times were kept get one fresh read. */
export const isStale = (at: number | null | undefined, now = Date.now()): boolean =>
  at == null || now - at > SIX_HOURS;

/** A crate that came from Discogs sign-in and was read more than six hours ago. */
export const needsReread = (c: Crate, now = Date.now()): boolean =>
  c.source === "discogs" && !!c.user && isStale(c.readAt, now);

/** Signed in: records newer than the index with no live note yet, or one older than six hours. */
export function liveToCheck(c: Crate, signedIn: boolean, now = Date.now()): number[] {
  const max = c.meta?.maxReleaseID ?? 0;
  if (!signedIn || max <= 0) return [];
  return c.records
    .filter((r) => r.id > max && (!(r.id in c.live) || isStale(c.liveAt?.[r.id], now)))
    .map((r) => r.id);
}

/** Not signed in: live notes older than six hours go, since they can't be checked again. True when any went. */
export function dropStaleLive(c: Crate, now = Date.now()): boolean {
  let changed = false;
  for (const key of Object.keys(c.live)) {
    const id = Number(key);
    if (isStale(c.liveAt?.[id], now)) { delete c.live[id]; if (c.liveAt) delete c.liveAt[id]; changed = true; }
  }
  return changed;
}

/**
 * Once the monthly index covers a release (its id is at or below the index's newest), the index verdict
 * takes over: a live note would never be refreshed again but would still override it. Returns true when
 * anything was dropped.
 */
export function dropCovered(c: Crate): boolean {
  const max = c.meta?.maxReleaseID ?? 0;
  if (max <= 0) return false;
  let changed = false;
  for (const key of Object.keys(c.live)) {
    const id = Number(key);
    if (id <= max) { delete c.live[id]; if (c.liveAt) delete c.liveAt[id]; changed = true; }
  }
  return changed;
}

/** "Read from Discogs 3 hours ago". */
export function readFromLine(at: number, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - at) / 60_000));
  const hours = Math.round(mins / 60);
  const days = Math.round(hours / 24);
  const when = mins < 1 ? "just now"
    : mins < 60 ? `${mins} minute${mins === 1 ? "" : "s"} ago`
    : hours < 24 ? `${hours} hour${hours === 1 ? "" : "s"} ago`
    : `${days} day${days === 1 ? "" : "s"} ago`;
  return `Read from Discogs ${when}`;
}
