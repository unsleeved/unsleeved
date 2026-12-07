// AES-GCM sealed cookies. The AES key is derived from SESSION_KEY with HKDF-SHA256.
// Each value is bound to its purpose (AAD "oauth" or "session") and carries its issue time,
// so an oauth cookie never opens as a session and old values stop opening after their max age.

const b64u = {
  enc(buf: Uint8Array): string {
    let s = "";
    for (const b of buf) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  dec(s: string): Uint8Array<ArrayBuffer> {
    if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("bad base64url");
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  },
};

/** Shortest SESSION_KEY we accept, in bytes. */
export const MIN_KEY_BYTES = 32;

/**
 * SESSION_KEY decoded as hex or base64 (standard or url-safe, padding optional).
 * Null when it is not one of those, shorter than 32 bytes, or too repetitive to be random.
 */
export function keyBytes(raw: string): Uint8Array<ArrayBuffer> | null {
  const s = raw.trim();
  let bytes: Uint8Array<ArrayBuffer>;
  if (/^[0-9a-fA-F]+$/.test(s) && s.length % 2 === 0) {
    bytes = Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
  } else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(s) && s.replace(/=+$/, "").length % 4 !== 1) {
    try {
      bytes = b64u.dec(s.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"));
    } catch {
      return null;
    }
  } else {
    return null;
  }
  if (bytes.length < MIN_KEY_BYTES) return null;
  // 32 random bytes nearly always hold 25+ distinct values; a typed or repeated phrase does not.
  if (new Set(bytes).size < 16) return null;
  return bytes;
}

let cached: { raw: string; key: CryptoKey } | null = null;

/** The AES-GCM key for SESSION_KEY, or null when the key is missing or weak. */
export async function sessionKey(raw: string | undefined): Promise<CryptoKey | null> {
  if (!raw) return null;
  if (cached && cached.raw === raw) return cached.key;
  const bytes = keyBytes(raw);
  if (!bytes) return null;
  const ikm = await crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("unsleeved"), info: new TextEncoder().encode("cookie v1") },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  cached = { raw, key };
  return key;
}

export type Purpose = "oauth" | "session";

/** Clock skew we tolerate for a value that claims to be from the future, in seconds. */
const SKEW = 300;

export async function seal(key: CryptoKey, purpose: Purpose, data: object, now = Date.now()): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = JSON.stringify({ iat: Math.floor(now / 1000), v: data });
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(purpose) },
      key,
      new TextEncoder().encode(body),
    ),
  );
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64u.enc(out);
}

/**
 * Returns null on any failure: tamper, wrong key, other purpose, bad encoding,
 * older than maxAge seconds, or issued in the future. Never throws.
 */
export async function open<T>(key: CryptoKey, purpose: Purpose, sealed: string, maxAge: number, now = Date.now()): Promise<T | null> {
  try {
    const buf = b64u.dec(sealed);
    if (buf.length < 12 + 16) return null;
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: buf.slice(0, 12), additionalData: new TextEncoder().encode(purpose) },
      key,
      buf.slice(12),
    );
    const env = JSON.parse(new TextDecoder().decode(pt)) as { iat?: unknown; v?: unknown };
    if (typeof env.iat !== "number" || !Number.isFinite(env.iat)) return null;
    const age = Math.floor(now / 1000) - env.iat;
    if (age > maxAge || age < -SKEW) return null;
    if (env.v === null || typeof env.v !== "object") return null;
    return env.v as T;
  } catch {
    return null;
  }
}

// __Host- names: browsers only keep them when set with Secure, Path=/ and no Domain (as setCookie does),
// so a sibling subdomain can't plant or shadow them.
export const OAUTH_COOKIE = "__Host-uns_oauth";
export const SESSION_COOKIE = "__Host-uns_session";
export const OAUTH_MAX_AGE = 600;
export const SESSION_MAX_AGE = 2592000;

export function setCookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

export function clearCookie(name: string): string {
  return setCookie(name, "", 0);
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export interface Session {
  token: string;
  secret: string;
  user: string;
}
export interface OAuthPending {
  token: string;
  secret: string;
}
