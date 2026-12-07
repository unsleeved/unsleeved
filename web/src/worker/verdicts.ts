import { cleanLabel } from "../shared/detector";
import type { Detection, Spot, Verdict, VinylRecord } from "../shared/types";

/** Extra indexes on top of the distilled index. Run by load-index.sh and by the test seed. */
export const INDEX_SQL = `CREATE INDEX codes_label ON codes(label_id);
CREATE INDEX codes_lname ON codes(label_name COLLATE NOCASE);
CREATE INDEX ly_name_nc ON label_year(label_name COLLATE NOCASE, year);`;

export interface Meta {
  maxReleaseID: number;
  dump: string;
  codes: number;
  builtOn: string;
}

/** How long a worker keeps the index meta, so a reloaded index is picked up within minutes. */
export const META_TTL_MS = 5 * 60_000;

let metaCache: { meta: Meta; at: number } | null = null;

export async function getMeta(db: D1Database, now = Date.now()): Promise<Meta> {
  if (metaCache && now - metaCache.at <= META_TTL_MS && now >= metaCache.at) return metaCache.meta;
  const { results } = await db.prepare("SELECT k, v FROM meta").all<{ k: string; v: string }>();
  const m = new Map(results.map((r) => [r.k, r.v]));
  const num = (k: string) => {
    const n = parseInt(m.get(k) ?? "", 10);
    return Number.isNaN(n) ? 0 : n;
  };
  const meta = { maxReleaseID: num("max_release_id"), dump: m.get("dump") ?? "unknown dump", codes: num("codes"), builtOn: m.get("built_on") ?? "" };
  // Keep it only once the index is loaded, so a worker that started before the load picks it up.
  metaCache = results.length > 0 ? { meta, at: now } : null;
  return meta;
}

export const MAX_BATCH = 100;

const KINDS = ["notes", "format", "collector"] as const;
const SPOTS: Spot[] = ["card", "sticker", "innerSleeve", "printed", "obi", "backCover", "gatefold", "booklet"];

interface CodeRow { id: number; kind: string | null; snippet: string | null; spots: string | null; redeem: string | null; expiry: string | null; bandcamp: number | null }
interface LyRow { label_id: number; label_name: string; year: number; vinyl: number; coded: number }

function detectionOf(r: CodeRow): Detection {
  const kind = (KINDS as readonly string[]).includes(r.kind ?? "") ? (r.kind as Detection["kind"]) : "notes";
  return {
    kind,
    snippet: r.snippet ?? "",
    spots: (r.spots ?? "").split(",").filter((s): s is Spot => (SPOTS as string[]).includes(s)),
    redeemURL: r.redeem ?? null,
    expiry: r.expiry ?? null,
    bandcamp: (r.bandcamp ?? 0) === 1,
  };
}

/** SQLite NOCASE folds ASCII only. */
const nc = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const marks = (n: number) => Array.from({ length: n }, () => "?").join(",");

/**
 * Verdicts for up to 100 records in at most 4 D1 queries:
 * codes by id, master_codes by master id, label_year by label id (all years) in one batch,
 * then label_year by name (NOCASE) for labels the id lookup could not answer.
 */
export async function verdictsFor(
  db: D1Database,
  records: VinylRecord[],
): Promise<Map<number, { verdict: Verdict; labelCoded: number }>> {
  if (records.length > MAX_BATCH) throw new Error(`at most ${MAX_BATCH} records per call`);
  const out = new Map<number, { verdict: Verdict; labelCoded: number }>();
  if (records.length === 0) return out;

  const meta = await getMeta(db);
  const ids = [...new Set(records.map((r) => r.id))];
  const masters = [...new Set(records.map((r) => r.masterID).filter((m): m is number => m != null && m > 0))];
  const labelIDs = [...new Set(records.map((r) => r.labels[0]?.id).filter((i): i is number => i != null && i > 0))];

  const stmts: D1PreparedStatement[] = [
    db.prepare(`SELECT id, kind, snippet, spots, redeem, expiry, bandcamp FROM codes WHERE id IN (${marks(ids.length)})`).bind(...ids),
  ];
  const mIdx = masters.length
    ? stmts.push(db.prepare(`SELECT master_id, coded FROM master_codes WHERE master_id IN (${marks(masters.length)})`).bind(...masters)) - 1
    : -1;
  const lIdx = labelIDs.length
    ? stmts.push(db.prepare(`SELECT label_id, label_name, year, vinyl, coded FROM label_year WHERE label_id IN (${marks(labelIDs.length)})`).bind(...labelIDs)) - 1
    : -1;
  const res = await db.batch(stmts);

  const codes = new Map((res[0].results as unknown as CodeRow[]).map((r) => [r.id, r]));
  const masterCoded = new Map<number, number>();
  if (mIdx >= 0) for (const r of res[mIdx].results as unknown as { master_id: number; coded: number }[]) masterCoded.set(r.master_id, r.coded ?? 0);
  const byLabel = new Map<number, LyRow[]>();
  if (lIdx >= 0) {
    for (const r of res[lIdx].results as unknown as LyRow[]) {
      const a = byLabel.get(r.label_id);
      if (a) a.push(r); else byLabel.set(r.label_id, [r]);
    }
  }

  // Which labels need the by-name lookup (Swift falls back to it when the id finds nothing).
  const idSum = (id: number | null | undefined) => (id != null && id > 0 ? (byLabel.get(id) ?? []).reduce((s, r) => s + (r.coded ?? 0), 0) : 0);
  const needNames = new Set<string>();
  for (const r of records) {
    const l = r.labels[0];
    if (!l) continue;
    const hasId = l.id != null && l.id > 0;
    const yearRow = hasId && r.year != null && (byLabel.get(l.id!) ?? []).some((x) => x.year === r.year);
    if (!hasId || idSum(l.id) === 0 || !yearRow) needNames.add(l.name);
  }
  const byName = new Map<string, LyRow[]>();
  const names = [...needNames];
  if (names.length) {
    const { results } = await db
      .prepare(`SELECT label_id, label_name, year, vinyl, coded FROM label_year WHERE label_name COLLATE NOCASE IN (${marks(names.length)})`)
      .bind(...names)
      .all<LyRow>();
    for (const r of results) {
      const k = nc(r.label_name);
      const a = byName.get(k);
      if (a) a.push(r); else byName.set(k, [r]);
    }
  }

  for (const r of records) {
    const l = r.labels[0];
    const hasId = l != null && l.id != null && l.id > 0;
    const nameRows = l ? byName.get(nc(l.name)) ?? [] : [];

    // labelCoded: by id, else (when that is 0) by name
    let labelCoded = 0;
    if (l) {
      if (hasId) labelCoded = idSum(l.id);
      if (labelCoded === 0) labelCoded = nameRows.reduce((s, x) => s + (x.coded ?? 0), 0);
    }

    out.set(r.id, { verdict: verdictOf(r), labelCoded });

    function labelYear(year: number): { vinyl: number; coded: number } | null {
      if (!l) return null;
      if (hasId) {
        const row = (byLabel.get(l.id!) ?? []).find((x) => x.year === year);
        if (row) return { vinyl: row.vinyl ?? 0, coded: row.coded ?? 0 };
      }
      let best: LyRow | null = null;
      for (const x of nameRows) if (x.year === year && (!best || (x.vinyl ?? 0) > (best.vinyl ?? 0))) best = x;
      return best ? { vinyl: best.vinyl ?? 0, coded: best.coded ?? 0 } : null;
    }

    function verdictOf(rec: VinylRecord): Verdict {
      const d = codes.get(rec.id);
      if (d) return { type: "confirmed", detection: detectionOf(d) };
      if (meta.maxReleaseID > 0 && rec.id > meta.maxReleaseID) {
        return { type: "unknown", reason: `Added to Discogs after the ${meta.dump} index` };
      }
      const year = rec.year;
      if (year == null || year < 2006) return { type: "noSign" }; // download cards are a late-2000s habit
      if (rec.masterID != null && rec.masterID > 0) {
        const n = masterCoded.get(rec.masterID) ?? 0;
        if (n > 0) {
          return {
            type: "likely",
            reason: n === 1 ? "Another vinyl pressing of this album shipped with a code." : `${n} other vinyl pressings of this album shipped with a code.`,
          };
        }
      }
      if (l) {
        const s = labelYear(year);
        if (s && s.vinyl >= 5 && s.coded / s.vinyl >= 0.5) {
          return { type: "likely", reason: `${cleanLabel(l.name)} put a code in ${s.coded} of its ${s.vinyl} vinyl releases in ${year}.` };
        }
      }
      return { type: "noSign" };
    }
  }
  return out;
}

/** Redeem sites named in the notes of this label's coded releases, most used first. One query. */
export async function redeemHosts(
  db: D1Database,
  labelID: number | null,
  name: string,
  limit = 2,
): Promise<{ host: string; releases: number; url: string }[]> {
  const q =
    labelID != null && labelID > 0
      ? db.prepare("SELECT redeem FROM codes WHERE label_id = ? AND redeem <> ''").bind(labelID)
      : db.prepare("SELECT redeem FROM codes WHERE label_name = ? COLLATE NOCASE AND redeem <> ''").bind(name);
  const { results } = await q.all<{ redeem: string }>();
  const count = new Map<string, number>();
  const perURL = new Map<string, Map<string, number>>();
  for (const { redeem: u } of results) {
    let host: string;
    try {
      host = new URL(u).hostname.toLowerCase().replaceAll("www.", "");
    } catch {
      continue;
    }
    if (!host) continue;
    count.set(host, (count.get(host) ?? 0) + 1);
    const m = perURL.get(host) ?? new Map<string, number>();
    m.set(u, (m.get(u) ?? 0) + 1);
    perURL.set(host, m);
  }
  return [...count.entries()]
    .sort((a, b) => (a[1] !== b[1] ? b[1] - a[1] : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, limit)
    .map(([host, releases]) => {
      let best: string | null = null;
      let bestN = -1;
      for (const [u, n] of perURL.get(host) ?? []) {
        if (n > bestN || (n === bestN && best !== null && u < best)) { best = u; bestN = n; }
      }
      return { host, releases, url: best ?? `https://${host}` };
    });
}
