import { describe, expect, it } from "vitest";
import { dropCovered, dropStaleLive, isStale, liveToCheck, needsReread, readFromLine, SIX_HOURS } from "../page/fresh";
import { verdictOf, type Crate } from "../page/store";
import type { VinylRecord } from "../src/shared/types";

const NOW = 1_800_000_000_000;
const rec = (id: number) => ({ id, title: "t", artist: "a", labels: [], year: null, formatSummary: "", dateAdded: null }) as unknown as VinylRecord;
const crate = (over: Partial<Crate> = {}): Crate => ({
  source: "discogs", user: "digger", records: [rec(10), rec(900), rec(901), rec(902)], indexVerdicts: {}, live: {}, states: {},
  meta: { dump: "December 2026", maxReleaseID: 500 }, readAt: NOW, ...over,
});

describe("isStale", () => {
  it("is stale after six hours, and when nothing was recorded", () => {
    expect(isStale(NOW - SIX_HOURS, NOW)).toBe(false);
    expect(isStale(NOW - SIX_HOURS - 1, NOW)).toBe(true);
    expect(isStale(undefined, NOW)).toBe(true);
    expect(isStale(null, NOW)).toBe(true);
  });
});

describe("needsReread", () => {
  it("re-reads a signed-in crate older than six hours", () => {
    expect(needsReread(crate({ readAt: NOW - SIX_HOURS - 1 }), NOW)).toBe(true);
    expect(needsReread(crate({ readAt: NOW - 1000 }), NOW)).toBe(false);
    expect(needsReread(crate({ readAt: undefined }), NOW)).toBe(true);
  });
  it("never re-reads a CSV crate on its own", () => {
    expect(needsReread(crate({ source: "csv", user: null, readAt: null }), NOW)).toBe(false);
  });
});

describe("liveToCheck", () => {
  it("lists new releases with no note yet, and notes older than six hours", () => {
    const c = crate({
      live: { 900: { type: "noSign" }, 901: { type: "noSign" } },
      liveAt: { 900: NOW - 1000, 901: NOW - SIX_HOURS - 5 },
    });
    expect(liveToCheck(c, true, NOW)).toEqual([901, 902]);
  });
  it("treats a note with no time as old, and does nothing without the index's newest id", () => {
    expect(liveToCheck(crate({ live: { 900: { type: "noSign" } } }), true, NOW)).toEqual([900, 901, 902]);
    expect(liveToCheck(crate({ meta: null }), true, NOW)).toEqual([]);
  });
  it("checks nothing when not signed in: Discogs only answers signed calls", () => {
    expect(liveToCheck(crate(), false, NOW)).toEqual([]);
    const csv = crate({ source: "csv", user: null, readAt: null, live: { 900: { type: "noSign" } }, liveAt: { 900: NOW - SIX_HOURS - 1 } });
    expect(liveToCheck(csv, false, NOW)).toEqual([]);
  });
});

describe("dropStaleLive", () => {
  it("drops live notes older than six hours, which can't be checked again without sign-in", () => {
    const c = crate({
      live: { 900: { type: "noSign" }, 901: { type: "noSign" }, 902: { type: "noSign" } },
      liveAt: { 900: NOW - 1000, 901: NOW - SIX_HOURS - 5 },
    });
    expect(dropStaleLive(c, NOW)).toBe(true);
    expect(Object.keys(c.live)).toEqual(["900"]);
    expect(Object.keys(c.liveAt!)).toEqual(["900"]);
    expect(verdictOf(c, 901)).toEqual({ type: "unknown", reason: "Not checked yet" });
    expect(dropStaleLive(c, NOW)).toBe(false);
  });
});

describe("readFromLine", () => {
  it("says it in plain words", () => {
    expect(readFromLine(NOW - 10_000, NOW)).toBe("Read from Discogs just now");
    expect(readFromLine(NOW - 60_000, NOW)).toBe("Read from Discogs 1 minute ago");
    expect(readFromLine(NOW - 25 * 60_000, NOW)).toBe("Read from Discogs 25 minutes ago");
    expect(readFromLine(NOW - 3 * 3600_000, NOW)).toBe("Read from Discogs 3 hours ago");
    expect(readFromLine(NOW - 50 * 3600_000, NOW)).toBe("Read from Discogs 2 days ago");
  });
});

describe("dropCovered", () => {
  it("drops live notes for releases the index now covers, so the index verdict takes over", () => {
    const c = crate({
      live: { 10: { type: "noSign" }, 500: { type: "noSign" }, 900: { type: "noSign" } },
      liveAt: { 10: NOW, 500: NOW, 900: NOW },
    });
    expect(dropCovered(c)).toBe(true);
    expect(Object.keys(c.live)).toEqual(["900"]);
    expect(Object.keys(c.liveAt!)).toEqual(["900"]);
    expect(dropCovered(c)).toBe(false);
  });
  it("keeps everything while the index's newest id is unknown", () => {
    const c = crate({ meta: null, live: { 10: { type: "noSign" } } });
    expect(dropCovered(c)).toBe(false);
    expect(Object.keys(c.live)).toEqual(["10"]);
  });
  it("lets the index verdict show through", () => {
    const c = crate({ live: { 10: { type: "noSign" } }, indexVerdicts: { 10: { verdict: { type: "likely", reason: "x" }, labelCoded: 1 } } });
    expect(verdictOf(c, 10).type).toBe("noSign");
    dropCovered(c);
    expect(verdictOf(c, 10).type).toBe("likely");
  });
});
