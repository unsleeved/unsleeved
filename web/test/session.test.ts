import { describe, expect, test } from "vitest";
import {
  OAUTH_COOKIE,
  OAUTH_MAX_AGE,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  clearCookie,
  keyBytes,
  open,
  readCookie,
  seal,
  sessionKey,
  setCookie,
} from "../src/worker/session";

// 32 random bytes, base64 (openssl rand -base64 32). Test-only.
const RAW = "q5Yb0tH0b8m1Wc3zj7Qe2rXv9kLpN4sDfGhJ6uA1yTo=";
const OTHER = "Zr0x8Pq3Lm6Nb2Vc5Xz9Ka1Sd4Fg7Hj0Kl3Qw6Er9Ty=";
const key = async (raw = RAW) => (await sessionKey(raw))!;

describe("session key", () => {
  test("accepts 32+ bytes of base64, base64url or hex", () => {
    expect(keyBytes(RAW)?.length).toBe(32);
    expect(keyBytes(RAW.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"))?.length).toBe(32);
    const hex = Array.from(keyBytes(RAW)!, (b) => b.toString(16).padStart(2, "0")).join("");
    expect(keyBytes(hex)).toEqual(keyBytes(RAW));
  });

  test("rejects short, empty, non-encoded and repetitive keys", () => {
    for (const weak of ["", "t", "k3y-for-tests-only", "changeme", "a".repeat(44), "00".repeat(32), "q5Yb0tH0b8m1Wc3zj7Qe2r", "not base64 at all!!!!!!!!!!!!!!!!!!!!!!!!!!!!"]) {
      expect(keyBytes(weak), weak).toBeNull();
    }
  });

  test("sessionKey is null for a weak key", async () => {
    expect(await sessionKey("t")).toBeNull();
    expect(await sessionKey(undefined)).toBeNull();
    expect(await sessionKey(RAW)).not.toBeNull();
  });
});

describe("sealed values", () => {
  test("open(seal(x)) round-trips for the same purpose", async () => {
    const x = { token: "t", secret: "s", user: "someone" };
    expect(await open(await key(), "session", await seal(await key(), "session", x), SESSION_MAX_AGE)).toEqual(x);
  });

  test("two seals of the same data differ (random IV)", async () => {
    const k = await key();
    expect(await seal(k, "session", { a: 1 })).not.toBe(await seal(k, "session", { a: 1 }));
  });

  test("an oauth value does not open as a session, and the other way round", async () => {
    const k = await key();
    expect(await open(k, "session", await seal(k, "oauth", { token: "t", secret: "s" }), SESSION_MAX_AGE)).toBeNull();
    expect(await open(k, "oauth", await seal(k, "session", { token: "t", secret: "s", user: "u" }), OAUTH_MAX_AGE)).toBeNull();
  });

  test("a value older than its max age gives null; a fresh one opens", async () => {
    const k = await key();
    const now = Date.UTC(2026, 11, 7);
    const day = 86_400_000;
    const sealed = await seal(k, "session", { a: 1 }, now);
    expect(await open(k, "session", sealed, SESSION_MAX_AGE, now + 29 * day)).toEqual({ a: 1 });
    expect(await open(k, "session", sealed, SESSION_MAX_AGE, now + 31 * day)).toBeNull();
    expect(SESSION_MAX_AGE).toBe(30 * 86_400);
  });

  test("a value issued in the future gives null", async () => {
    const k = await key();
    const now = Date.UTC(2026, 11, 7);
    const sealed = await seal(k, "session", { a: 1 }, now + 3_600_000);
    expect(await open(k, "session", sealed, SESSION_MAX_AGE, now)).toBeNull();
  });

  test("tampered value gives null", async () => {
    const k = await key();
    const s = await seal(k, "session", { a: 1 });
    const i = s.length - 3;
    const flipped = s.slice(0, i) + (s[i] === "A" ? "B" : "A") + s.slice(i + 1);
    expect(await open(k, "session", flipped, SESSION_MAX_AGE)).toBeNull();
  });

  test("wrong key gives null", async () => {
    expect(await open(await key(OTHER), "session", await seal(await key(), "session", { a: 1 }), SESSION_MAX_AGE)).toBeNull();
  });

  test("garbage never throws", async () => {
    const k = await key();
    for (const g of ["", "!!!", "abc", "a".repeat(10), "%%%%", "AAAA".repeat(20)]) {
      expect(await open(k, "session", g, SESSION_MAX_AGE)).toBeNull();
    }
  });
});

describe("cookies", () => {
  test("cookie names carry the __Host- prefix (Secure, Path=/, no Domain)", () => {
    expect(OAUTH_COOKIE).toBe("__Host-uns_oauth");
    expect(SESSION_COOKIE).toBe("__Host-uns_session");
    for (const name of [OAUTH_COOKIE, SESSION_COOKIE]) {
      const c = setCookie(name, "v", 60);
      expect(c).toContain("; Secure");
      expect(c).toContain("; Path=/;");
      expect(c).not.toMatch(/domain=/i);
    }
  });

  test("cookie attributes", () => {
    expect(setCookie("uns_session", "v", 2592000)).toBe("uns_session=v; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000");
    expect(clearCookie("uns_session")).toContain("Max-Age=0");
  });

  test("readCookie picks the named cookie", () => {
    const r = new Request("https://x.test/", { headers: { cookie: "a=1; uns_session=abc=; b=2" } });
    expect(readCookie(r, "uns_session")).toBe("abc=");
    expect(readCookie(r, "nope")).toBeNull();
  });
});
