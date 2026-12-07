import { detect } from "../src/shared/detector";
import type { Format, Verdict } from "../src/shared/types";

export interface LiveOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onResult: (id: number, v: Verdict) => void;
  perMinute?: number;
  shouldStop?: () => boolean;
  /** The session lapsed (401): the run stops here. */
  onSignIn?: () => void;
  /** An id that couldn't be checked this time (404, other errors, offline, still rate-limited). */
  onFail?: (id: number) => void;
}

const WAIT_MS = 60_000;
/** Longest Retry-After we honour, so a strange header can't park the run for hours. */
const MAX_WAIT_MS = 10 * 60_000;
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Outcome =
  | { kind: "ok"; verdict: Verdict; limited: boolean }
  | { kind: "limited"; wait: number }
  | { kind: "skip" }
  | { kind: "signIn" };

/** A minute, or Discogs' Retry-After (seconds) when that is longer. */
function waitFor(res: Response): number {
  const secs = Number(res.headers.get("retry-after"));
  return Number.isFinite(secs) && secs > 0 ? Math.min(MAX_WAIT_MS, Math.max(WAIT_MS, secs * 1000)) : WAIT_MS;
}

/**
 * Release lookups through the worker's /api/release/<id>, which signs them with the visitor's
 * Discogs session (Discogs answers unsigned calls with 401). Paced at 24 a minute, well under
 * Discogs' 60 for signed calls. A 429 waits a minute, or Discogs' Retry-After when longer, and
 * retries that id once; if that is limited too, the id is left unchecked ("Not checked yet") and
 * the next id waits as long before its first call. A 401 ends the run: sign in again.
 */
export async function liveCheck(ids: number[], opts: LiveOptions): Promise<void> {
  const f = opts.fetch ?? fetch.bind(globalThis);
  const sleep = opts.sleep ?? realSleep;
  const gap = 60_000 / (opts.perMinute ?? 24);

  async function once(id: number): Promise<Outcome> {
    try {
      const res = await f(`/api/release/${id}`, { credentials: "same-origin" });
      const remaining = res.headers.get("x-discogs-ratelimit-remaining");
      if (res.status === 401) return { kind: "signIn" };
      if (res.status === 429) return { kind: "limited", wait: waitFor(res) };
      if (!res.ok) return { kind: "skip" };
      const body = (await res.json()) as { notes?: string | null; formats?: Format[] | null };
      const d = detect(body.notes ?? null, body.formats ?? []);
      return { kind: "ok", verdict: d ? { type: "confirmed", detection: d } : { type: "noSign" }, limited: remaining === "0" };
    } catch {
      return { kind: "skip" };
    }
  }

  let first = true;
  let cool = 0; // ms to wait before the next call: Discogs said slow down
  for (const id of ids) {
    if (opts.shouldStop?.()) return;
    if (!first) { await sleep(gap); if (opts.shouldStop?.()) return; }
    first = false;
    if (cool) { await sleep(cool); cool = 0; if (opts.shouldStop?.()) return; }
    let r = await once(id);
    if (r.kind === "limited") {
      await sleep(r.wait);
      if (opts.shouldStop?.()) return;
      r = await once(id);
    }
    if (opts.shouldStop?.()) return;
    if (r.kind === "signIn") { opts.onSignIn?.(); return; }
    if (r.kind === "ok") {
      opts.onResult(id, r.verdict);
      cool = r.limited ? WAIT_MS : 0;
    } else {
      if (r.kind === "limited") cool = r.wait;
      opts.onFail?.(id);
    }
  }
}
