import { env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import subsetSql from "../../fixtures/index-subset.sql?raw";
import worker from "../src/worker/index";
import { SESSION_COOKIE, seal, sessionKey } from "../src/worker/session";
import { REPO_URL, VERSION } from "../src/shared/app";
import { seedIndex } from "./seed";

// 32 random bytes, base64. Test-only.
const SESSION_KEY = "q5Yb0tH0b8m1Wc3zj7Qe2rXv9kLpN4sDfGhJ6uA1yTo=";
const testEnv = { DB: env.DB, ASSETS: env.ASSETS, DISCOGS_KEY: "ck", DISCOGS_SECRET: "cs", SESSION_KEY, PUBLIC_ORIGIN: "https://x.test" };
const key = async () => (await sessionKey(SESSION_KEY))!;

const PAGE = {
  pagination: { pages: 3, items: 250 },
  releases: [
    {
      id: 1,
      date_added: "2024-05-01T10:00:00-07:00",
      basic_information: {
        id: 111,
        master_id: 0,
        title: "Plain",
        year: 0,
        cover_image: "https://img.test/a.jpg",
        artists: [{ name: "Foo (2)" }, { name: "Foo (2)" }],
        labels: [{ id: 5, name: "Some Label", catno: "SL-1" }],
        formats: [{ name: "Vinyl", qty: "1", descriptions: ["LP", "Album"] }],
      },
    },
    {
      id: 2,
      date_added: "2024-04-01T10:00:00-07:00",
      basic_information: {
        id: 222,
        master_id: 9,
        title: "Second",
        year: 1999,
        cover_image: "",
        artists: [{ name: "Bar" }],
        labels: [],
        formats: [{ name: "Vinyl", qty: "2", text: "Red" }, { name: "CD" }],
      },
    },
  ],
};

async function cookie(user = "someone") {
  return `${SESSION_COOKIE}=${await seal(await key(), "session", { token: "t", secret: "s", user })}`;
}

function stubFetch(status: number, body: unknown) {
  const spy = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", spy);
  return spy;
}

beforeAll(async () => {
  await seedIndex(env.DB, subsetSql);
});
afterEach(() => vi.unstubAllGlobals());

describe("/api/collection", () => {
  test("no cookie gives 401 signIn", async () => {
    const spy = stubFetch(200, PAGE);
    const res = await worker.fetch(new Request("https://x.test/api/collection?page=1"), testEnv);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ signIn: true });
    expect(spy).not.toHaveBeenCalled();
  });

  test("tampered cookie gives 401", async () => {
    const res = await worker.fetch(
      new Request("https://x.test/api/collection", { headers: { cookie: `${SESSION_COOKIE}=bogus` } }),
      testEnv,
    );
    expect(res.status).toBe(401);
  });

  test("maps one page like the Swift client, signed with the UA", async () => {
    const spy = stubFetch(200, PAGE);
    const res = await worker.fetch(
      new Request("https://x.test/api/collection?page=2", { headers: { cookie: await cookie("some one") } }),
      testEnv,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { records: any[]; verdicts: Record<string, unknown>; page: number; pages: number; items: number; user: string };
    expect([body.page, body.pages, body.items]).toEqual([2, 3, 250]);
    expect(body.user).toBe("some one"); // whose collection this is: the session's, never the page's guess
    expect(body.records).toHaveLength(2);
    const [a, b] = body.records;
    expect(a).toMatchObject({
      id: 111,
      masterID: null,
      year: null,
      artist: "Foo",
      coverURL: "https://img.test/a.jpg",
      dateAdded: "2024-05-01T10:00:00-07:00",
      formatSummary: "Vinyl, LP, Album",
    });
    expect(a.labels).toEqual([{ id: 5, name: "Some Label", catno: "SL-1" }]);
    expect(b).toMatchObject({ id: 222, masterID: 9, year: 1999, formatSummary: "Vinyl + CD" });
    expect(Object.keys(body.verdicts).sort()).toEqual(["111", "222"]);

    const [url, init] = spy.mock.calls[0];
    expect(String(url)).toBe(
      "https://api.discogs.com/users/some%20one/collection/folders/0/releases?per_page=100&page=2&sort=added&sort_order=desc",
    );
    const h = init!.headers as Record<string, string>;
    expect(h["User-Agent"]).toBe(`Unsleeved/${VERSION} +${REPO_URL}`);
    expect(h.Authorization).toContain('oauth_token="t"');
    expect(h.Authorization).toContain('oauth_signature_method="HMAC-SHA1"');
  });

  test("Discogs 401 gives 401 signIn", async () => {
    stubFetch(401, { message: "nope" });
    const res = await worker.fetch(
      new Request("https://x.test/api/collection", { headers: { cookie: await cookie() } }),
      testEnv,
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ signIn: true });
  });

  test("Discogs 500 gives 502 without leaking", async () => {
    stubFetch(500, { message: "boom someone" });
    const res = await worker.fetch(
      new Request("https://x.test/api/collection", { headers: { cookie: await cookie() } }),
      testEnv,
    );
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "discogs unavailable" });
  });

  test("bad page gives 400", async () => {
    const res = await worker.fetch(
      new Request("https://x.test/api/collection?page=0", { headers: { cookie: await cookie() } }),
      testEnv,
    );
    expect(res.status).toBe(400);
  });
});

describe("auth routes", () => {
  test("/api/me", async () => {
    const ok = await worker.fetch(new Request("https://x.test/api/me", { headers: { cookie: await cookie("record-fan") } }), testEnv);
    expect(await ok.json()).toEqual({ user: "record-fan" });
    const no = await worker.fetch(new Request("https://x.test/api/me"), testEnv);
    expect(no.status).toBe(401);
  });

  test("/auth/start without secrets gives 503", async () => {
    const res = await worker.fetch(new Request("https://x.test/auth/start"), { DB: env.DB, ASSETS: env.ASSETS } as never);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "sign-in not configured" });
  });

  test("/auth/start redirects to Discogs and seals the request token", async () => {
    const spy = stubFetch(200, {});
    spy.mockImplementation(async () => new Response("oauth_token=rt&oauth_token_secret=rs&oauth_callback_confirmed=true"));
    const res = await worker.fetch(new Request("https://x.test/auth/start"), testEnv);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://www.discogs.com/oauth/authorize?oauth_token=rt");
    const set = res.headers.get("set-cookie")!;
    expect(set).toMatch(/^__Host-uns_oauth=.+; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=600$/);
    const h = (spy.mock.calls[0][1]!.headers as Record<string, string>).Authorization;
    expect(h).toContain(encodeURIComponent("https://x.test/auth/callback"));
  });

  test("/auth/callback rejects a mismatched token and clears uns_oauth", async () => {
    const spy = stubFetch(200, {});
    const pending = await seal(await key(), "oauth", { token: "rt", secret: "rs" });
    const res = await worker.fetch(
      new Request("https://x.test/auth/callback?oauth_token=other&oauth_verifier=v", { headers: { cookie: `__Host-uns_oauth=${pending}` } }),
      testEnv,
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("set-cookie")).toContain("__Host-uns_oauth=; ");
    expect(spy).not.toHaveBeenCalled();
  });

  test("/auth/callback swaps, sets the session, clears uns_oauth", async () => {
    const spy = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("/oauth/access_token")
        ? new Response("oauth_token=at&oauth_token_secret=as")
        : new Response(JSON.stringify({ username: "someone" })),
    );
    vi.stubGlobal("fetch", spy);
    const pending = await seal(await key(), "oauth", { token: "rt", secret: "rs" });
    const res = await worker.fetch(
      new Request("https://x.test/auth/callback?oauth_token=rt&oauth_verifier=v", { headers: { cookie: `__Host-uns_oauth=${pending}` } }),
      testEnv,
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");
    const set = res.headers.get("set-cookie")!;
    expect(set).toMatch(/__Host-uns_session=.+; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=2592000/);
    expect(set).toContain("__Host-uns_oauth=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
    expect(spy.mock.calls.map((c) => String(c[0]))).toEqual([
      "https://api.discogs.com/oauth/access_token",
      "https://api.discogs.com/oauth/identity",
    ]);
  });

  test("/auth/out clears the session", async () => {
    const res = await worker.fetch(new Request("https://x.test/auth/out", { method: "POST" }), testEnv);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBe("__Host-uns_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
  });
});

const get = async (path: string, init: RequestInit = {}, e: Record<string, unknown> = testEnv) =>
  worker.fetch(new Request(`https://x.test${path}`, init), e as never);

describe("sealed cookies at the routes", () => {
  test("an oauth value sent as the session is refused", async () => {
    const swapped = await seal(await key(), "oauth", { token: "t", secret: "s", user: "someone" });
    const res = await get("/api/me", { headers: { cookie: `${SESSION_COOKIE}=${swapped}` } });
    expect(res.status).toBe(401);
  });

  test("a session value sent as uns_oauth is refused", async () => {
    const spy = stubFetch(200, {});
    const swapped = await seal(await key(), "session", { token: "rt", secret: "rs", user: "u" });
    const res = await get("/auth/callback?oauth_token=rt&oauth_verifier=v", { headers: { cookie: `__Host-uns_oauth=${swapped}` } });
    expect(res.status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  test("cookies under the old names are ignored", async () => {
    const valid = await seal(await key(), "session", { token: "t", secret: "s", user: "u" });
    const res = await get("/api/me", { headers: { cookie: `uns_session=${valid}` } });
    expect(res.status).toBe(401);
  });

  test("a session older than 30 days is refused and cleared", async () => {
    const old = await seal(await key(), "session", { token: "t", secret: "s", user: "u" }, Date.now() - 31 * 86_400_000);
    const res = await get("/api/me", { headers: { cookie: `${SESSION_COOKIE}=${old}` } });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toContain("__Host-uns_session=; ");
  });

  test("a weak SESSION_KEY means sign-in is not configured", async () => {
    const weak = { ...testEnv, SESSION_KEY: "test-session-key" };
    expect(await (await get("/api/config", {}, weak)).json()).toEqual({ signIn: false });
    const res = await get("/auth/start", {}, weak);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "sign-in not configured" });
  });
});

describe("callback origin", () => {
  const startStub = (body = "oauth_token=rt&oauth_token_secret=rs&oauth_callback_confirmed=true") => {
    const spy = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => new Response(body));
    vi.stubGlobal("fetch", spy);
    return spy;
  };
  const callbackOf = (spy: ReturnType<typeof startStub>) =>
    (spy.mock.calls[0][1]!.headers as Record<string, string>).Authorization.match(/oauth_callback="([^"]+)"/)![1];

  test("PUBLIC_ORIGIN builds the callback", async () => {
    const spy = startStub();
    const res = await get("/auth/start", {}, { ...testEnv, PUBLIC_ORIGIN: "https://x.test/" });
    expect(res.status).toBe(302);
    expect(decodeURIComponent(callbackOf(spy))).toBe("https://x.test/auth/callback");
  });

  test("a request on another origin is sent to PUBLIC_ORIGIN first", async () => {
    const spy = startStub();
    const res = await worker.fetch(new Request("https://other.workers.dev/auth/start"), testEnv as never);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://x.test/auth/start");
    expect(spy).not.toHaveBeenCalled();
  });

  test("without PUBLIC_ORIGIN, a local request uses its own origin", async () => {
    const spy = startStub();
    const { PUBLIC_ORIGIN: _p, ...local } = testEnv;
    const res = await worker.fetch(new Request("http://127.0.0.1:8787/auth/start"), local as never);
    expect(res.status).toBe(302);
    expect(decodeURIComponent(callbackOf(spy))).toBe("http://127.0.0.1:8787/auth/callback");
    const viaLocalhost = await worker.fetch(new Request("http://localhost:8787/auth/start"), local as never);
    expect(viaLocalhost.status).toBe(302);
  });

  test("without PUBLIC_ORIGIN, a public host is not configured", async () => {
    const spy = startStub();
    const { PUBLIC_ORIGIN: _p, ...pub } = testEnv;
    const res = await worker.fetch(new Request("https://evil.test/auth/start"), pub as never);
    expect(res.status).toBe(503);
    expect(spy).not.toHaveBeenCalled();
    const cfg = await worker.fetch(new Request("https://evil.test/api/config"), pub as never);
    expect(await cfg.json()).toEqual({ signIn: false });
  });

  test("Discogs must confirm the callback", async () => {
    startStub("oauth_token=rt&oauth_token_secret=rs");
    const res = await get("/auth/start");
    expect(res.status).toBe(502);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

describe("private responses", () => {
  test("/api/me, /api/collection and auth routes are private, no-store", async () => {
    stubFetch(200, PAGE);
    const ok = await get("/api/collection", { headers: { cookie: await cookie() } });
    expect(ok.status).toBe(200);
    const responses = [
      ok,
      await get("/api/me", { headers: { cookie: await cookie() } }),
      await get("/api/me"),
      await get("/api/collection"),
      await get("/auth/callback?oauth_token=x&oauth_verifier=y"),
      await get("/auth/out", { method: "POST" }),
      await get("/auth/start", {}, { DB: env.DB, ASSETS: env.ASSETS }),
    ];
    for (const r of responses) expect(r.headers.get("cache-control"), r.url).toBe("private, no-store");
  });

  test("Discogs 401 on the collection clears uns_session", async () => {
    stubFetch(401, { message: "nope" });
    const res = await get("/api/collection", { headers: { cookie: await cookie() } });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBe("__Host-uns_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
  });

  test("a valid session is not cleared", async () => {
    const res = await get("/api/me", { headers: { cookie: await cookie() } });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

describe("callback failures clear uns_oauth", () => {
  const pendingCookie = async () => `__Host-uns_oauth=${await seal(await key(), "oauth", { token: "rt", secret: "rs" })}`;

  test("Discogs refuses the access token", async () => {
    stubFetch(401, {});
    const res = await get("/auth/callback?oauth_token=rt&oauth_verifier=v", { headers: { cookie: await pendingCookie() } });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toContain("__Host-uns_oauth=; ");
  });

  test("Discogs answers identity with something that is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) =>
        String(url).endsWith("/oauth/access_token") ? new Response("oauth_token=at&oauth_token_secret=as") : new Response("<html>oops</html>"),
      ),
    );
    const res = await get("/auth/callback?oauth_token=rt&oauth_verifier=v", { headers: { cookie: await pendingCookie() } });
    expect(res.status).toBe(502);
    expect(res.headers.get("set-cookie")).toContain("__Host-uns_oauth=; ");
    expect(res.headers.get("set-cookie")).not.toContain("__Host-uns_session=");
  });

  test("sign-in not configured on the callback", async () => {
    const res = await get("/auth/callback?oauth_token=rt&oauth_verifier=v", { headers: { cookie: await pendingCookie() } }, { DB: env.DB, ASSETS: env.ASSETS });
    expect(res.status).toBe(503);
    expect(res.headers.get("set-cookie")).toContain("__Host-uns_oauth=; ");
  });
});

describe("Discogs answers", () => {
  test("a 200 that is not JSON gives 502", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>maintenance</html>", { status: 200 })));
    const res = await get("/api/collection", { headers: { cookie: await cookie() } });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "discogs unavailable" });
  });

  test("GETs to Discogs carry no content-type; POSTs do", async () => {
    const spy = stubFetch(200, PAGE);
    await get("/api/collection", { headers: { cookie: await cookie() } });
    const h = spy.mock.calls[0][1]!.headers as Record<string, string>;
    expect(Object.keys(h).map((k) => k.toLowerCase())).not.toContain("content-type");
    spy.mockImplementation(async () => new Response("oauth_token=rt&oauth_token_secret=rs&oauth_callback_confirmed=true"));
    await get("/auth/start");
    const p = spy.mock.calls[1][1]!.headers as Record<string, string>;
    expect(p["content-type"]).toBe("application/x-www-form-urlencoded");
  });
});

describe("pages for people", () => {
  const nav = { headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" } };

  test("a top-level sign-in that cannot start gets a small page with a way home", async () => {
    const res = await get("/auth/start", nav, { DB: env.DB, ASSETS: env.ASSETS });
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await res.text();
    expect(html).toContain("<!doctype html>");
    expect(html).toContain('href="/"');
    expect(html).not.toContain("{");
  });

  test("an expired callback gets a page too, and still clears uns_oauth", async () => {
    const res = await get("/auth/callback?oauth_token=x", nav);
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toContain("try again");
    expect(res.headers.get("set-cookie")).toContain("__Host-uns_oauth=; ");
  });
});

describe("methods", () => {
  test.each([
    ["GET", "/api/verdicts", "POST"],
    ["POST", "/api/me", "GET"],
    ["DELETE", "/api/collection", "GET"],
    ["POST", "/api/meta", "GET"],
    ["PUT", "/api/config", "GET"],
    ["POST", "/api/label-hosts", "GET"],
    ["POST", "/auth/start", "GET"],
    ["POST", "/auth/callback", "GET"],
    ["GET", "/auth/out", "POST"],
    ["POST", "/api/release/5", "GET"],
  ])("%s %s gives 405 with Allow: %s", async (method, path, allow) => {
    const res = await get(path, { method });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe(allow);
  });

  test("unknown paths still give 404", async () => {
    expect((await get("/api/nope")).status).toBe(404);
    expect((await get("/auth/nope")).status).toBe(404);
  });
});

describe("/api/release/:id", () => {
  const RELEASE = {
    id: 123,
    title: "Not needed",
    master_id: 77,
    year: 2025,
    notes: "Includes download card.",
    artists: [{ name: "Someone" }],
    labels: [{ id: 5, name: "Some Label", catno: "SL-1" }],
    formats: [{ name: "Vinyl", qty: "1", descriptions: ["LP"], text: "Red" }, { name: "File" }],
    images: [{ uri: "https://i.discogs.com/x.jpg" }],
    community: { have: 10 },
  };
  const signedIn = async () => ({ headers: { cookie: await cookie() } });

  test("answers only notes and formats, signed with the session, private", async () => {
    const spy = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) =>
      new Response(JSON.stringify(RELEASE), { headers: { "x-discogs-ratelimit-remaining": "41" } }));
    vi.stubGlobal("fetch", spy);
    const res = await get("/api/release/123", await signedIn());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 123,
      notes: "Includes download card.",
      formats: [
        { name: "Vinyl", qty: "1", text: "Red", descriptions: ["LP"] },
        { name: "File", qty: null, text: null, descriptions: null },
      ],
    });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-discogs-ratelimit-remaining")).toBe("41");
    const [url, init] = spy.mock.calls[0];
    expect(String(url)).toBe("https://api.discogs.com/releases/123");
    const h = init!.headers as Record<string, string>;
    expect(h["User-Agent"]).toBe(`Unsleeved/${VERSION} +${REPO_URL}`);
    expect(h.Authorization).toContain('oauth_token="t"');
    expect(h.Authorization).toContain('oauth_signature_method="HMAC-SHA1"');
    expect(Object.keys(h).map((k) => k.toLowerCase())).not.toContain("content-type");
  });

  test("a release without notes answers notes null", async () => {
    stubFetch(200, { id: 9, formats: null });
    const res = await get("/api/release/9", await signedIn());
    expect(await res.json()).toEqual({ id: 9, notes: null, formats: [] });
  });

  test("not signed in, or sign-in not configured: 401 and no call to Discogs", async () => {
    const spy = stubFetch(200, RELEASE);
    const none = await get("/api/release/123");
    expect(none.status).toBe(401);
    expect(await none.json()).toEqual({ signIn: true });
    expect(none.headers.get("cache-control")).toBe("private, no-store");
    const off = await get("/api/release/123", await signedIn(), { DB: env.DB, ASSETS: env.ASSETS });
    expect(off.status).toBe(401);
    expect(spy).not.toHaveBeenCalled();
  });

  test.each(["0", "-1", "abc", "1.5", "1e3", "123456789012", "", "12/34"])("id %j gives 400 without calling Discogs", async (id) => {
    const spy = stubFetch(200, RELEASE);
    const res = await get(`/api/release/${id}`, await signedIn());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad id" });
    expect(spy).not.toHaveBeenCalled();
  });

  test("Discogs 401 gives 401 and clears the session", async () => {
    stubFetch(401, { message: "You must authenticate to access this resource." });
    const res = await get("/api/release/123", await signedIn());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ signIn: true });
    expect(res.headers.get("set-cookie")).toBe("__Host-uns_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
  });

  test("Discogs 404 gives 404", async () => {
    stubFetch(404, { message: "Release not found." });
    const res = await get("/api/release/123", await signedIn());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not found" });
  });

  test("Discogs 429 passes Retry-After through", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 429, headers: { "retry-after": "37" } })));
    const res = await get("/api/release/123", await signedIn());
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("37");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  test("Discogs failing, or answering something that is not JSON, gives 502", async () => {
    stubFetch(503, { message: "down" });
    expect((await get("/api/release/123", await signedIn())).status).toBe(502);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>maintenance</html>")));
    const res = await get("/api/release/123", await signedIn());
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "discogs unavailable" });
  });
});
