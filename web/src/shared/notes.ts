import type { Spot } from "./types";

/** The line for a release Discogs already knows has a code, adding where it redeems. */
export function addressNote(url: string): string {
  return `Redeem the download code at ${url}.`;
}

const FIRST: Record<Spot, string> = {
  card: "Includes a download card.",
  booklet: "Includes booklet with download code.",
  sticker: "Download code printed on the sticker.",
  innerSleeve: "Download code printed on the inner sleeve.",
  obi: "Download code printed on the obi.",
  backCover: "Download code printed on the back cover.",
  gatefold: "Download code printed inside the gatefold.",
  printed: "Download code printed on the packaging.",
};

/** A line for the release notes on Discogs, written so the next index reads it back with the same spot. */
export function discogsNote(spot: Spot | null, redeem: string | null): string {
  const first = spot ? FIRST[spot] : "Includes a download code.";
  const r = redeem?.trim();
  return r ? `${first} Redeem at ${r}.` : first;
}

/** One collector's report back to the index (snake_case keys, as in Models.swift). */
export interface Correction {
  release_id: number;
  master_id: number | null;
  label_id: number | null;
  label: string | null;
  year: number | null;
  artist: string;
  title: string;
  has_code: boolean;
  spot: string | null;
  redeem: string | null;
  index_said: string;
  reported_on: string;
}

export function correctionsJSONL(list: Correction[]): string {
  return list.map((c) => JSON.stringify(c) + "\n").join("");
}
