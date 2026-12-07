export type Spot =
  | "card"
  | "sticker"
  | "innerSleeve"
  | "printed"
  | "obi"
  | "backCover"
  | "gatefold"
  | "booklet";

/** Same text as Spot.title and Spot.tip in Detection.swift. */
export const SPOT_LABEL: Record<Spot, string> = {
  card: "A card or insert in the sleeve",
  sticker: "A sticker on the shrink wrap",
  innerSleeve: "On or in the inner sleeve",
  printed: "Printed on the packaging",
  obi: "On the obi strip",
  backCover: "On the back cover",
  gatefold: "Inside the gatefold",
  booklet: "In the booklet or lyric sheet",
};

export const SPOT_HINT: Record<Spot, string> = {
  card: "Slide the record out and shake the sleeve gently. Cards love to hide behind the inner sleeve.",
  sticker: "Check the shrink wrap before it goes in the bin. If it's gone, the label can often help with proof of purchase.",
  innerSleeve: "Look on both sides of the inner sleeve, near the bottom edge.",
  printed: "Look for a small printed code or QR on the packaging.",
  obi: "The obi strip folds around the spine. Check its back.",
  backCover: "Scan the small print on the back cover.",
  gatefold: "Open the gatefold and check the inside panels.",
  booklet: "Flip through the booklet. Codes often sit on the last page.",
};

export interface Format {
  name: string;
  qty: string | null;
  text: string | null;
  descriptions: string[] | null;
}

export interface Detection {
  kind: "notes" | "format" | "collector";
  snippet: string;
  spots: Spot[];
  redeemURL: string | null;
  expiry: string | null;
  bandcamp: boolean;
}

export type Verdict =
  | { type: "confirmed"; detection: Detection }
  | { type: "likely"; reason: string }
  | { type: "noSign" }
  | { type: "unknown"; reason: string };

export interface Label {
  id: number | null;
  name: string;
  catno: string | null;
}

export interface VinylRecord {
  id: number;
  masterID: number | null;
  title: string;
  artist: string;
  year: number | null;
  labels: Label[];
  formats: Format[];
  formatSummary: string;
  coverURL: string | null;
  dateAdded: string | null;
}

export interface RecordState {
  redeemed: boolean;
  foundIt: boolean | null;
  spot: Spot | null;
  redeemAt: string | null;
  redeemedOn: string | null;
  sentToDiscogs: string | null;
  sentWhat: "code" | "address" | null;
  /** Mac-only fields; the web ignores them. */
  filedTo?: string | null;
  ownRip?: unknown;
}
