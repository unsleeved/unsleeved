import { env, SELF } from "cloudflare:test";
import { beforeAll, describe, expect, test } from "vitest";
import subsetSql from "../../fixtures/index-subset.sql?raw";
import loadIndexScript from "../scripts/load-index.sh?raw";
import fixture from "../../fixtures/verdicts.json";
import type { VinylRecord } from "../src/shared/types";
import { redeemHosts, verdictsFor } from "../src/worker/verdicts";
import { seedIndex } from "./seed";

const cases = fixture.cases as unknown as {
  record: VinylRecord;
  expected: { verdict: unknown; labelCoded: number; redeemHosts: { host: string; releases: number; url: string }[] };
}[];

beforeAll(async () => {
  await seedIndex(env.DB, subsetSql);
});

describe("verdicts", () => {
  test.each(cases.map((c, i) => [i, c.record.id, c] as const))("case %i (release %i)", async (_i, _id, c) => {
    const got = (await verdictsFor(env.DB, [c.record])).get(c.record.id)!;
    expect(got.verdict).toEqual(c.expected.verdict);
    expect(got.labelCoded).toBe(c.expected.labelCoded);
    const main = c.record.labels[0];
    const hosts = main ? await redeemHosts(env.DB, main.id, main.name, 2) : [];
    expect(hosts).toEqual(c.expected.redeemHosts);
  });

  test("all fixture cases in one call match too", async () => {
    const unique = new Map(cases.map((c) => [c.record.id, c]));
    const res = await verdictsFor(env.DB, [...unique.values()].map((c) => c.record));
    for (const [id, c] of unique) {
      expect(res.get(id)!.verdict).toEqual(c.expected.verdict);
      expect(res.get(id)!.labelCoded).toBe(c.expected.labelCoded);
    }
  });

  test("one call answers 100 records", async () => {
    const base = cases[0].record;
    const recs = Array.from({ length: 100 }, (_, i) => ({ ...base, id: 900000000 + i, masterID: 800000 + i }));
    const res = await verdictsFor(env.DB, recs);
    expect(res.size).toBe(100);
  });

  test("POST /api/verdicts caps at 100", async () => {
    const base = cases[0].record;
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ ...base, id: 900000000 + i }));
    const bad = await SELF.fetch("https://x.test/api/verdicts", { method: "POST", body: JSON.stringify({ records: mk(101) }) });
    expect(bad.status).toBe(400);
    const ok = await SELF.fetch("https://x.test/api/verdicts", { method: "POST", body: JSON.stringify({ records: mk(3) }) });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { verdicts: Record<string, unknown> };
    expect(Object.keys(body.verdicts).length).toBe(3);
  });

  describe("bad input is a 400", () => {
    const post = (body: string) => SELF.fetch("https://x.test/api/verdicts", { method: "POST", body });
    const base = () => cases[0].record;
    test("non-JSON body", async () => expect((await post("not json")).status).toBe(400));
    test("null body", async () => expect((await post("null")).status).toBe(400));
    test("null record", async () => expect((await post(JSON.stringify({ records: [null] }))).status).toBe(400));
    test("record missing labels", async () => {
      const { labels: _l, ...rest } = base();
      expect((await post(JSON.stringify({ records: [rest] }))).status).toBe(400);
    });
    test("record with string id", async () => {
      expect((await post(JSON.stringify({ records: [{ ...base(), id: "5" }] }))).status).toBe(400);
    });
    test("label-hosts without params", async () => {
      expect((await SELF.fetch("https://x.test/api/label-hosts")).status).toBe(400);
      expect((await SELF.fetch("https://x.test/api/label-hosts?label_id=abc")).status).toBe(400);
    });
  });

  test("GET /api/meta", async () => {
    const r = await SELF.fetch("https://x.test/api/meta");
    const m = (await r.json()) as { maxReleaseID: number; dump: string };
    expect(m.maxReleaseID).toBe(fixture.meta.max_release_id);
    expect(m.dump).toBe(fixture.meta.dump);
  });
});

describe("load-index.sh", () => {
  test("takes the extra indexes from INDEX_SQL instead of its own copy", () => {
    expect(loadIndexScript).not.toMatch(/CREATE (UNIQUE )?INDEX/i);
    expect(loadIndexScript).toContain("INDEX_SQL");
  });

  test("loads into side tables, then swaps: live to _old, _new to live, indexes, drop _old", () => {
    const rows = loadIndexScript.indexOf('for f in "$TMP"/parts/rows-*');
    const swap = loadIndexScript.indexOf('d1 "$TMP/swap.sql"');
    expect(rows).toBeGreaterThan(0);
    expect(swap).toBeGreaterThan(rows);
    expect(loadIndexScript).toContain("INSERT INTO %s_new VALUES");
    // Leftovers of an earlier run go first.
    expect(loadIndexScript).toContain("DROP TABLE IF EXISTS %s_old;");
    expect(loadIndexScript).toContain("DROP TABLE IF EXISTS %s_new;");
    const order = ["ALTER TABLE %s RENAME TO %s_old;", "ALTER TABLE %s_new RENAME TO %s;", "DROP INDEX IF EXISTS %s;", "INDEX_SQL", "DROP TABLE %s_old;"];
    const from = loadIndexScript.indexOf("swap = ");
    expect(from).toBeGreaterThan(0);
    const at = order.map((x) => loadIndexScript.indexOf(x, from));
    for (const [k, n] of at.entries()) expect(n, order[k]).toBeGreaterThan(k === 0 ? from : at[k - 1]);
    // Live tables are renamed, never dropped by name.
    expect(loadIndexScript).not.toMatch(/DROP TABLE IF EXISTS (codes|label_year|master_codes|meta)\b/);
  });

  test("refuses anything but --local or --remote as the first argument", () => {
    expect(loadIndexScript).toMatch(/case "\$MODE" in\s+--local\|--remote\) ;;/);
    expect(loadIndexScript).toContain("Usage: scripts/load-index.sh");
  });

});
