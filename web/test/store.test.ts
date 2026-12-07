import { describe, expect, it } from "vitest";
import { openStore, verdictOf, type Crate } from "../page/store";

const crate = (over: Partial<Crate> = {}): Crate => ({
  source: "csv", user: null, records: [], indexVerdicts: {}, live: {}, states: {}, meta: { dump: "d", maxReleaseID: 10 }, ...over,
});

describe("openStore", () => {
  it("falls back to memory when there is no indexedDB", async () => {
    expect((globalThis as { indexedDB?: unknown }).indexedDB).toBeUndefined();
    const s = await openStore();
    expect(s.persistent).toBe(false);
    expect(await s.load()).toBeNull();
    await s.save(crate({ user: "me" }));
    expect((await s.load())?.user).toBe("me");
    await s.forget();
    expect(await s.load()).toBeNull();
  });
});

describe("verdictOf", () => {
  const idx = { 1: { verdict: { type: "noSign" } as const, labelCoded: 0 } };
  it("prefers live, then the index, then marks", () => {
    const live = { type: "likely", reason: "r" } as const;
    expect(verdictOf(crate({ indexVerdicts: idx, live: { 1: live } }), 1)).toEqual(live);
    expect(verdictOf(crate({ indexVerdicts: idx }), 1).type).toBe("noSign");
    const states = { 1: { redeemed: false, foundIt: true, spot: "card", redeemAt: null, redeemedOn: null, sentToDiscogs: null, sentWhat: null } } as const;
    expect(verdictOf(crate({ indexVerdicts: idx, states: { ...states } }), 1).type).toBe("confirmed");
  });
  it("is unknown when the index has no entry", () => {
    expect(verdictOf(crate(), 99).type).toBe("unknown");
  });
});
