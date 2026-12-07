import { env, SELF } from "cloudflare:test";
import { describe, expect, test } from "vitest";
import headersFile from "../public/_headers?raw";
import wranglerExample from "../wrangler.example.jsonc?raw";
import wranglerLocal from "../wrangler.jsonc?raw";
import worker from "../src/worker/index";
import { CSP, SECURITY_HEADERS } from "../src/worker/headers";
import { getMeta } from "../src/worker/verdicts";

// 32 random bytes, base64. Test-only.
const KEY = "q5Yb0tH0b8m1Wc3zj7Qe2rXv9kLpN4sDfGhJ6uA1yTo=";

const call = (e: Record<string, unknown>, url = "https://x.test/api/config") =>
  worker.fetch(new Request(url), { DB: env.DB, ASSETS: env.ASSETS, ...e } as never);

describe("/api/config", () => {
  test("signIn is true only when all three secrets are set and the origin is known", async () => {
    const on = await call({ DISCOGS_KEY: "k", DISCOGS_SECRET: "s", SESSION_KEY: KEY, PUBLIC_ORIGIN: "https://x.test" });
    expect(await on.json()).toEqual({ signIn: true });
    expect(on.headers.get("content-type")).toContain("application/json");
    const local = await call({ DISCOGS_KEY: "k", DISCOGS_SECRET: "s", SESSION_KEY: KEY }, "http://127.0.0.1:8787/api/config");
    expect(await local.json()).toEqual({ signIn: true });
  });
  test("signIn is false when any is missing, and nothing leaks", async () => {
    for (const e of [
      {},
      { DISCOGS_KEY: "k" },
      { DISCOGS_KEY: "k", DISCOGS_SECRET: "s" },
      { DISCOGS_SECRET: "s", SESSION_KEY: KEY },
      { DISCOGS_KEY: "k", DISCOGS_SECRET: "s", SESSION_KEY: "t", PUBLIC_ORIGIN: "https://x.test" },
      { DISCOGS_KEY: "k", DISCOGS_SECRET: "s", SESSION_KEY: KEY, PUBLIC_ORIGIN: "not a url" },
    ]) {
      const r = await call(e);
      expect(await r.text()).toBe('{"signIn":false}');
    }
  });
});

describe("security headers", () => {
  const expectSecure = (r: Response) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) expect(r.headers.get(k), k).toBe(v);
  };

  test("the CSP allows only what the page uses", () => {
    expect(CSP).toBe(
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' https://i.discogs.com https://img.discogs.com https://st.discogs.com",
        "connect-src 'self'", // live checks go through /api/release/<id>
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; "),
    );
    expect(SECURITY_HEADERS).toEqual({
      "content-security-policy": CSP,
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "x-frame-options": "DENY",
      "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    });
  });

  test("every worker response carries them: JSON, 404, 503, redirect, 405", async () => {
    const full = { DISCOGS_KEY: "k", DISCOGS_SECRET: "s", SESSION_KEY: KEY, PUBLIC_ORIGIN: "https://x.test" };
    const cases: [Response, number][] = [
      [await call({}), 200],
      [await call({}, "https://x.test/api/nope"), 404],
      [await call({}, "https://x.test/auth/start"), 503],
      // /auth/start on another origin is sent to PUBLIC_ORIGIN, without calling Discogs.
      [await call(full, "https://other.test/auth/start"), 302],
      // GET on a POST-only route.
      [await call(full, "https://x.test/auth/out"), 405],
    ];
    for (const [r, status] of cases) {
      expect(r.status).toBe(status);
      expectSecure(r);
    }
  });

  test("a thrown error still answers 500 with them", async () => {
    const assets = { fetch: async () => { throw new Error("assets down"); } };
    const r = await worker.fetch(new Request("https://x.test/somewhere"), { DB: env.DB, ASSETS: assets } as never);
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: "server error" });
    expectSecure(r);

    const broken = { DB: env.DB, ASSETS: env.ASSETS } as Record<string, unknown>;
    Object.defineProperty(broken, "DISCOGS_KEY", { get() { throw new Error("env broke"); } });
    const s = await worker.fetch(new Request("https://x.test/auth/start"), broken as never);
    expect(s.status).toBe(500);
    expectSecure(s);
  });

  test("responses passed through from ASSETS get them too", async () => {
    const assets = { fetch: async () => new Response("<p>hi</p>", { headers: { "content-type": "text/html" } }) };
    const r = await worker.fetch(new Request("https://x.test/somewhere"), { DB: env.DB, ASSETS: assets } as never);
    expect(await r.text()).toBe("<p>hi</p>");
    expect(r.headers.get("content-type")).toBe("text/html");
    expectSecure(r);
  });

  test("public/_headers gives static files the same headers", () => {
    const lines = headersFile.split("\n").map((l) => l.trim());
    expect(lines[0]).toBe("/*");
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) expect(lines, k).toContain(`${k}: ${v}`);
  });

  test("static files and misses are served with them", async () => {
    // A built page comes from the assets with public/_headers; a miss goes through the worker.
    for (const path of ["/", "/no-such-file.png"]) expectSecure(await SELF.fetch(`https://x.test${path}`));
  });
});

describe("meta", () => {
  test("an empty meta table is not cached", async () => {
    await env.DB.exec("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)");
    await env.DB.exec("DELETE FROM meta");
    expect((await getMeta(env.DB)).maxReleaseID).toBe(0);
    await env.DB.prepare("INSERT INTO meta VALUES ('max_release_id', '42'), ('dump', 'test dump')").run();
    const m = await getMeta(env.DB);
    expect(m.maxReleaseID).toBe(42);
    expect(m.dump).toBe("test dump");
  });
});

describe("meta cache", () => {
  test("lasts five minutes, so a reloaded index is picked up by warm workers", async () => {
    const t0 = Date.now() + 3_600_000; // past anything cached by the test above
    await env.DB.exec("DELETE FROM meta");
    await env.DB.prepare("INSERT INTO meta VALUES ('max_release_id', '100'), ('dump', 'one')").run();
    expect((await getMeta(env.DB, t0)).maxReleaseID).toBe(100);
    await env.DB.prepare("UPDATE meta SET v = '101' WHERE k = 'max_release_id'").run();
    expect((await getMeta(env.DB, t0 + 60_000)).maxReleaseID).toBe(100);
    expect((await getMeta(env.DB, t0 + 5 * 60_000 + 1)).maxReleaseID).toBe(101);
  });
});

describe("wrangler.example.jsonc", () => {
  /** JSONC with whole-line // comments only, as both files are written. */
  const parse = (text: string) => JSON.parse(text.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n"));

  test("matches the local config where it must, with placeholders where it differs", () => {
    const local = parse(wranglerLocal);
    const ex = parse(wranglerExample);
    expect(ex.main).toBe(local.main);
    expect(ex.assets).toEqual(local.assets);
    expect(ex.d1_databases[0].binding).toBe("DB");
    expect(ex.d1_databases[0].database_id).not.toBe("local");
    expect(new URL(ex.vars.PUBLIC_ORIGIN).protocol).toBe("https:");
    for (const secret of ["DISCOGS_KEY", "DISCOGS_SECRET", "SESSION_KEY"]) {
      expect(ex.vars?.[secret]).toBeUndefined();
      expect(wranglerExample).toContain(`wrangler secret put ${secret}`);
    }
  });
});
