import { describe, expect, test } from "vitest";
import marks from "../../fixtures/marks.json";
import {
  applyMarks, contribution, contributionKind, correction, correctionsJSONL, isNews, noteFor, normaliseAddress,
} from "../src/shared/marks";
import type { RecordState, Verdict, VinylRecord } from "../src/shared/types";

const empty: RecordState = {
  redeemed: false, foundIt: null, spot: null, redeemAt: null, redeemedOn: null, sentToDiscogs: null, sentWhat: null,
};

describe("marks match Swift", () => {
  test.each(marks.map((c, i) => [i, c] as const))("case %i", (_i, c) => {
    const said = c.indexSaid as Verdict;
    const st = (c.state ?? empty) as RecordState;
    const e = c.expected;
    expect(applyMarks(said, c.state as RecordState | null)).toEqual(e.verdict);
    expect(contributionKind(said, st)).toBe(e.contributionKind);
    expect(contribution(said, st)?.status ?? null).toBe(e.contribution);
    expect(noteFor(said, st)).toBe(e.discogsNote);
    expect(isNews(st, said)).toBe(e.isNews);
    if (e.isNews) expect(correction(c.record as VinylRecord, st, said, "2026-12-07")).toEqual(e.correction);
    else expect(e.correction).toBeNull();
  });
});

test("sent contribution carries its date", () => {
  const said: Verdict = { type: "noSign" };
  const st = { ...empty, foundIt: true, sentToDiscogs: "2026-12-01", sentWhat: "code" as const };
  expect(contribution(said, st)).toEqual({ status: "sent", on: "2026-12-01" });
});

test("normaliseAddress", () => {
  expect(normaliseAddress("bandcamp.com/yum")).toBe("https://bandcamp.com/yum");
  expect(normaliseAddress("  https://x.y ")).toBe("https://x.y");
  expect(normaliseAddress("")).toBe("");
});

test("correctionsJSONL", () => {
  const c = marks.find((m) => m.expected.correction)!.expected.correction as never;
  const out = correctionsJSONL([c, c]);
  expect(out.endsWith("\n")).toBe(true);
  expect(out.trim().split("\n").map((l) => JSON.parse(l))).toEqual([c, c]);
});
