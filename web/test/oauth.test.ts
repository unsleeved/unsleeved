import { describe, expect, test } from "vitest";
import { enc, oauthHeader, signatureBaseString } from "../src/worker/oauth";

// Hand-written per RFC 5849 §3.4.1: params sorted by encoded name, then encoded twice into the base string.
const BASE =
  "POST&https%3A%2F%2Fapi.discogs.com%2Foauth%2Faccess_token&" +
  "a%2520b%3Dc%2521%26oauth_consumer_key%3Dkey%26oauth_nonce%3Dn0nce%26oauth_signature_method%3DHMAC-SHA1" +
  "%26oauth_timestamp%3D1700000000%26oauth_token%3Dtok%26oauth_verifier%3Dver%252Bx%26oauth_version%3D1.0";

// Node: createHmac('sha1', 'sec%26ret&tsec').update(BASE).digest('base64')
const SIGNATURE = "/XLCu6eclVqN3G913E1flGU7W6w=";

describe("oauth", () => {
  test("encodes per RFC 3986", () => {
    expect(enc("a b!'()*~-._")).toBe("a%20b%21%27%28%29%2A~-._");
  });

  test("signature base string matches the hand-written one", () => {
    const base = signatureBaseString("post", "https://API.discogs.com/oauth/access_token", {
      oauth_version: "1.0",
      oauth_verifier: "ver+x",
      oauth_token: "tok",
      oauth_timestamp: "1700000000",
      oauth_signature_method: "HMAC-SHA1",
      oauth_nonce: "n0nce",
      oauth_consumer_key: "key",
      "a b": "c!",
    });
    expect(base).toBe(BASE);
  });

  test("query params are folded into the base string", () => {
    const base = signatureBaseString("GET", "https://x.test/p?b=2&a=1", { c: "3" });
    expect(base).toBe("GET&https%3A%2F%2Fx.test%2Fp&a%3D1%26b%3D2%26c%3D3");
  });

  test("header carries the HMAC-SHA1 signature Node computes", async () => {
    const header = await oauthHeader({
      method: "POST",
      url: "https://api.discogs.com/oauth/access_token",
      consumerKey: "key",
      consumerSecret: "sec&ret",
      token: "tok",
      tokenSecret: "tsec",
      extra: { oauth_verifier: "ver+x", "a b": "c!" },
      nonce: "n0nce",
      timestamp: "1700000000",
    });
    expect(header.startsWith("OAuth ")).toBe(true);
    expect(header).toContain('oauth_signature_method="HMAC-SHA1"');
    expect(header).toContain(`oauth_signature="${enc(SIGNATURE)}"`);
  });
});
