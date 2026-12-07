import verdicts from "../../fixtures/verdicts.json";
import type { CrateHost } from "../page/crate";
import type { Crate } from "../page/store";
import type { RecordState, Verdict, VinylRecord } from "../src/shared/types";

export const blank: RecordState = {
  redeemed: false, foundIt: null, spot: null, redeemAt: null, redeemedOn: null, sentToDiscogs: null, sentWhat: null,
};
export const mark = (over: Partial<RecordState>): RecordState => ({ ...blank, ...over });

/** The 55 verdict cases as one crate; dates climb with the case order, one left without a date. */
export function fixtureCrate(): Crate {
  const records: VinylRecord[] = [];
  const indexVerdicts: Crate["indexVerdicts"] = {};
  verdicts.cases.forEach((c, i) => {
    const r = c.record as unknown as VinylRecord;
    records.push({ ...r, dateAdded: r.id === 4376015 ? null : `2024-01-01T00:${String(i).padStart(2, "0")}:00-08:00` });
    indexVerdicts[r.id] = { verdict: c.expected.verdict as Verdict, labelCoded: c.expected.labelCoded };
  });
  return {
    source: "discogs", user: "digger", records, indexVerdicts, live: {}, meta: { dump: "December 2026", maxReleaseID: 39000000 },
    states: {
      319375: mark({ redeemed: true, redeemedOn: "2026-12-01", foundIt: true }), // confirmed, unsleeved
      3406620: mark({ foundIt: false }), // confirmed by the index, none in this copy → no sign
      1022035: mark({ redeemed: true, redeemedOn: "2026-12-02", foundIt: true }), // likely, found and unsleeved
      575780: mark({ foundIt: true, spot: "card" }), // no sign, but the collector found one
    },
  };
}


export function host(over: Partial<CrateHost> = {}): CrateHost {
  return {
    save() {}, readAgain() {}, async signOut() {}, async forget() {}, pickCSV() {},
    labelHosts: async () => [],
    ...over,
  };
}
