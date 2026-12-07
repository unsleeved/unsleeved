import { CSVError, parseCSV } from "../src/shared/csv";
import type { VinylRecord } from "../src/shared/types";
import { fetchCollectionPage, fetchLabelHosts, fetchMe, fetchMeta, postVerdicts, signInAvailable, signOut, type Meta } from "./api";
import { mountCrate, type CrateHost, type CrateView, type ViewState } from "./crate";
import { dropCovered, dropStaleLive, liveToCheck, needsReread } from "./fresh";
import { liveCheck } from "./live";
import { csvSignInFlag, signedOutFlag } from "./signedout";
import { openStore, type Crate, type Store } from "./store";
import { LOADING, renderLoading, renderWelcome } from "./welcome";

const NOT_KEPT = "This browser won't keep your crate after you close it.";
const root = document.getElementById("app")!;
let store: Store;
let crate: Crate | null = null;
let notice: string | null = null;
let noticeShown = false;
let liveRun = 0;
let liveActive = 0; // the live run that is checking releases now, 0 when none
let reading = false; // a collection read is under way
let quietFailedAt = 0; // when a quiet re-read last failed
const liveFailedAt = new Map<number, number>(); // release id → when its live check last failed

const MINUTE = 60_000;
const RETRY_AFTER_FAIL = 15 * MINUTE;

async function persist(): Promise<void> {
  if (!crate) return;
  try { await store.save(crate); } catch { /* keep going in memory */ }
}

let view: CrateView | null = null;
let signedOut = false;
let signedOutByUser = signedOutFlag.get();
let summary: string | null = null;
let summaryAsked = false;
let signInOn = true;
let signInAsked = false;

/** Live checks go through the worker with the visitor's session: a signed-in Discogs crate only. */
const liveAllowed = (c: Crate): boolean => c.source === "discogs" && !!c.user && !signedOut;

/** Ids due a live check, leaving out those that failed in the last 15 minutes (404s included). */
const liveDue = (c: Crate, now = Date.now()): number[] =>
  liveToCheck(c, true, now).filter((id) => now - (liveFailedAt.get(id) ?? -Infinity) >= RETRY_AFTER_FAIL);

const indexSummary = (m: Meta) => `${m.dump} index`;

const host: CrateHost = {
  save: () => void persist(),
  readAgain: () => { if (crate?.user) void readCollection(crate.user); },
  async signOut() {
    liveRun++; // stops a live run under way, even one waiting out a 429
    await signOut();
    signedOut = true;
    signedOutByUser = true;
    signedOutFlag.set(true);
    showCrate();
  },
  async forget() {
    liveRun++; // stops a live run on the old crate
    csvSignInFlag.set(false);
    await store.forget().catch(() => {});
    crate = null;
    leaveCrate();
    view = null;
    signedOut = false;
    signedOutByUser = false;
    signedOutFlag.set(false);
    await showWelcome();
  },
  pickCSV: (f) => void importCSV(f),
  labelHosts: fetchLabelHosts,
};

/** The crate screen is about to be replaced: let go of anything it held on the page. */
function leaveCrate(): void { view?.dispose(); }

/** The crate screen; redrawn in place when it is already showing this crate. */
function showCrate(signIn = false, restore?: ViewState): void {
  if (!crate) return;
  if (signIn) signedOut = true;
  if (!store.persistent && !noticeShown) {
    noticeShown = true;
    notice = NOT_KEPT;
  }
  const opts = { signIn: signedOut, reason: signedOutByUser ? "signedOut" as const : "lapsed" as const, notice, summary, signInOn, kept: store.persistent };
  if (view && view.crate === crate && view.el.isConnected) view.update(opts);
  else view = mountCrate(root, crate, host, opts, restore);
  if (!summaryAsked) {
    summaryAsked = true;
    void fetchMeta().then((m) => {
      if (m.kind !== "ok") { summaryAsked = false; return; }
      summary = indexSummary(m.data);
      view?.update({ summary });
    });
  }
  if (!signInAsked) {
    signInAsked = true;
    void signInAvailable().then((on) => {
      if (on === signInOn) return;
      signInOn = on;
      view?.update({ signInOn });
    });
  }
}

async function showWelcome(message?: string): Promise<void> {
  leaveCrate();
  const [meta, available] = await Promise.all([fetchMeta(), signInAvailable()]);
  if (!store.persistent && !noticeShown) { noticeShown = true; notice = NOT_KEPT; }
  renderWelcome(root, {
    codeCount: meta.kind === "ok" ? meta.data.codes : null,
    signInNote: message ?? (available ? null : "Sign-in isn’t switched on here yet. You can still drop your CSV."),
    notice,
    onCSV: (f) => void importCSV(f),
  });
}

async function startLive(): Promise<void> {
  const run = ++liveRun; // a newer run (or a new crate) retires this one at its next check
  const c = crate;
  if (!c) return;
  const stopped = () => crate !== c || liveRun !== run || signedOut;
  if (!c.meta) {
    const m = await fetchMeta();
    if (m.kind !== "ok") return; // no meta, no live checks; try again next load
    c.meta = m.data;
    await persist();
  }
  if (stopped()) return; // a newer run or a new crate took over while the index was fetched
  if (dropCovered(c)) { await persist(); view?.refresh(); } // the index covers these now
  // Not signed in: no calls to Discogs; notes that can no longer be checked go after six hours.
  if (!liveAllowed(c)) {
    if (dropStaleLive(c)) { await persist(); view?.refresh(); }
    return;
  }
  // New releases with no note yet, and notes older than six hours (Discogs' terms).
  const ids = liveDue(c);
  if (!ids.length) { if (dropStaleLive(c)) { await persist(); view?.refresh(); } return; }
  liveActive = run;
  try {
    await liveCheck(ids, {
      onResult: (id, v) => {
        if (stopped()) return;
        c.live[id] = v;
        (c.liveAt ??= {})[id] = Date.now();
        void persist();
        if (view?.crate === c) view.refresh();
      },
      shouldStop: stopped,
      onSignIn: () => { if (!stopped() && crate === c) showCrate(true); },
      onFail: (id) => void liveFailedAt.set(id, Date.now()),
    });
    // Notes the run couldn't refresh are past Discogs' six hours: they go.
    if (crate === c && dropStaleLive(c)) { await persist(); view?.refresh(); }
  } finally { if (liveActive === run) liveActive = 0; }
}

async function importCSV(file: File): Promise<void> {
  csvSignInFlag.set(false); // a CSV chosen now: no earlier sign-in link may swap it later
  let records: VinylRecord[];
  try {
    records = parseCSV(await file.text());
  } catch (e) {
    await showWelcome(e instanceof CSVError ? e.message : "Couldn’t read that file.");
    return;
  }
  const meta = await fetchMeta();
  if (meta.kind !== "ok") return void (await showWelcome("Couldn’t reach Unsleeved. Try again in a moment."));
  leaveCrate();
  // The marks come along, and so does whose they are: a later sign-in as another account leaves them.
  const marksOf = crate?.source === "discogs" ? crate.user : crate?.marksOf ?? null;
  const next: Crate = { source: "csv", user: null, marksOf, records, indexVerdicts: {}, live: {}, liveAt: {}, states: crate?.states ?? {}, meta: meta.data };
  for (let i = 0; i < records.length; i += 100) {
    renderLoading(root, LOADING.dig, (i / records.length) * 0.9);
    const r = await postVerdicts(records.slice(i, i + 100));
    if (r.kind !== "ok") return void (await showWelcome("Couldn’t check those records. Try again in a moment."));
    Object.assign(next.indexVerdicts, r.data.verdicts);
  }
  crate = next;
  await persist();
  showCrate();
  void startLive();
}

/**
 * Reads the signed-in session's whole Discogs collection; `user` is who we expect, for the loading line.
 * On 401 the stored crate and marks stay, and sign-in is offered again.
 */
async function readCollection(user: string, quiet = false): Promise<void> {
  if (reading) return;
  reading = true;
  try { await readCollectionNow(user, quiet); } finally { reading = false; }
}

/**
 * A quiet read happens while the crate is on show: no loading screen, and when Discogs doesn't
 * answer the crate stays as it is, with its "Read from Discogs" age line.
 */
async function readCollectionNow(user: string, quiet: boolean): Promise<void> {
  if (!quiet) leaveCrate();
  const meta = await fetchMeta();
  if (!quiet) renderLoading(root, LOADING.user(user), 0);
  const records: VinylRecord[] = [];
  const indexVerdicts: Crate["indexVerdicts"] = {};
  let owner = "";
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    const r = await fetchCollectionPage(page);
    if (r.kind === "signIn") {
      if (crate) { showCrate(true); void startLive(); return; }
      return void (await showWelcome());
    }
    // The session changed account halfway through: what we have is not one collection.
    const mixed = r.kind === "ok" && page > 1 && r.data.user !== owner;
    if ((r.kind === "error" || mixed) && quiet) { quietFailedAt = Date.now(); return; }
    if (r.kind === "error" || mixed) {
      if (crate?.source === "discogs" && crate.user !== user) {
        // Read for another account and Discogs didn't answer: this is still the old account's crate,
        // shown signed out so nothing marked here is filed as theirs.
        notice = `Discogs didn’t answer. This is still ${crate.user}’s crate, as you left it.`;
        showCrate(true);
        void startLive();
        return;
      }
      if (crate) { notice = "Discogs didn’t answer. Your crate is as you left it."; showCrate(); void startLive(); return; }
      return void (await showWelcome("Discogs didn’t answer. Try again in a moment."));
    }
    owner = r.data.user;
    pages = r.data.pages;
    records.push(...r.data.records);
    Object.assign(indexVerdicts, r.data.verdicts);
    if (!quiet) renderLoading(root, LOADING.progress(user, records.length, r.data.items), (records.length / Math.max(1, r.data.items)) * 0.9);
  }
  signedOut = false;
  signedOutByUser = false;
  signedOutFlag.set(false);
  // Marks belong to one collector: kept for the same account, and for a CSV the visitor signed in
  // from unless its marks came from another account. Another account on this browser starts clean.
  const same = !!crate && (crate.source === "csv" ? !crate.marksOf || crate.marksOf === owner : crate.user === owner);
  crate = {
    source: "discogs", user: owner, records, indexVerdicts, readAt: Date.now(),
    live: same ? crate!.live : {}, liveAt: same ? crate!.liveAt ?? {} : {}, states: same ? crate!.states : {},
    meta: meta.kind === "ok" ? meta.data : crate?.meta ?? null,
  };
  dropCovered(crate);
  await persist();
  // A quiet read keeps what the collector had open: the record, filter, search and scroll.
  showCrate(false, quiet && same ? view?.state() : undefined);
  void startLive();
}

/**
 * A crate left open: every minute, and when the tab comes back, read it again if Discogs' six hours have
 * passed, and check live notes that have gone stale (signed in only; otherwise stale notes go).
 * A failed read waits 15 minutes.
 */
function watch(): void {
  const tick = () => {
    const c = crate;
    if (!c) return;
    const now = Date.now();
    // Every tick, whatever else runs: a note past six hours goes. A live run's own results are
    // written with the time they arrived, so they are never the ones dropped.
    if (dropStaleLive(c, now)) { void persist(); view?.refresh(); }
    if (reading || !view?.el.isConnected) return;
    view.refresh(); // keeps "Read from Discogs 3 hours ago" honest
    if (needsReread(c, now) && !signedOut) {
      if (now - quietFailedAt >= RETRY_AFTER_FAIL && c.user) void readCollection(c.user, true);
    } else if (liveAllowed(c) && !liveActive && liveDue(c, now).length) void startLive();
  };
  setInterval(tick, MINUTE);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tick(); });
}

async function boot(): Promise<void> {
  renderLoading(root, LOADING.dig, 0);
  store = await openStore();
  watch();
  try { crate = await store.load(); } catch { crate = null; }
  if (crate) dropCovered(crate);
  if (crate?.source === "csv" && csvSignInFlag.get()) {
    // Back from "Sign in with Discogs to check it": read the collection, marks kept.
    csvSignInFlag.set(false);
    const me = await fetchMe();
    if (me.kind === "ok") return readCollection(me.data.user);
  }
  if (crate) {
    // A Discogs crate: always ask who the session is now (one same-origin call). Another account may
    // have signed in since (after a lapse, say), and its marks must never land in this crate.
    const wasSignedOut = signedOutFlag.get();
    if (crate.source === "discogs") {
      const me = await fetchMe();
      if (me.kind === "ok") {
        signedOutFlag.set(false); // signed in again: a later lapse says so in its own words
        signedOutByUser = false;
        // Another account: read theirs. The same one: only when Discogs' six hours have passed.
        if (me.data.user !== crate.user || needsReread(crate)) return readCollection(me.data.user);
      } else if (me.kind === "signIn" || wasSignedOut) {
        // Signed out on purpose and Discogs can't tell us otherwise: keep showing it signed out.
        showCrate(true);
        void startLive();
        return;
      }
    }
    showCrate();
    void startLive();
    return;
  }
  const me = await fetchMe();
  if (me.kind === "ok") return readCollection(me.data.user);
  await showWelcome();
}

void boot();
