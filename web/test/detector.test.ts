import { describe, expect, test } from "vitest";
import cases from "../../fixtures/detection.json";
import expiry from "../../fixtures/expiry.json";
import { detect, isExpired, parseExpiry } from "../src/shared/detector";
import type { Format } from "../src/shared/types";

type Case = { notes: string | null; formats: Format[]; expected: unknown };

describe("detect matches Swift", () => {
  test.each((cases as Case[]).map((c, i) => [i, c] as const))("case %i", (_i, c) => {
    expect(detect(c.notes, c.formats)).toEqual(c.expected);
  });
});

type ExpiryCase = { expiry: string; endsOn: string | null; expired: boolean; from: "hand" | "index" };
const expiryFixture = expiry as unknown as { now: string; cases: ExpiryCase[] };
const [ny, nm, nd, nh] = expiryFixture.now.match(/\d+/g)!.map(Number);
const fixtureNow = new Date(ny, nm - 1, nd, nh); // local time, no zone, as the fixture says
const ymd = (d: Date | null) =>
  d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : null;

describe("expiry dates match Swift (fixtures/expiry.json)", () => {
  test("the fixture is the size we expect", () => expect(expiryFixture.cases.length).toBe(221));
  test.each(expiryFixture.cases.map((c, i) => [i, c.expiry, c] as const))("case %i: %s", (_i, _s, c) => {
    const d = parseExpiry(c.expiry);
    expect(ymd(d)).toBe(c.endsOn);
    if (d) expect([d.getHours(), d.getMinutes(), d.getSeconds()]).toEqual([0, 0, 0]); // local midnight
    expect(isExpired(c.expiry, fixtureNow)).toBe(c.expired);
  });
  test("no date is never expired", () => {
    expect(isExpired(null, fixtureNow)).toBe(false);
    expect(isExpired("", fixtureNow)).toBe(false);
  });
});
