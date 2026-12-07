// Holds the web verdicts to the Mac's: posts every record of the Mac's saved collection to the running
// dev server and compares each answer with out/snap-web/report.tsv (see the Mac --snapshot command).
// Usage: npx tsx scripts/compare.ts   (dev server on 127.0.0.1:8787)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const base = process.env.WEB ?? "http://127.0.0.1:8787";
const collectionPath = process.env.COLLECTION ?? join(homedir(), "Library/Application Support/Unsleeved/collection.json");
const reportPath = join(root, "out/snap-web/report.tsv");
const outPath = join(root, "out/web-compare.tsv");

interface Rec { id: number; masterID?: number | null; year?: number | null; labels: { id?: number | null; name: string }[] }
type Det = { snippet: string; spots: string[]; redeemURL: string | null; expiry: string | null };
type Verdict =
  | { type: "confirmed"; detection: Det }
  | { type: "likely"; reason: string }
  | { type: "noSign" }
  | { type: "unknown"; reason: string };

const records = JSON.parse(readFileSync(collectionPath, "utf8")) as Rec[];

/** The label and extra column exactly as the Mac's report.tsv writes them. */
function format(v: Verdict): { label: string; extra: string } {
  switch (v.type) {
    case "confirmed": {
      const d = v.detection;
      const spots = `[${d.spots.map((s) => `"${s}"`).join(", ")}]`;
      return { label: "Code confirmed", extra: `${d.snippet} | spots=${spots} | redeem=${d.redeemURL ?? "-"} | expiry=${d.expiry ?? "-"}` };
    }
    case "likely": return { label: "Code likely", extra: v.reason };
    case "noSign": return { label: "No sign of a code", extra: "" };
    case "unknown": return { label: "Not checked yet", extra: "" };
  }
}

const mac = new Map<string, { label: string; extra: string }>();
for (const line of readFileSync(reportPath, "utf8").split("\n")) {
  const c = line.split("\t");
  if (c.length >= 3 && /^\d+$/.test(c[1])) mac.set(c[1], { label: c[0], extra: c[3] ?? "" });
}

if (mac.size !== records.length) {
  throw new Error(`the Mac report has ${mac.size} rows but the collection has ${records.length} records; re-run the Mac --snapshot on the same collection (${reportPath})`);
}

const web = new Map<string, { label: string; extra: string }>();
for (let i = 0; i < records.length; i += 100) {
  const chunk = records.slice(i, i + 100).map((r) => ({
    id: r.id,
    masterID: r.masterID ?? null,
    year: r.year ?? null,
    labels: (r.labels ?? []).map((l) => ({ id: l.id ?? null, name: l.name })),
  }));
  const res = await fetch(`${base}/api/verdicts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ records: chunk }),
  });
  if (!res.ok) throw new Error(`POST /api/verdicts ${res.status}`);
  const body = (await res.json()) as { verdicts: Record<string, { verdict: Verdict }> };
  for (const r of chunk) {
    const v = body.verdicts[String(r.id)];
    web.set(String(r.id), v ? format(v.verdict) : { label: "(missing)", extra: "" });
  }
}

const count = (m: Map<string, { label: string }>) => {
  const t: Record<string, number> = {};
  for (const r of records) {
    const label = m.get(String(r.id))?.label ?? "(missing)";
    t[label] = (t[label] ?? 0) + 1;
  }
  return JSON.stringify(t);
};

const rows = ["id\tmac label\tweb label\tmac extra\tweb extra"];
let match = 0;
for (const r of records) {
  const id = String(r.id);
  const m = mac.get(id) ?? { label: "(missing)", extra: "" };
  const w = web.get(id) ?? { label: "(missing)", extra: "" };
  const missing = m.label === "(missing)" || w.label === "(missing)";
  if (!missing && m.label === w.label && m.extra === w.extra) match++;
  else rows.push([id, m.label, w.label, m.extra, w.extra].join("\t"));
}
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, rows.join("\n") + "\n");

console.log(`mac ${count(mac)}`);
console.log(`web ${count(web)}`);
if (match === records.length) console.log(`match ${match} of ${records.length}`);
else console.log(`${records.length - match} mismatches, match ${match} of ${records.length} (see ${outPath})`);
process.exit(match === records.length ? 0 : 1);
