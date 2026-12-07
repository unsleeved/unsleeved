import { MAX_BATCH, getMeta, redeemHosts, verdictsFor } from "./verdicts";
import type { VinylRecord } from "../shared/types";
import { DiscogsAuthError, DiscogsError, accessToken, collectionPage, identity, release, requestToken } from "./discogs";
import { secure } from "./headers";
import {
  OAUTH_COOKIE,
  OAUTH_MAX_AGE,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  clearCookie,
  open,
  readCookie,
  seal,
  sessionKey,
  setCookie,
  type OAuthPending,
  type Session,
} from "./session";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  DISCOGS_KEY?: string;
  DISCOGS_SECRET?: string;
  SESSION_KEY?: string;
  /** Where the site lives, e.g. https://unsleeved.example.com. Required unless serving on 127.0.0.1 or localhost. */
  PUBLIC_ORIGIN?: string;
}

interface Config {
  keys: { key: string; secret: string };
  key: CryptoKey;
  /** The origin Discogs sends people back to. */
  origin: string;
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** PUBLIC_ORIGIN when set (and valid); else the request's own origin, but only for local development. */
function publicOrigin(env: Env, url: URL): string | null {
  if (env.PUBLIC_ORIGIN) {
    try {
      const u = new URL(env.PUBLIC_ORIGIN);
      if (u.protocol === "https:" || (u.protocol === "http:" && LOCAL_HOSTS.has(u.hostname))) return u.origin;
    } catch {
      /* fall through */
    }
    return null;
  }
  return LOCAL_HOSTS.has(url.hostname) ? url.origin : null;
}

/** Secrets from env only; null when sign-in is not configured (missing or weak secrets, unknown origin). */
async function config(env: Env, url: URL): Promise<Config | null> {
  if (!env.DISCOGS_KEY || !env.DISCOGS_SECRET) return null;
  const origin = publicOrigin(env, url);
  if (!origin) return null;
  const key = await sessionKey(env.SESSION_KEY);
  if (!key) return null;
  return { keys: { key: env.DISCOGS_KEY, secret: env.DISCOGS_SECRET }, key, origin };
}

const NOT_CONFIGURED = "sign-in not configured";

/** The signed-in visitor; `stale` when a session cookie was sent but no longer opens. */
async function currentSession(request: Request, cfg: Config | null): Promise<{ session: Session | null; stale: boolean }> {
  const raw = readCookie(request, SESSION_COOKIE);
  if (!raw) return { session: null, stale: false };
  const s = cfg ? await open<Session>(cfg.key, "session", raw, SESSION_MAX_AGE) : null;
  if (!s || typeof s.token !== "string" || typeof s.secret !== "string" || typeof s.user !== "string") {
    return { session: null, stale: cfg !== null };
  }
  return { session: s, stale: false };
}

/** Responses that hold or depend on who is signed in: never stored by browsers or proxies. */
const PRIVATE = { "cache-control": "private, no-store" };

function respond(body: BodyInit | null, status: number, headers: Record<string, string>, cookies: string[] = []): Response {
  const h = new Headers(headers);
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(body, { status, headers: h });
}

const json = (body: unknown, status = 200, extra: Record<string, string> = {}, cookies: string[] = []) =>
  respond(JSON.stringify(body), status, { "content-type": "application/json; charset=utf-8", ...extra }, cookies);

const redirect = (location: string, cookies: string[] = []) => respond(null, 302, { location, ...PRIVATE }, cookies);

/** What a person sees when a sign-in navigation fails, keyed by the JSON error. */
const FRIENDLY: Record<string, string> = {
  [NOT_CONFIGURED]: "Sign-in with Discogs isn't set up on this server. You can still open a CSV export of your collection.",
  "sign-in expired, try again": "That sign-in took too long or was already used. Please try again.",
  "discogs refused sign-in": "Discogs didn't accept the sign-in. Please try again.",
  "discogs unavailable": "Discogs didn't answer. Please try again in a minute.",
  "server error": "Something went wrong on our side. Please try again.",
};

/** Browsers navigating to a page ask for HTML; fetch() calls and scripts don't. */
const wantsHtml = (request: Request) =>
  request.headers.get("sec-fetch-mode") === "navigate" || (request.headers.get("accept") ?? "").includes("text/html");

function authError(request: Request, error: string, status: number, cookies: string[] = []): Response {
  if (!wantsHtml(request)) return json({ error }, status, PRIVATE, cookies);
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign-in didn't work · Unsleeved</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<main>
<h1>Sign-in didn't work</h1>
<p>${FRIENDLY[error] ?? FRIENDLY["server error"]}</p>
<p><a href="/">Back to Unsleeved</a></p>
</main>
</body>
</html>
`;
  return respond(html, status, { "content-type": "text/html; charset=utf-8", ...PRIVATE }, cookies);
}

function discogsFailure(e: unknown): { error: string; status: number } {
  if (e instanceof DiscogsAuthError) return { error: "discogs refused sign-in", status: 401 };
  if (e instanceof DiscogsError) return { error: "discogs unavailable", status: 502 };
  return { error: "server error", status: 500 };
}

async function auth(request: Request, env: Env, url: URL): Promise<Response> {
  const { pathname } = url;
  if (pathname === "/auth/start") {
    const cfg = await config(env, url);
    if (!cfg) return authError(request, NOT_CONFIGURED, 503);
    // Start on the public origin, so __Host-uns_oauth lands where Discogs sends the visitor back.
    if (url.origin !== cfg.origin) return redirect(`${cfg.origin}/auth/start`);
    try {
      const t = await requestToken(cfg.keys, `${cfg.origin}/auth/callback`);
      const sealed = await seal(cfg.key, "oauth", { token: t.token, secret: t.secret } satisfies OAuthPending);
      return redirect(`https://www.discogs.com/oauth/authorize?oauth_token=${encodeURIComponent(t.token)}`, [
        setCookie(OAUTH_COOKIE, sealed, OAUTH_MAX_AGE),
      ]);
    } catch (e) {
      const f = discogsFailure(e);
      return authError(request, f.error, f.status);
    }
  }
  if (pathname === "/auth/callback") {
    // Whatever happens, the pending request token is used up.
    const done = clearCookie(OAUTH_COOKIE);
    const cfg = await config(env, url);
    if (!cfg) return authError(request, NOT_CONFIGURED, 503, [done]);
    try {
      const token = url.searchParams.get("oauth_token");
      const verifier = url.searchParams.get("oauth_verifier");
      const raw = readCookie(request, OAUTH_COOKIE);
      const pending = raw ? await open<OAuthPending>(cfg.key, "oauth", raw, OAUTH_MAX_AGE) : null;
      if (!token || !verifier || !pending || typeof pending.secret !== "string" || pending.token !== token) {
        return authError(request, "sign-in expired, try again", 400, [done]);
      }
      const access = await accessToken(cfg.keys, pending, verifier);
      const user = await identity(cfg.keys, access.token, access.secret);
      const sealed = await seal(cfg.key, "session", { token: access.token, secret: access.secret, user } satisfies Session);
      return redirect("/", [setCookie(SESSION_COOKIE, sealed, SESSION_MAX_AGE), done]);
    } catch (e) {
      const f = discogsFailure(e);
      return authError(request, f.error, f.status, [done]);
    }
  }
  // /auth/out
  return json({ ok: true }, 200, PRIVATE, [clearCookie(SESSION_COOKIE)]);
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function validRecord(r: unknown): r is VinylRecord {
  if (r === null || typeof r !== "object") return false;
  const o = r as Record<string, unknown>;
  if (!isNum(o.id)) return false;
  if (!Array.isArray(o.labels)) return false;
  if (o.masterID != null && !isNum(o.masterID)) return false;
  if (o.year != null && !isNum(o.year)) return false;
  return o.labels.every((l) => {
    if (l === null || typeof l !== "object") return false;
    const x = l as Record<string, unknown>;
    return typeof x.name === "string" && (x.id == null || isNum(x.id));
  });
}

async function api(request: Request, env: Env, url: URL): Promise<Response> {
  const { pathname } = url;
  try {
    if (pathname === "/api/config") {
      return json({ signIn: (await config(env, url)) !== null });
    }
    if (pathname === "/api/meta") {
      return json(await getMeta(env.DB));
    }
    if (pathname === "/api/verdicts") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return json({ error: "bad json" }, 400);
      }
      const records = body !== null && typeof body === "object" ? (body as { records?: unknown }).records : undefined;
      if (!Array.isArray(records)) return json({ error: "records required" }, 400);
      if (records.length > MAX_BATCH) return json({ error: `at most ${MAX_BATCH} records` }, 400);
      if (!records.every(validRecord)) return json({ error: "invalid record" }, 400);
      const map = await verdictsFor(env.DB, records);
      return json({ verdicts: Object.fromEntries(map) });
    }
    if (pathname === "/api/label-hosts") {
      const name = url.searchParams.get("name") ?? "";
      const raw = url.searchParams.get("label_id");
      let id: number | null = null;
      if (raw !== null && raw !== "") {
        if (!/^-?\d{1,15}$/.test(raw)) return json({ error: "bad label_id" }, 400);
        id = parseInt(raw, 10);
      }
      if (name === "" && (id === null || id <= 0)) return json({ error: "label_id or name required" }, 400);
      return json({ hosts: await redeemHosts(env.DB, id, name) });
    }
    // /api/release/<id>: a positive release id, at most 11 digits.
    let releaseID: number | null = null;
    if (pathname.startsWith(RELEASE_PREFIX)) {
      const raw = pathname.slice(RELEASE_PREFIX.length);
      if (!/^[1-9]\d{0,10}$/.test(raw)) return json({ error: "bad id" }, 400, PRIVATE);
      releaseID = parseInt(raw, 10);
    }
    // Below here, answers depend on who is signed in.
    const cfg = await config(env, url);
    const { session: s, stale } = await currentSession(request, cfg);
    const signIn = (cookies: string[] = []) => json({ signIn: true }, 401, PRIVATE, cookies);
    const signInAgain = () => signIn([clearCookie(SESSION_COOKIE)]);
    if (!cfg || !s) return stale ? signInAgain() : signIn();
    if (pathname === "/api/me") {
      return json({ user: s.user }, 200, PRIVATE);
    }
    /** Discogs failing: its 401 means sign in again; a 429 keeps Discogs' Retry-After. */
    const failed = (e: unknown): Response => {
      if (e instanceof DiscogsAuthError) return signInAgain();
      if (e instanceof DiscogsError) {
        if (e.status === 429) return json({ error: "discogs busy" }, 429, { ...PRIVATE, ...(e.retryAfter ? { "retry-after": e.retryAfter } : {}) });
        if (e.status === 404 && releaseID != null) return json({ error: "not found" }, 404, PRIVATE);
        return json({ error: "discogs unavailable" }, 502, PRIVATE);
      }
      throw e;
    };
    if (releaseID != null) {
      try {
        const out = await release(cfg.keys, s.token, s.secret, releaseID);
        return json(out.release, 200, { ...PRIVATE, ...(out.remaining ? { "x-discogs-ratelimit-remaining": out.remaining } : {}) });
      } catch (e) {
        return failed(e);
      }
    }
    // /api/collection
    const raw = url.searchParams.get("page") ?? "1";
    if (!/^\d{1,5}$/.test(raw) || parseInt(raw, 10) < 1) return json({ error: "bad page" }, 400, PRIVATE);
    try {
      const out = await collectionPage(cfg.keys, s.token, s.secret, s.user, parseInt(raw, 10));
      const map = await verdictsFor(env.DB, out.records);
      return json({ records: out.records, verdicts: Object.fromEntries(map), page: out.page, pages: out.pages, items: out.items, user: s.user }, 200, PRIVATE);
    } catch (e) {
      // A Discogs 401 (revoked app access, say) means sign in again.
      return failed(e);
    }
  } catch {
    return json({ error: "server error" }, 500, PRIVATE);
  }
}

const RELEASE_PREFIX = "/api/release/";

/** Every route and its one method; /api/release/<id> is keyed by its prefix. */
const ROUTES: Record<string, "GET" | "POST"> = {
  [RELEASE_PREFIX]: "GET",
  "/api/config": "GET",
  "/api/meta": "GET",
  "/api/verdicts": "POST",
  "/api/label-hosts": "GET",
  "/api/me": "GET",
  "/api/collection": "GET",
  "/auth/start": "GET",
  "/auth/callback": "GET",
  "/auth/out": "POST",
};

async function route(request: Request, env: Env, url: URL): Promise<Response> {
  const { pathname } = url;
  const isApi = pathname.startsWith("/api/");
  if (!isApi && !pathname.startsWith("/auth/")) return env.ASSETS.fetch(request);
  const method = ROUTES[pathname.startsWith(RELEASE_PREFIX) ? RELEASE_PREFIX : pathname];
  const priv = pathname.startsWith("/auth/") ? PRIVATE : {};
  if (!method) return json({ error: "not found" }, 404, priv);
  if (request.method !== method) return json({ error: "method not allowed" }, 405, { allow: method, ...priv });
  return isApi ? api(request, env, url) : auth(request, env, url);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return secure(await route(request, env, new URL(request.url)));
    } catch (e) {
      // Anything thrown outside a route's own handling (env, ASSETS) still gets a plain 500 with the headers.
      // The error goes to the Worker logs only, never into the response.
      console.error("unhandled", e);
      return secure(json({ error: "server error" }, 500, { "cache-control": "no-store" }));
    }
  },
} satisfies ExportedHandler<Env>;
