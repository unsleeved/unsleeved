// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixtureCrate } from "./crate-fixture";
import type { Crate } from "../page/store";

const KEY = "unsleeved.signedOut";
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };

let me: { kind: "ok"; data: { user: string } } | { kind: "signIn" } | { kind: "error"; status: number };
let stored: Crate;
let collectionPage: (n: number) => Promise<unknown> = async () => ({ kind: "error", status: 500 });
const liveCalls: number[][] = [];
type LiveOpts = { onResult: (id: number, v: unknown) => void; onFail?: (id: number) => void };
let liveBehaviour: ((ids: number[], opts: LiveOpts) => void | Promise<void>) | null = null;
let saved: Crate | null = null;
let verdictsReply: unknown = { kind: "error", status: 500 };

vi.mock("../page/api", async () => ({
  fetchMe: async () => me,
  fetchMeta: async () => ({ kind: "ok", data: { maxReleaseID: 39000000, dump: "December 2026", codes: 5, builtOn: "x" } }),
  fetchCollectionPage: (n: number) => collectionPage(n),
  fetchLabelHosts: async () => [],
  postVerdicts: async () => verdictsReply,
  signInAvailable: async () => true,
  signOut: async () => {},
}));
vi.mock("../page/live", () => ({
  liveCheck: async (ids: number[], opts: LiveOpts) => { liveCalls.push(ids); await liveBehaviour?.(ids, opts); },
}));
vi.mock("../page/store", async (orig) => ({
  ...(await orig<typeof import("../page/store")>()),
  openStore: async () => ({ persistent: true, load: async () => stored, save: async (c: Crate) => { saved = c; }, forget: async () => {} }),
}));

describe("opening the page after signing out on purpose", () => {
  let memory: Map<string, string>;
  beforeEach(() => {
    vi.resetModules();
    memory = new Map([[KEY, "1"]]);
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
    });
    document.body.innerHTML = '<main id="app"></main>';
    stored = fixtureCrate();
    stored.readAt = Date.now();
  });
  const realStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  afterEach(() => {
    document.body.innerHTML = "";
    if (realStorage) Object.defineProperty(globalThis, "localStorage", realStorage);
  });

  it("still signed out: shows the crate signed out, in the collector's words", async () => {
    me = { kind: "signIn" };
    await import("../page/main");
    await settle();
    expect(document.querySelector(".banner")!.textContent).toContain("Signed out. Your crate and marks are still here.");
    expect([...document.querySelectorAll("#crate-menu .menu-item")].map((i) => i.textContent)).toEqual(["Sign in with Discogs", "Forget this crate"]);
    document.querySelector<HTMLElement>(".contribute")!.click();
    expect(document.querySelector(".sheet-foot a")).toBeNull();
    expect(memory.get(KEY)).toBe("1");
  });

  it("Discogs can't be reached: still shows the crate signed out", async () => {
    me = { kind: "error", status: 0 };
    await import("../page/main");
    await settle();
    expect(document.querySelector(".banner")!.textContent).toContain("Signed out. Your crate and marks are still here.");
    expect([...document.querySelectorAll("#crate-menu .menu-item")].map((i) => i.textContent)).toEqual(["Sign in with Discogs", "Forget this crate"]);
    expect(memory.get(KEY)).toBe("1");
  });

  it("signed in again: clears the reminder and shows the crate signed in", async () => {
    me = { kind: "ok", data: { user: "digger" } };
    await import("../page/main");
    await settle();
    expect(memory.has(KEY)).toBe(false);
    expect(document.querySelector<HTMLElement>(".banner")!.hidden).toBe(true);
    expect([...document.querySelectorAll("#crate-menu .menu-item")].map((i) => i.textContent)).toContain("Sign out");
  });

  it("a later lapse then says Discogs asked, not Signed out", async () => {
    me = { kind: "ok", data: { user: "digger" } };
    await import("../page/main");
    await settle();
    expect(memory.has(KEY)).toBe(false);
    vi.resetModules();
    stored.readAt = Date.now() - 7 * 3600_000;
    me = { kind: "signIn" };
    document.body.innerHTML = '<main id="app"></main>';
    await import("../page/main");
    await settle();
    expect(document.querySelector(".banner")!.textContent).toContain("Discogs asked to sign in again");
  });
});

describe("a crate left open", () => {
  const HOUR = 3600_000;
  let reads: number;
  const mins = (n: number) => vi.advanceTimersByTimeAsync(n * 60_000);
  const boot = async () => { await import("../page/main"); await vi.advanceTimersByTimeAsync(10); };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    const memory = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
    });
    document.body.innerHTML = '<main id="app"></main>';
    me = { kind: "ok", data: { user: "digger" } };
    stored = fixtureCrate();
    stored.readAt = Date.now();
    reads = 0;
    liveCalls.length = 0;
    liveBehaviour = null;
    saved = null;
    const records = stored.records.slice(0, 3);
    collectionPage = async () => { reads++; return { kind: "ok", data: { records, verdicts: {}, page: 1, pages: 1, items: 3, user: "digger" } }; };
  });
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });

  it("reads a signed-in crate again, quietly, once six hours have passed", async () => {
    await boot();
    expect(reads).toBe(0);
    await mins(5 * 60);
    expect(reads).toBe(0);
    await mins(61);
    expect(reads).toBe(1);
    expect(document.querySelector(".loading")).toBeNull();
    expect(document.querySelectorAll(".grid .tile").length).toBeLessThanOrEqual(3);
    expect(document.querySelector(".read-line")!.textContent).toBe("Read from Discogs just now");
    await mins(120);
    expect(reads).toBe(1); // fresh again
  });

  it("when the tab comes back it checks at once", async () => {
    await boot();
    vi.setSystemTime(Date.now() + 7 * HOUR); // the laptop slept, no timer fired
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(10);
    expect(reads).toBe(1);
  });

  it("a failed read keeps the crate and its age, and is not tried again for 15 minutes", async () => {
    collectionPage = async () => { reads++; return { kind: "error", status: 500 }; };
    await boot();
    await mins(6 * 60 + 1);
    expect(reads).toBe(1);
    expect(document.querySelectorAll(".grid .tile").length).toBeGreaterThan(3);
    expect(document.querySelector(".read-line")!.textContent).toBe("Read from Discogs 6 hours ago");
    await mins(13);
    expect(reads).toBe(1);
    await mins(3);
    expect(reads).toBe(2);
  });

  it("a lapsed session shows the sign-in banner and stops asking", async () => {
    collectionPage = async () => { reads++; return { kind: "signIn" }; };
    await boot();
    await mins(6 * 60 + 1);
    expect(document.querySelector(".banner")!.textContent).toContain("Discogs asked to sign in again");
    await mins(60);
    expect(reads).toBe(1);
  });

  it("live notes older than six hours are checked again when signed in, one run at a time", async () => {
    const id = stored.records[0].id;
    stored.meta = { dump: "December 2026", maxReleaseID: 1 };
    stored.live = { [id]: { type: "noSign" } };
    stored.liveAt = { [id]: Date.now() - 3 * HOUR }; // stale three hours before the crate is
    await boot();
    liveCalls.length = 0;
    await mins(2 * 60);
    expect(liveCalls.filter((c) => c.includes(id))).toEqual([]);
    await mins(61);
    expect(liveCalls.some((c) => c.includes(id))).toBe(true);
    expect(reads).toBe(0); // the crate itself is not due yet
  });

  it("a CSV crate never calls Discogs: stale live notes go, nothing is checked", async () => {
    stored.source = "csv";
    stored.user = null;
    stored.readAt = null;
    const id = stored.records[0].id;
    stored.meta = { dump: "December 2026", maxReleaseID: 1 };
    stored.live = { [id]: { type: "confirmed", detection: { kind: "notes", snippet: "card", spots: [], redeemURL: null, expiry: null, bandcamp: false } } };
    stored.liveAt = { [id]: Date.now() };
    await boot();
    expect(liveCalls).toEqual([]);
    expect(stored.live[id]).toBeDefined(); // still fresh
    await mins(6 * 60 + 1);
    expect(liveCalls).toEqual([]);
    expect(stored.live[id]).toBeUndefined();
    expect(reads).toBe(0); // a CSV is never read from Discogs
  });

  it("signed out: no live checks either", async () => {
    me = { kind: "signIn" };
    stored.readAt = Date.now() - 7 * HOUR;
    stored.meta = { dump: "December 2026", maxReleaseID: 1 };
    await boot();
    await mins(10);
    expect(document.querySelector(".banner")!.textContent).toContain("sign in");
    expect(liveCalls).toEqual([]);
  });


  it("a quiet re-read keeps the open record, filter and search, and focus only if it was in the panel", async () => {
    const keep = stored.records.slice(0, 3);
    const id = keep[0].id;
    collectionPage = async () => { reads++; return { kind: "ok", data: { records: stored.records, verdicts: {}, page: 1, pages: 1, items: stored.records.length, user: "digger" } }; };
    await boot();
    document.querySelector<HTMLElement>(".chip:last-child")!.click(); // Whole crate
    const search = document.querySelector<HTMLInputElement>(".search")!;
    search.value = keep[0].title.slice(0, 6);
    search.dispatchEvent(new Event("input"));
    document.querySelector<HTMLElement>(`.tile[data-id="${id}"]`)!.click();
    document.querySelector<HTMLElement>("aside")!.scrollTop = 120;
    (document.activeElement as HTMLElement).blur();
    await mins(6 * 60 + 1);
    expect(reads).toBe(1);
    expect(document.querySelector(".chip.on")!.getAttribute("aria-label")).toMatch(/^Whole crate/);
    expect(document.querySelector<HTMLInputElement>(".search")!.value).toBe(keep[0].title.slice(0, 6));
    expect(document.querySelector(".crate-screen.has-detail")).not.toBeNull();
    expect(document.querySelector("aside h2")!.textContent).toBe(keep[0].title);
    expect(document.querySelector<HTMLElement>("aside")!.scrollTop).toBe(120);
    expect(document.activeElement === document.querySelector("aside")).toBe(false); // focus wasn't there
  });

  it("brings focus back to the panel when it was there", async () => {
    const id = stored.records[0].id;
    await boot();
    document.querySelector<HTMLElement>(".chip:last-child")!.click();
    document.querySelector<HTMLElement>(`.tile[data-id="${id}"]`)!.click(); // focuses the panel
    expect(document.activeElement).toBe(document.querySelector("aside"));
    await mins(6 * 60 + 1);
    expect(reads).toBe(1);
    expect(document.activeElement).toBe(document.querySelector("aside"));
  });

  it("closes the panel when its record has left the collection", async () => {
    const gone = stored.records[5].id;
    await boot(); // the re-read crate holds only the first three records
    document.querySelector<HTMLElement>(".chip:last-child")!.click();
    document.querySelector<HTMLElement>(`.tile[data-id="${gone}"]`)!.click();
    expect(document.querySelector(".crate-screen.has-detail")).not.toBeNull();
    await mins(6 * 60 + 1);
    expect(reads).toBe(1);
    expect(document.querySelector(".crate-screen.has-detail")).toBeNull();
    expect(document.querySelector(".chip.on")!.getAttribute("aria-label")).toMatch(/^Whole crate/);
  });
});

describe("signed in, live notes that can't be refreshed", () => {
  const HOUR = 3600_000;
  const mins = (n: number) => vi.advanceTimersByTimeAsync(n * 60_000);
  const boot = async () => { await import("../page/main"); await vi.advanceTimersByTimeAsync(10); };
  let reads = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    const memory = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
    });
    document.body.innerHTML = '<main id="app"></main>';
    me = { kind: "ok", data: { user: "digger" } };
    stored = fixtureCrate();
    stored.readAt = Date.now();
    stored.meta = { dump: "December 2026", maxReleaseID: 1 };
    reads = 0;
    liveCalls.length = 0;
    liveBehaviour = null;
    saved = null;
    collectionPage = async () => { reads++; return { kind: "error", status: 500 }; };
  });
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });

  it("a stale note whose check fails goes after the run", async () => {
    const id = stored.records[0].id;
    stored.live = { [id]: { type: "noSign" } };
    stored.liveAt = { [id]: Date.now() - 7 * HOUR };
    liveBehaviour = (ids, opts) => { for (const i of ids) opts.onFail?.(i); };
    await boot();
    expect(liveCalls[0]).toContain(id);
    expect(stored.live[id]).toBeUndefined();
  });

  it("while a failed re-read waits its 15 minutes, notes that went stale go", async () => {
    const id = stored.records[0].id;
    stored.live = { [id]: { type: "noSign" } };
    stored.liveAt = { [id]: Date.now() };
    liveBehaviour = () => new Promise(() => {}); // a run that never ends: only the watcher can drop the note
    await boot();
    await mins(6 * 60 + 1); // the crate is due, the quiet read fails
    expect(reads).toBe(1);
    await mins(2); // inside the 15-minute wait
    expect(stored.live[id]).toBeUndefined();
  });

  it("an id that failed is not asked again for 15 minutes", async () => {
    const id = stored.records[0].id;
    liveBehaviour = (ids, opts) => { for (const i of ids) opts.onFail?.(i); };
    await boot();
    expect(liveCalls.flat().filter((i) => i === id)).toHaveLength(1);
    await mins(14);
    expect(liveCalls.flat().filter((i) => i === id)).toHaveLength(1);
    await mins(2);
    expect(liveCalls.flat().filter((i) => i === id)).toHaveLength(2);
  });
});

describe("a CSV crate and the sign-in link", () => {
  const FLAG = "unsleeved.csvSignIn";
  let memory: Map<string, string>;
  beforeEach(() => {
    vi.resetModules();
    memory = new Map();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
    });
    document.body.innerHTML = '<main id="app"></main>';
    stored = fixtureCrate();
    stored.source = "csv";
    stored.user = null;
    stored.readAt = null;
    saved = null;
    liveBehaviour = null;
    me = { kind: "ok", data: { user: "digger" } };
  });
  afterEach(() => { document.body.innerHTML = ""; });

  it("after signing in from the link, the collection is read from Discogs and the marks come along", async () => {
    memory.set(FLAG, "1");
    const marks = stored.states;
    const records = stored.records.slice(0, 5);
    let reads = 0;
    collectionPage = async () => { reads++; return { kind: "ok", data: { records, verdicts: {}, page: 1, pages: 1, items: records.length, user: "digger" } }; };
    await import("../page/main");
    await settle();
    expect(reads).toBe(1);
    expect(memory.has(FLAG)).toBe(false);
    expect(saved!.source).toBe("discogs");
    expect(saved!.user).toBe("digger");
    expect(saved!.states).toEqual(marks);
    expect([...document.querySelectorAll("#crate-menu .menu-item")].map((i) => i.textContent)).toContain("Sign out");
  });

  it("the link came back without a session: the flag goes and the CSV crate stays", async () => {
    memory.set(FLAG, "1");
    me = { kind: "signIn" };
    let reads = 0;
    collectionPage = async () => { reads++; return { kind: "error", status: 500 }; };
    await import("../page/main");
    await settle();
    expect(reads).toBe(0);
    expect(memory.has(FLAG)).toBe(false);
    expect(saved?.source ?? "csv").toBe("csv");
    expect(document.querySelectorAll(".grid .tile").length).toBeGreaterThan(0);
  });

  it("without the flag a CSV crate is left as it is, even when a session exists", async () => {
    let reads = 0;
    collectionPage = async () => { reads++; return { kind: "error", status: 500 }; };
    await import("../page/main");
    await settle();
    expect(reads).toBe(0);
    expect(saved?.source ?? "csv").toBe("csv");
  });
});

describe("the CSV sign-in flag never outlives the visitor's choice", () => {
  const FLAG = "unsleeved.csvSignIn";
  let memory: Map<string, string>;
  beforeEach(() => {
    vi.resetModules();
    memory = new Map([[FLAG, "1"]]);
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
    });
    document.body.innerHTML = '<main id="app"></main>';
    saved = null;
    liveBehaviour = null;
  });
  afterEach(() => { document.body.innerHTML = ""; vi.unstubAllGlobals(); });

  it("Forget this crate clears it", async () => {
    stored = fixtureCrate();
    stored.readAt = Date.now();
    me = { kind: "ok", data: { user: "digger" } };
    vi.stubGlobal("confirm", () => true);
    await import("../page/main");
    await settle();
    expect(memory.get(FLAG)).toBe("1"); // a Discogs crate: boot leaves it alone
    const forget = [...document.querySelectorAll<HTMLElement>("#crate-menu .menu-item")].find((i) => i.textContent === "Forget this crate")!;
    forget.click();
    await settle();
    expect(memory.has(FLAG)).toBe(false);
  });

  it("choosing a CSV clears it", async () => {
    stored = null as unknown as Crate; // nothing stored: the welcome screen
    me = { kind: "signIn" };
    await import("../page/main");
    await settle();
    // Clear what boot might have done, so only the CSV choice is under test.
    memory.set(FLAG, "1");
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [new File(["Catalog#,Artist,Title,Label,Format,Rating,Released,release_id\n"], "c.csv")] } });
    document.querySelector(".welcome, main#app > *")!.dispatchEvent(drop);
    await settle();
    expect(memory.has(FLAG)).toBe(false);
  });
});

describe("stale notes leave even while a run is busy", () => {
  const HOUR = 3600_000;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    const memory = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
    });
    document.body.innerHTML = '<main id="app"></main>';
    me = { kind: "ok", data: { user: "digger" } };
    stored = fixtureCrate();
    stored.readAt = Date.now();
    stored.meta = { dump: "December 2026", maxReleaseID: 1 };
    liveCalls.length = 0;
    saved = null;
  });
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });

  it("a note that goes stale mid-run is gone on the next tick", async () => {
    const [a, b] = stored.records.map((r) => r.id);
    stored.live = { [a]: { type: "noSign" } };
    stored.liveAt = { [a]: Date.now() - 6 * HOUR + 60_000 }; // stale in a minute
    let written = 0;
    liveBehaviour = (_ids, opts) => new Promise<void>(() => {
      // The run stays busy; a result written now is fresh and must survive the ticks.
      setTimeout(() => { opts.onResult(b, { type: "noSign" }); written++; }, 30_000);
    });
    await import("../page/main");
    await vi.advanceTimersByTimeAsync(10);
    expect(liveCalls.length).toBe(1);
    expect(stored.live[a]).toBeDefined();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(written).toBe(1);
    expect(stored.live[a]).toBeUndefined();
    expect(stored.live[b]).toEqual({ type: "noSign" });
    expect(liveCalls.length).toBe(1); // still the one run
  });
});

describe("another Discogs account signed in on this browser", () => {
  const HOUR = 3600_000;
  let memory: Map<string, string>;
  let reads: number;
  const mins = (n: number) => vi.advanceTimersByTimeAsync(n * 60_000);
  const boot = async () => { await import("../page/main"); await vi.advanceTimersByTimeAsync(10); };
  const pageAs = (user: string) => {
    const records = stored.records.slice(0, 3);
    collectionPage = async () => { reads++; return { kind: "ok", data: { records, verdicts: {}, page: 1, pages: 1, items: 3, user } }; };
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    memory = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
    });
    document.body.innerHTML = '<main id="app"></main>';
    me = { kind: "ok", data: { user: "digger" } };
    stored = fixtureCrate(); // digger's crate, with marks
    stored.readAt = Date.now();
    stored.live = { [stored.records[0].id]: { type: "noSign" } };
    stored.liveAt = { [stored.records[0].id]: Date.now() };
    reads = 0;
    saved = null;
    liveCalls.length = 0;
    liveBehaviour = null;
  });
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ""; });

  it("opening a stale crate reads the signed-in account's collection, without the old marks", async () => {
    stored.readAt = Date.now() - 7 * HOUR;
    me = { kind: "ok", data: { user: "neighbour" } };
    pageAs("neighbour");
    await boot();
    expect(reads).toBe(1);
    expect(saved!.user).toBe("neighbour");
    expect(saved!.states).toEqual({});
    expect(saved!.live).toEqual({});
    expect(saved!.liveAt).toEqual({});
  });

  it("signed out last time and back as someone else: reads their collection", async () => {
    memory.set("unsleeved.signedOut", "1");
    me = { kind: "ok", data: { user: "neighbour" } };
    pageAs("neighbour");
    await boot();
    expect(reads).toBe(1);
    expect(saved!.user).toBe("neighbour");
    expect(saved!.states).toEqual({});
  });

  it("a lapsed sign-in, then signing in as someone else: their collection at once, not hours later", async () => {
    // digger's session lapsed (nothing is kept for that), and the sign-in link brought back neighbour.
    me = { kind: "ok", data: { user: "neighbour" } };
    pageAs("neighbour");
    await boot();
    expect(reads).toBe(1);
    expect(saved!.user).toBe("neighbour");
    expect(saved!.states).toEqual({});
    expect(saved!.live).toEqual({});
  });

  it("another account signs in and Discogs doesn't answer: the crate stays digger's, never shown as theirs", async () => {
    me = { kind: "ok", data: { user: "neighbour" } };
    collectionPage = async () => { reads++; return { kind: "error", status: 500 }; };
    await boot();
    expect(reads).toBe(1);
    expect(saved).toBeNull();
    const banner = document.querySelector(".banner")!.textContent!;
    expect(banner).toContain("This is still digger’s crate");
    expect(banner).toContain("Sign in with Discogs");
  });

  it("a fresh crate whose session lapsed says so at once, and checks nothing live", async () => {
    me = { kind: "signIn" };
    stored.meta = { dump: "December 2026", maxReleaseID: 1 };
    await boot();
    expect(reads).toBe(0);
    expect(document.querySelector(".banner")!.textContent).toContain("Discogs asked to sign in again");
    await mins(10);
    expect(liveCalls).toEqual([]);
  });

  it("the same account on a fresh crate: no read, the crate shows signed in", async () => {
    pageAs("digger");
    await boot();
    expect(reads).toBe(0);
    expect([...document.querySelectorAll("#crate-menu .menu-item")].map((i) => i.textContent)).toContain("Sign out");
  });

  it("a quiet re-read files the records under the session's account, never the old name", async () => {
    pageAs("neighbour"); // digger at boot; the session changed account while the page stayed open
    await boot();
    expect(reads).toBe(0);
    await mins(6 * 60 + 1);
    expect(reads).toBe(1);
    expect(saved!.user).toBe("neighbour");
    expect(saved!.states).toEqual({});
    expect(saved!.live).toEqual({});
  });

  it("the same account keeps its marks", async () => {
    const states = stored.states;
    pageAs("digger");
    await boot();
    await mins(6 * 60 + 1);
    expect(reads).toBe(1);
    expect(saved!.user).toBe("digger");
    expect(saved!.states).toEqual(states);
  });
});

describe("a CSV crate remembers whose marks it carries", () => {
  const FLAG = "unsleeved.csvSignIn";
  let memory: Map<string, string>;
  let reads: number;
  const pageAs = (user: string) => {
    const records = stored.records.slice(0, 3);
    collectionPage = async () => { reads++; return { kind: "ok", data: { records, verdicts: {}, page: 1, pages: 1, items: 3, user } }; };
  };
  beforeEach(() => {
    vi.resetModules();
    memory = new Map([[FLAG, "1"]]); // back from "Sign in with Discogs to check it"
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
    });
    document.body.innerHTML = '<main id="app"></main>';
    stored = fixtureCrate();
    stored.source = "csv";
    stored.user = null;
    stored.readAt = null;
    stored.marksOf = "digger"; // the marks came from digger's Discogs crate
    saved = null;
    reads = 0;
    liveBehaviour = null;
  });
  afterEach(() => { document.body.innerHTML = ""; });

  it("signing in as another account leaves the marks behind", async () => {
    me = { kind: "ok", data: { user: "neighbour" } };
    pageAs("neighbour");
    await import("../page/main");
    await settle();
    expect(reads).toBe(1);
    expect(saved!.user).toBe("neighbour");
    expect(saved!.states).toEqual({});
  });

  it("signing in as the account the marks came from keeps them", async () => {
    const states = stored.states;
    me = { kind: "ok", data: { user: "digger" } };
    pageAs("digger");
    await import("../page/main");
    await settle();
    expect(saved!.user).toBe("digger");
    expect(saved!.states).toEqual(states);
  });

  it("a CSV whose marks belong to no account keeps them for whoever signs in", async () => {
    stored.marksOf = null;
    const states = stored.states;
    me = { kind: "ok", data: { user: "neighbour" } };
    pageAs("neighbour");
    await import("../page/main");
    await settle();
    expect(saved!.states).toEqual(states);
  });

  it("a new CSV keeps the marks and whose they are", async () => {
    memory.clear();
    stored.records = []; // an empty CSV crate offers "Drop your CSV"
    me = { kind: "signIn" };
    verdictsReply = { kind: "ok", data: { verdicts: {} } };
    await import("../page/main");
    await settle();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const csv = "Catalog#,Artist,Title,Label,Format,Rating,Released,release_id\nX1,A,T,L,Vinyl,,2020,123\n";
    Object.defineProperty(input, "files", { value: [new File([csv], "c.csv")] });
    input.dispatchEvent(new Event("change"));
    await settle();
    expect(saved!.source).toBe("csv");
    expect(saved!.marksOf).toBe("digger");
    expect(saved!.states).toEqual(stored.states);
    verdictsReply = { kind: "error", status: 500 };
  });
});
