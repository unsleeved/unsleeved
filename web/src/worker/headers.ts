/**
 * Security headers for every response. The worker adds them to what it serves;
 * public/_headers repeats them for static files (test/config.test.ts keeps the two in step).
 *
 * The page loads its own script and stylesheet, cover images from Discogs' image hosts,
 * and its own API; live checks reach Discogs through the worker (/api/release/<id>), signed.
 * Links to discogs.com and redeem sites are navigations, which CSP does not limit.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' https://i.discogs.com https://img.discogs.com https://st.discogs.com",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

/** The same response with the security headers set. Copies, because fetched responses are immutable. */
export function secure(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}
