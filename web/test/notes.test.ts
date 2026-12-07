import { describe, expect, test } from "vitest";
import fixtures from "../../fixtures/notes.json";
import { addressNote, discogsNote } from "../src/shared/notes";
import type { Spot } from "../src/shared/types";

describe("discogsNote matches Swift", () => {
  test.each(fixtures.discogsNote.map((c, i) => [i, c] as const))("case %i", (_i, c) => {
    expect(discogsNote(c.spot as Spot | null, c.redeem)).toBe(c.expected);
  });
});

describe("addressNote matches Swift", () => {
  test.each(fixtures.addressNote.map((c, i) => [i, c] as const))("case %i", (_i, c) => {
    expect(addressNote(c.address)).toBe(c.expected);
  });
});
