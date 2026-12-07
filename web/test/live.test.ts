import { describe, expect, it } from "vitest";
import { liveCheck } from "../page/live";
import type { Verdict } from "../src/shared/types";

const ok = (notes: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ notes, formats: [] }), { status: 200, headers });

function rig(script: (id: number, call: number) => Response | Promise<Response> | Error) {
  const calls: number[] = [];
  const sleeps: number[] = [];
  const got: [number, Verdict][] = [];
  const counts = new Map<number, number>();
  const fetch = (async (url: string) => {
    expect(url).toMatch(/^\/api\/release\/\d+$/); // through the worker, signed; never Discogs directly
    const id = Number(url.split("/").pop());
    calls.push(id);
    const n = (counts.get(id) ?? 0) + 1;
    counts.set(id, n);
    const r = script(id, n);
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof globalThis.fetch;
  const opts = {
    fetch,
    sleep: async (ms: number) => void sleeps.push(ms),
    onResult: (id: number, v: Verdict) => void got.push([id, v]),
  };
  return { calls, sleeps, got, opts };
}

describe("liveCheck", () => {
  it("checks each id, paced at 24 a minute", async () => {
    const r = rig((id) => ok(id === 2 ? "Includes download card" : "Nothing special"));
    await liveCheck([1, 2, 3], r.opts);
    expect(r.got.map(([i]) => i)).toEqual([1, 2, 3]);
    expect(r.got[0][1].type).toBe("noSign");
    expect(r.got[1][1].type).toBe("confirmed");
    expect(r.sleeps).toEqual([60000 / 24, 60000 / 24]);
  });

  it("waits 60 s on a 429 and retries once", async () => {
    const r = rig((id, n) => (id === 2 && n === 1 ? new Response("", { status: 429 }) : ok("x")));
    await liveCheck([1, 2, 3], r.opts);
    expect(r.calls).toEqual([1, 2, 2, 3]);
    expect(r.sleeps.filter((s) => s === 60000)).toHaveLength(1);
    expect(r.got.map(([i]) => i)).toEqual([1, 2, 3]);
  });

  it("skips an id after a second 429 and still runs the next", async () => {
    const r = rig((id) => (id === 2 ? new Response("", { status: 429 }) : ok("x")));
    await liveCheck([1, 2, 3], r.opts);
    expect(r.calls).toEqual([1, 2, 2, 3]);
    expect(r.sleeps.filter((s) => s === 60000)).toHaveLength(2); // the retry, then the cool-down before 3
    expect(r.got.map(([i]) => i)).toEqual([1, 3]);
  });

  it("treats remaining 0 as a rate limit signal and waits a minute before the next id", async () => {
    const r = rig((id) => ok("x", id === 1 ? { "x-discogs-ratelimit-remaining": "0" } : {}));
    await liveCheck([1, 2], r.opts);
    expect(r.got.map(([i]) => i)).toEqual([1, 2]);
    expect(r.sleeps).toContain(60000);
  });

  it("leaves ids unchecked on 404 or a network error", async () => {
    const r = rig((id) => (id === 1 ? new Response("", { status: 404 }) : id === 2 ? new Error("offline") : ok("x")));
    await liveCheck([1, 2, 3], r.opts);
    expect(r.got.map(([i]) => i)).toEqual([3]);
  });

  it("stops at a 401 and says sign-in is needed", async () => {
    const r = rig((id) => (id === 2 ? new Response('{"signIn":true}', { status: 401 }) : ok("x")));
    let asked = 0;
    await liveCheck([1, 2, 3], { ...r.opts, onSignIn: () => void asked++ });
    expect(r.calls).toEqual([1, 2]);
    expect(r.got.map(([i]) => i)).toEqual([1]);
    expect(asked).toBe(1);
  });

  it("sends the session cookie", async () => {
    const seen: RequestInit[] = [];
    const fetch = (async (_u: string, init: RequestInit) => { seen.push(init); return ok("x"); }) as unknown as typeof globalThis.fetch;
    await liveCheck([1], { fetch, sleep: async () => {}, onResult: () => {} });
    expect(seen[0].credentials).toBe("same-origin");
  });

  it("waits for Discogs' Retry-After when it is longer than a minute", async () => {
    const r = rig((id, n) => (id === 1 && n === 1 ? new Response("", { status: 429, headers: { "retry-after": "120" } }) : ok("x")));
    await liveCheck([1], r.opts);
    expect(r.calls).toEqual([1, 1]);
    expect(r.sleeps).toEqual([120_000]);
  });

  it("a short or missing Retry-After still waits a minute", async () => {
    const r = rig((id, n) => (n === 1 ? new Response("", { status: 429, headers: id === 1 ? { "retry-after": "5" } : {} }) : ok("x")));
    await liveCheck([1, 2], r.opts);
    expect(r.sleeps).toEqual([60_000, 60000 / 24, 60_000]);
  });

  it("after a failed retry the next id waits the cool-down before its first call", async () => {
    const r = rig((id) => (id === 1 ? new Response("", { status: 429, headers: { "retry-after": "90" } }) : ok("x")));
    await liveCheck([1, 2], r.opts);
    expect(r.calls).toEqual([1, 1, 2]);
    expect(r.sleeps).toEqual([90_000, 60000 / 24, 90_000]);
    expect(r.got.map(([i]) => i)).toEqual([2]);
  });

  it("reports the ids it couldn't check: 404, other errors, offline, still limited", async () => {
    const failed: number[] = [];
    const r = rig((id) =>
      id === 1 ? new Response("", { status: 404 })
      : id === 2 ? new Response("", { status: 502 })
      : id === 3 ? new Error("offline")
      : id === 4 ? new Response("", { status: 429 })
      : ok("x"));
    await liveCheck([1, 2, 3, 4, 5], { ...r.opts, onFail: (id) => void failed.push(id) });
    expect(failed).toEqual([1, 2, 3, 4]);
    expect(r.got.map(([i]) => i)).toEqual([5]);
  });

  it("stops when asked to", async () => {
    const r = rig(() => ok("x"));
    let stop = false;
    await liveCheck([1, 2, 3], { ...r.opts, onResult: (id, v) => { r.opts.onResult(id, v); stop = true; }, shouldStop: () => stop });
    expect(r.got).toHaveLength(1);
  });
});

describe("liveCheck stopping", () => {
  it("does not fetch again when stopped during a sleep", async () => {
    const calls: number[] = [];
    let stop = false;
    const fetch = (async (u: string) => { calls.push(Number(u.split("/").pop())); return ok("x"); }) as unknown as typeof globalThis.fetch;
    const got: number[] = [];
    await liveCheck([1, 2, 3], {
      fetch,
      sleep: async () => { stop = true; },
      onResult: (id) => void got.push(id),
      shouldStop: () => stop,
    });
    expect(calls).toEqual([1]);
    expect(got).toEqual([1]);
  });
});
