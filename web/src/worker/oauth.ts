// OAuth 1.0a (RFC 5849) HMAC-SHA1 signing with WebCrypto only.

/** RFC 3986 percent-encoding, as RFC 5849 §3.6 requires. */
export function enc(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

/** METHOD & enc(base URL) & enc(sorted, encoded params). Query params in `url` are folded in. */
export function signatureBaseString(method: string, url: string, params: Record<string, string>): string {
  const u = new URL(url);
  const pairs: [string, string][] = [];
  for (const [k, v] of u.searchParams) pairs.push([enc(k), enc(v)]);
  for (const [k, v] of Object.entries(params)) pairs.push([enc(k), enc(v)]);
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const normalized = pairs.map(([k, v]) => `${k}=${v}`).join("&");
  const base = `${u.protocol}//${u.host.toLowerCase()}${u.pathname}`;
  return [method.toUpperCase(), enc(base), enc(normalized)].join("&");
}

export async function hmacSha1Base64(key: string, data: string): Promise<string> {
  const te = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", te.encode(key), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, te.encode(data)));
  let bin = "";
  for (const b of sig) bin += String.fromCharCode(b);
  return btoa(bin);
}

export interface OAuthOpts {
  method: string;
  url: string;
  consumerKey: string;
  consumerSecret: string;
  token?: string;
  tokenSecret?: string;
  extra?: Record<string, string>;
  nonce?: string;
  timestamp?: string;
}

export async function oauthHeader(opts: OAuthOpts): Promise<string> {
  const oauth: Record<string, string> = {
    oauth_consumer_key: opts.consumerKey,
    oauth_nonce: opts.nonce ?? crypto.randomUUID().replace(/-/g, ""),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: opts.timestamp ?? String(Math.floor(Date.now() / 1000)),
    oauth_version: "1.0",
    ...(opts.extra ?? {}),
  };
  if (opts.token) oauth.oauth_token = opts.token;
  const base = signatureBaseString(opts.method, opts.url, oauth);
  const key = `${enc(opts.consumerSecret)}&${enc(opts.tokenSecret ?? "")}`;
  oauth.oauth_signature = await hmacSha1Base64(key, base);
  return (
    "OAuth " +
    Object.keys(oauth)
      .sort()
      .map((k) => `${enc(k)}="${enc(oauth[k])}"`)
      .join(", ")
  );
}
