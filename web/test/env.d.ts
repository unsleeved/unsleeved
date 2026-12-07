declare module "*?raw" {
  const text: string;
  export default text;
}

declare module "cloudflare:test" {
  export const env: { DB: D1Database; ASSETS: Fetcher };
  export const SELF: Fetcher;
}
