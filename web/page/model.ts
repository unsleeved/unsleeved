/** The crate's rules, ported from AppModel.swift: what shows, what counts, and the collector's marks. */
import { cleanLabel } from "../src/shared/detector";
import { contribution, contributionKind, type Contribution } from "../src/shared/marks";
import type { RecordState, Verdict, VinylRecord } from "../src/shared/types";
import { indexSaidOf, verdictOf, type Crate } from "./store";

export type Filter = "confirmed" | "likely" | "redeemed" | "all";

export interface Counts { confirmed: number; waiting: number; likely: number; redeemed: number; total: number }

const EMPTY: RecordState = {
  redeemed: false, foundIt: null, spot: null, redeemAt: null, redeemedOn: null, sentToDiscogs: null, sentWhat: null,
};

export const stateOf = (c: Crate, id: number): RecordState => c.states[id] ?? EMPTY;

const RANK: Record<Verdict["type"], number> = { confirmed: 0, likely: 1, unknown: 2, noSign: 3 };

/** AppModel.shown: the filter, the search (title, artist, main label), then verdict rank and newest added first. */
export function shown(c: Crate, filter: Filter, search: string): VinylRecord[] {
  const q = search.trim().toLowerCase();
  const rows = c.records.map((r) => ({ r, v: verdictOf(c, r.id), s: stateOf(c, r.id) }));
  return rows
    .filter(({ r, v, s }) => {
      const pass =
        filter === "confirmed" ? v.type === "confirmed" && !s.redeemed
        : filter === "likely" ? v.type === "likely" && !s.redeemed
        : filter === "redeemed" ? s.redeemed
        : true;
      return pass && (q === "" || r.title.toLowerCase().includes(q) || r.artist.toLowerCase().includes(q)
        || (r.labels[0]?.name.toLowerCase().includes(q) ?? false));
    })
    .sort((a, b) => {
      const ra = RANK[a.v.type], rb = RANK[b.v.type];
      if (ra !== rb) return ra - rb;
      const da = a.r.dateAdded ?? "", db = b.r.dateAdded ?? "";
      return da > db ? -1 : da < db ? 1 : 0;
    })
    .map(({ r }) => r);
}

/** AppModel.counts plus AppModel.waiting (confirmed codes not redeemed yet). */
export function counts(c: Crate): Counts {
  const out: Counts = { confirmed: 0, waiting: 0, likely: 0, redeemed: 0, total: c.records.length };
  for (const r of c.records) {
    const v = verdictOf(c, r.id), s = stateOf(c, r.id);
    if (v.type === "confirmed") { out.confirmed++; if (!s.redeemed) out.waiting++; }
    if (v.type === "likely") out.likely++;
    if (s.redeemed) out.redeemed++;
  }
  return out;
}

/** AppModel.contributions: every fix this collector made, newest added first. */
export function contributionsOf(c: Crate): { record: VinylRecord; status: Contribution; kind: "code" | "address" }[] {
  const out: { record: VinylRecord; status: Contribution; kind: "code" | "address" }[] = [];
  for (const r of c.records) {
    const said = indexSaidOf(c, r.id), s = stateOf(c, r.id);
    const status = contribution(said, s);
    if (status) out.push({ record: r, status, kind: contributionKind(said, s) ?? "code" });
  }
  return out.sort((a, b) => ((a.record.dateAdded ?? "") > (b.record.dateAdded ?? "") ? -1 : (a.record.dateAdded ?? "") < (b.record.dateAdded ?? "") ? 1 : 0));
}

/** The Contribute button's badge. */
export const toAddCount = (c: Crate): number => contributionsOf(c).filter((x) => x.status.status === "toAdd").length;

/** Record.subtitle: "Topshelf Records · 2019". */
export function subtitle(r: VinylRecord): string {
  return [r.labels[0] ? cleanLabel(r.labels[0].name) : null, r.year != null ? String(r.year) : null]
    .filter((x): x is string => x != null).join(" · ");
}

export const releaseURL = (id: number) => `https://www.discogs.com/release/${id}`;

// The collector's marks, as AppModel's actions. Each one replaces the record's state object.

function edit(c: Crate, id: number, f: (s: RecordState) => void): void {
  const s = { ...stateOf(c, id) };
  f(s);
  c.states[id] = s;
}

/** Same press twice clears it. */
export const markFound = (c: Crate, id: number, foundIt: boolean) =>
  edit(c, id, (s) => { s.foundIt = s.foundIt === foundIt ? null : foundIt; });

export const setSpot = (c: Crate, id: number, spot: RecordState["spot"]) => edit(c, id, (s) => { s.spot = spot; });

export const setRedeemAt = (c: Crate, id: number, url: string) =>
  edit(c, id, (s) => { s.redeemAt = url.replace(/^[ \t]+|[ \t]+$/g, ""); });

/** Returns true when the record has just been unsleeved (time for confetti). */
export function toggleRedeemed(c: Crate, id: number, on: string): boolean {
  let now = false;
  edit(c, id, (s) => {
    s.redeemed = !s.redeemed;
    s.redeemedOn = s.redeemed ? on : null;
    if (s.redeemed) { s.foundIt = true; now = true; }
  });
  return now;
}

export function markSent(c: Crate, id: number, on: string): void {
  const kind = contributionKind(indexSaidOf(c, id), stateOf(c, id));
  edit(c, id, (s) => { s.sentWhat = kind; s.sentToDiscogs = on; });
}

export const unsend = (c: Crate, id: number) => edit(c, id, (s) => { s.sentToDiscogs = null; s.sentWhat = null; });

export interface CrateOptions {
  /** The Discogs session lapsed or was signed out: offer sign-in again, keep everything else. */
  signIn: boolean;
  /** Why sign-in is offered: Discogs asked again, or the collector signed out. */
  reason: "lapsed" | "signedOut";
  notice: string | null;
  /** "December 2026 index" */
  summary: string | null;
  /** This server has Discogs sign-in switched on (/api/config). */
  signInOn: boolean;
  /** This browser keeps the crate (and its marks) between visits. */
  kept: boolean;
}

export interface LabelHost { host: string; releases: number; url: string }

/** What the crate screen needs from the page around it (main.ts). */
export interface CrateHost {
  /** Save the crate (marks included). */
  save(): void;
  readAgain(): void;
  signOut(): Promise<void>;
  forget(): Promise<void>;
  pickCSV(file: File): void;
  labelHosts(labelID: number | null, name: string): Promise<LabelHost[]>;
}

/** Shared by the detail panel and the contributions sheet. */
export interface Ctx {
  crate: Crate;
  host: CrateHost;
  /** A mark changed on this record: save, then redraw what shows it. */
  changed(id: number): void;
  /** A field changed (spot, typed address): save soon and redraw the crate, but leave the panel as it is. */
  quiet(id: number): void;
  select(id: number | null): void;
  openContributions(): void;
  /** Signed in to Discogs right now (not signed out, not lapsed). */
  signedIn(): boolean;
  /** This server offers Discogs sign-in at all. */
  signInOn(): boolean;
  /** This browser keeps the crate between visits, so marks survive the trip to Discogs. */
  kept(): boolean;
}
