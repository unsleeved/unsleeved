// @vitest-environment happy-dom
// The real live.ts against a stubbed fetch: what signing out does to a run under way.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixtureCrate } from "./crate-fixture";
import type { Crate } from "../page/store";

let stored: Crate;
vi.mock("../page/api", async () => ({
  fetchMe: async () => ({ kind: "ok", data: { user: "digger" } }),
  fetchMeta: async () => ({ kind: "ok", data: { maxReleaseID: 1, dump: "December 2026", codes: 5, builtOn: "x" } }),
  fetchCollectionPage: async () => ({ kind: "error", status: 500 }),
  fetchLabelHosts: async () => [],
  postVerdicts: async () => ({ kind: "error", status: 500 }),
  signInAvailable: async () => true,
  signOut: async () => {},
}));
vi.mock("../page/store", async (orig) => ({
  ...(await orig<typeof import("../page/store")>()),
  openStore: async () => ({ persistent: true, load: async () => stored, save: async () => {}, forget: async () => {} }),
}));

describe("signing out during a live run", () => {
  let calls: string[];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    const memory = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) },
    });
    document.body.innerHTML = '<main id="app"></main>';
    stored = fixtureCrate();
    stored.readAt = Date.now();
    stored.meta = { dump: "December 2026", maxReleaseID: 1 }; // every record is newer than the index
    calls = [];
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

  const signOut = async () => {
    const item = [...document.querySelectorAll<HTMLElement>("#crate-menu .menu-item")].find((i) => i.textContent === "Sign out")!;
    item.click();
    await vi.advanceTimersByTimeAsync(0);
  };

  it("sends no more /api/release calls after Sign out", async () => {
    vi.stubGlobal("fetch", vi.fn(async (u: string) => { calls.push(u); return new Response('{"notes":"x","formats":[]}'); }));
    await import("../page/main");
    await vi.advanceTimersByTimeAsync(10);
    expect(calls.length).toBe(1);
    await signOut();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(calls.length).toBe(1);
  });

  it("not even after a pending 429 wait", async () => {
    vi.stubGlobal("fetch", vi.fn(async (u: string) => { calls.push(u); return new Response("", { status: 429, headers: { "retry-after": "60" } }); }));
    await import("../page/main");
    await vi.advanceTimersByTimeAsync(10);
    expect(calls.length).toBe(1); // waiting a minute before the retry
    await signOut();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(calls.length).toBe(1);
  });
});
