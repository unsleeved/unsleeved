import { addressNote, discogsNote, type Correction } from "./notes";
import type { Detection, RecordState, Verdict, VinylRecord } from "./types";

export type Contribution = { status: "toAdd" } | { status: "sent"; on: string } | { status: "live" };

const blank = (t: string) => t.replace(/^[ \t]+|[ \t]+$/g, "");

/** RecordState.address: the typed address, unless it is only blanks. */
function address(s: RecordState): string | null {
  return s.redeemAt && blank(s.redeemAt) !== "" ? s.redeemAt : null;
}

const detectionOf = (v: Verdict): Detection | null => (v.type === "confirmed" ? v.detection : null);

function collectorDetection(s: RecordState): Detection {
  const url = s.redeemAt ? s.redeemAt : null;
  return {
    kind: "collector",
    snippet: "You found a code in your copy.",
    spots: s.spot ? [s.spot] : [],
    redeemURL: url,
    expiry: null,
    bandcamp: url ? url.toLowerCase().includes("bandcamp") : false,
  };
}

export function applyMarks(indexSaid: Verdict, s: RecordState | null): Verdict {
  if (!s) return indexSaid;
  let v = indexSaid;
  if (s.foundIt === true) {
    if (v.type !== "confirmed") v = { type: "confirmed", detection: collectorDetection(s) };
  } else if (s.foundIt === false) {
    v = { type: "noSign" };
  }
  const u = address(s);
  if (s.foundIt !== false && u && v.type === "confirmed" && v.detection.redeemURL == null) {
    v = { type: "confirmed", detection: { ...v.detection, redeemURL: u, bandcamp: u.toLowerCase().includes("bandcamp") } };
  }
  return v;
}

export function missedByDiscogs(indexSaid: Verdict, s: RecordState): boolean {
  if (s.foundIt !== true) return false;
  const d = detectionOf(indexSaid);
  if (d) return d.kind === "collector" || s.sentToDiscogs != null;
  return true;
}

export function addressMissing(indexSaid: Verdict, s: RecordState): boolean {
  const d = detectionOf(indexSaid);
  if (s.foundIt === false || address(s) == null || !d) return false;
  return d.kind !== "collector" && d.redeemURL == null;
}

export function contributionKind(indexSaid: Verdict, s: RecordState): "code" | "address" | null {
  if (s.sentToDiscogs != null) return s.sentWhat === "address" ? "address" : "code";
  if (missedByDiscogs(indexSaid, s)) return "code";
  return addressMissing(indexSaid, s) ? "address" : null;
}

export function contribution(indexSaid: Verdict, s: RecordState): Contribution | null {
  const kind = contributionKind(indexSaid, s);
  if (!kind) return null;
  if (s.sentToDiscogs != null) {
    const d = detectionOf(indexSaid);
    const live = kind === "address" ? d != null && d.kind !== "collector" && d.redeemURL != null : d != null && d.kind !== "collector";
    return live ? { status: "live" } : { status: "sent", on: s.sentToDiscogs };
  }
  return { status: "toAdd" };
}

export function noteFor(indexSaid: Verdict, s: RecordState): string {
  const u = address(s);
  if (contributionKind(indexSaid, s) === "address" && u) return addressNote(u);
  return discogsNote(s.spot, u ?? detectionOf(indexSaid)?.redeemURL ?? null);
}

export function isNews(s: RecordState, indexSaid: Verdict): boolean {
  const addressNews = address(s) != null && indexSaid.type === "confirmed" && indexSaid.detection.redeemURL == null;
  switch (s.foundIt) {
    case true: return indexSaid.type !== "confirmed" || addressNews;
    case false: return indexSaid.type === "confirmed" || indexSaid.type === "likely";
    default: return addressNews;
  }
}

const LABEL: Record<Verdict["type"], string> = {
  confirmed: "Code confirmed",
  likely: "Code likely",
  noSign: "No sign of a code",
  unknown: "Not checked yet",
};

export function correction(record: VinylRecord, s: RecordState, indexSaid: Verdict, on: string): Correction {
  const main = record.labels[0];
  const u = address(s);
  const hasCode = s.foundIt === true || (s.foundIt == null && indexSaid.type === "confirmed" && u != null);
  return {
    release_id: record.id,
    master_id: record.masterID ?? null,
    label_id: main?.id ?? null,
    label: main?.name ?? null,
    year: record.year ?? null,
    artist: record.artist,
    title: record.title,
    has_code: hasCode,
    spot: s.foundIt === true ? s.spot ?? null : null,
    redeem: hasCode ? u : null,
    index_said: LABEL[indexSaid.type],
    reported_on: on,
  };
}

export { correctionsJSONL } from "./notes";

/** Port of DetailView.normalised. */
export function normaliseAddress(t: string): string {
  const x = blank(t);
  if (x === "" || x.toLowerCase().startsWith("http")) return x;
  return "https://" + x;
}
