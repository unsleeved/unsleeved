import { describe, expect, it, vi } from "vitest";
import { postVerdicts } from "../page/api";
import type { VinylRecord } from "../src/shared/types";

describe("postVerdicts", () => {
  it("posts only id, masterID, year and label id/name", async () => {
    const rec: VinylRecord = {
      id: 5, masterID: 9, title: "T", artist: "A", year: 2019,
      labels: [{ id: 3, name: "L", catno: "C-1" }, { id: null, name: "M", catno: null }],
      formats: [{ name: "Vinyl", qty: "1", text: null, descriptions: null }], formatSummary: "LP", coverURL: "x", dateAdded: "2020",
    };
    const f = vi.fn(async () => new Response(JSON.stringify({ verdicts: {} })));
    vi.stubGlobal("fetch", f);
    await postVerdicts([rec]);
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toEqual({ records: [{ id: 5, masterID: 9, year: 2019, labels: [{ id: 3, name: "L" }, { id: null, name: "M" }] }] });
    vi.unstubAllGlobals();
  });
});
