import { cleanArtist, joinArtists } from "../shared/detector";
import type { Format, VinylRecord } from "../shared/types";
import { REPO_URL, VERSION } from "../shared/app";
import { oauthHeader } from "./oauth";

const API = "https://api.discogs.com";
const UA = `Unsleeved/${VERSION} +${REPO_URL}`;

export interface Keys {
  key: string;
  secret: string;
}

/** Discogs refused our token (401), so the visitor must sign in again. */
export class DiscogsAuthError extends Error {}
export class DiscogsError extends Error {
  /** Discogs' Retry-After on a 429, passed on to the browser. */
  constructor(public status: number, public retryAfter: string | null = null) {
    super(`discogs ${status}`);
  }
}

async function call(
  method: "GET" | "POST",
  url: string,
  keys: Keys,
  auth: { token?: string; tokenSecret?: string; extra?: Record<string, string> } = {},
): Promise<Response> {
  const Authorization = await oauthHeader({
    method,
    url,
    consumerKey: keys.key,
    consumerSecret: keys.secret,
    token: auth.token,
    tokenSecret: auth.tokenSecret,
    extra: auth.extra,
  });
  const headers: Record<string, string> = { Authorization, "User-Agent": UA, Accept: "application/json" };
  // Only the OAuth POSTs have a (form-encoded, empty) body.
  if (method === "POST") headers["content-type"] = "application/x-www-form-urlencoded";
  const res = await fetch(url, { method, headers });
  if (res.status === 401) throw new DiscogsAuthError();
  if (!res.ok) throw new DiscogsError(res.status, res.headers.get("retry-after"));
  return res;
}

/** The body as JSON; a 200 that is not JSON (a maintenance page, say) is a bad gateway. */
async function jsonOf<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch {
    throw new DiscogsError(502);
  }
}

export async function requestToken(keys: Keys, callback: string): Promise<{ token: string; secret: string }> {
  const res = await call("POST", `${API}/oauth/request_token`, keys, { extra: { oauth_callback: callback } });
  const p = new URLSearchParams(await res.text());
  const token = p.get("oauth_token");
  const secret = p.get("oauth_token_secret");
  // RFC 5849 §2.1: the server must confirm it took our callback.
  if (!token || !secret || p.get("oauth_callback_confirmed") !== "true") throw new DiscogsError(502);
  return { token, secret };
}

export async function accessToken(
  keys: Keys,
  pending: { token: string; secret: string },
  verifier: string,
): Promise<{ token: string; secret: string }> {
  const res = await call("POST", `${API}/oauth/access_token`, keys, {
    token: pending.token,
    tokenSecret: pending.secret,
    extra: { oauth_verifier: verifier },
  });
  const p = new URLSearchParams(await res.text());
  const token = p.get("oauth_token");
  const secret = p.get("oauth_token_secret");
  if (!token || !secret) throw new DiscogsError(502);
  return { token, secret };
}

export async function identity(keys: Keys, token: string, secret: string): Promise<string> {
  const res = await call("GET", `${API}/oauth/identity`, keys, { token, tokenSecret: secret });
  const body = await jsonOf<{ username?: unknown } | null>(res);
  if (body === null || typeof body !== "object") throw new DiscogsError(502);
  if (typeof body.username !== "string" || body.username === "") throw new DiscogsError(502);
  return body.username;
}

interface DiscogsFormat { name: string; qty?: string | null; text?: string | null; descriptions?: string[] | null }

const toFormat = (f: DiscogsFormat): Format => ({
  name: f.name,
  qty: f.qty ?? null,
  text: f.text ?? null,
  descriptions: f.descriptions ?? null,
});

interface Page {
  pagination?: { pages?: number; items?: number };
  releases?: {
    date_added?: string | null;
    basic_information: {
      id: number;
      master_id?: number | null;
      title: string;
      year?: number | null;
      cover_image?: string | null;
      artists?: { name: string }[] | null;
      labels?: { id?: number | null; name: string; catno?: string | null }[] | null;
      formats?: DiscogsFormat[] | null;
    };
  }[];
}

/** One collection page, mapped like DiscogsClient.collection in Discogs.swift. */
export async function collectionPage(
  keys: Keys,
  token: string,
  secret: string,
  user: string,
  page: number,
): Promise<{ records: VinylRecord[]; page: number; pages: number; items: number }> {
  const url = `${API}/users/${encodeURIComponent(user)}/collection/folders/0/releases?per_page=100&page=${page}&sort=added&sort_order=desc`;
  const res = await call("GET", url, keys, { token, tokenSecret: secret });
  const p = await jsonOf<Page | null>(res);
  if (p === null || typeof p !== "object") throw new DiscogsError(502);
  const records: VinylRecord[] = (p.releases ?? []).map((item) => {
    const b = item.basic_information;
    const formats: Format[] = (b.formats ?? []).map(toFormat);
    return {
      id: b.id,
      masterID: (b.master_id ?? 0) > 0 ? (b.master_id as number) : null,
      title: b.title,
      artist: joinArtists((b.artists ?? []).map((a) => cleanArtist(a.name))),
      year: (b.year ?? 0) > 0 ? (b.year as number) : null,
      labels: (b.labels ?? []).map((l) => ({ id: l.id ?? null, name: l.name, catno: l.catno ?? null })),
      formats,
      formatSummary: formats.map((f) => [f.name, ...(f.descriptions ?? [])].join(", ")).join(" + "),
      coverURL: b.cover_image ?? null,
      dateAdded: item.date_added ?? null,
    };
  });
  return { records, page, pages: p.pagination?.pages ?? 1, items: p.pagination?.items ?? records.length };
}

/** What a live check needs from a release: its notes and formats (detect() reads nothing else). */
export interface ReleaseNotes {
  id: number;
  notes: string | null;
  formats: Format[];
}

/**
 * One release, signed with the visitor's own tokens (Discogs answers unsigned calls with 401).
 * `remaining` is Discogs' x-discogs-ratelimit-remaining, so the page can slow down.
 */
export async function release(
  keys: Keys,
  token: string,
  secret: string,
  id: number,
): Promise<{ release: ReleaseNotes; remaining: string | null }> {
  const res = await call("GET", `${API}/releases/${id}`, keys, { token, tokenSecret: secret });
  const body = await jsonOf<{ notes?: unknown; formats?: DiscogsFormat[] | null } | null>(res);
  if (body === null || typeof body !== "object") throw new DiscogsError(502);
  const formats = (Array.isArray(body.formats) ? body.formats : []).map(toFormat);
  return {
    release: { id, notes: typeof body.notes === "string" ? body.notes : null, formats },
    remaining: res.headers.get("x-discogs-ratelimit-remaining"),
  };
}
