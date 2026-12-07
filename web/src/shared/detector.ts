import { clean as markupClean, sentences as markupSentences } from "./markup";
import type { Detection, Format, Spot } from "./types";

export { markupClean as clean, markupSentences as sentences };

/**
 * Swift's regex engine (ICU) treats \b, \w and \d as Unicode-aware; JavaScript's
 * are ASCII-only even with the u flag. Rewrite them so the same pattern text means
 * the same thing, then compile case-insensitive.
 */
const WORD = String.raw`\p{L}\p{N}_`;
const BOUNDARY = `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`;

function re(pattern: string): RegExp {
  const p = pattern
    .replaceAll(String.raw`\b`, BOUNDARY)
    .replaceAll(String.raw`[\w`, `[${WORD}`)
    .replaceAll(String.raw`\w`, `[${WORD}]`)
    .replaceAll(String.raw`\d`, String.raw`\p{Nd}`)
    .replaceAll(String.raw`\"`, '"'); // an identity escape the u flag rejects
  return new RegExp(p, "iu");
}

const reG = (pattern: string): RegExp => new RegExp(re(pattern).source, "giu");

/** Phrases that clearly say a download came with the record. */
const strong: RegExp[] = [
  String.raw`download\s*-?\s*(code|card|coupon|voucher|insert|slip|key|ticket|token|flyer)s?\b`,
  String.raw`\b(digital|mp3|flac|wav|free|bonus|instant)\s+(album\s+)?downloads?\b`,
  String.raw`\binclud(es|ed|ing)\s+(an?\s+|the\s+)?(free\s+|instant\s+)?(digital|download|mp3|flac)`,
  String.raw`\b(comes?|came|shipped|packaged|supplied|sold)\s+with\s+(an?\s+|the\s+)?(free\s+|instant\s+)?(digital|download|mp3|flac)`,
  String.raw`\bdownloads?\s+(of|for)\s+(the\s+)?(full\s+|whole\s+|entire\s+)?(album|record|lp|release|tracks|music|songs)`,
  String.raw`\bbandcamp\s+(download\s+)?(code|card|voucher)`,
  String.raw`\b(codes?|cards?|vouchers?)\s+(can|could|must|may)?\s*(be\s+)?redeem`,
  String.raw`\bredeem(able)?\s+(at|on|via|online)\b`,
  String.raw`\bdigital\s+(copy|version|album|files?|edition)\s+(included|of\s+the\s+album)`,
  String.raw`\b(mp3|digital|wav|flac)\s*-?\s*(code|coupon|card|voucher)s?\b`,
  String.raw`downloadcode|downloadkarte|download-?gutschein|gutschein\s*-?code`,
  String.raw`code\s+(de\s+)?t[ée]l[ée]chargement|carte\s+(de\s+)?t[ée]l[ée]chargement|t[ée]l[ée]chargement\s+(gratuit|inclus|offert|num[ée]rique)`,
  String.raw`c[oó]digo\s+(de\s+)?descarga|codice\s+(di\s+|per\s+(il\s+)?)?download`,
  String.raw`ダウンロード\s*[・･]?\s*(コード|カード|クーポン|券)`,
  String.raw`downloadkaart|downloadcode`,
].map(re);

/** A strong phrase is cancelled when the same sentence says the download is missing. */
const negative = re(
  String.raw`\b(no|not|without|missing|lacks?|lacking|doesn'?t|does\s+not|don'?t|never)\b[^.;]{0,40}(download|digital|code|card|coupon|voucher)|(download|code|card|coupon|voucher)[^.;]{0,40}(not\s+included|missing|not\s+present|absent|removed)`,
);

/** "Also available as a free download from the website" is distribution elsewhere, not a code in the sleeve… */
const elsewhere = re(
  String.raw`\bavailable\b|\breleased\s+(digitally|as\s+(an?\s+)?(free\s+)?download)|\bsold\s+(separately|digitally)|\b(itunes|beatport|spotify|soundcloud|dropbox|juno\s*download|stream(ing)?)\b|\bfrom\s+(the\s+|their\s+|his\s+|her\s+)?[\w/ ]{0,30}(website|web\s*site|site|blog|webshop)\b|\bpromo(tional)?\s+download|\bdownload\s+(only|promo|release)\b|\bdigital\s+(only|release)\b`,
);
/** …unless the sentence also speaks of something physical you get with the record. */
const bundled = re(
  String.raw`\b(code|card|coupon|voucher|insert|slip|sticker|redeem\w*|includ\w*|comes?\s+with|came\s+with|packaged|supplied)\b|コード|カード`,
);

/** The places a code can be. Each needs the sentence to tie the code to the place, not just list packaging. */
const places: [Spot, string][] = [
  ["sticker", String.raw`(?:hype\s+)?sticker|shrink\s*-?wrap|\bshrink\b`],
  ["innerSleeve", String.raw`inner\s*-?sleeve|innersleeve|dust\s*sleeve`],
  ["obi", String.raw`\bobi\b|帯`],
  ["gatefold", String.raw`gatefold`],
  ["booklet", String.raw`booklet|lyric\s*(?:sheet|insert)|insert`],
  ["backCover", String.raw`back\s*(?:cover|sleeve)|rear\s+(?:cover|sleeve)`],
];
const codeWord = String.raw`(?:(?:free\s+|digital\s+|mp3\s+|bandcamp\s+)*download(?:\s*-?\s*(?:code|card|coupon|voucher))?s?|codes?)`;

const spotPatterns: [Spot, RegExp][] = [
  // A card in its own right: "download card", "download code coupon", "insert with download code".
  [
    "card",
    re(
      String.raw`(?:download|mp3|digital|code)\s*(?:code\s*)?(?:card|coupon|voucher|slip|ticket|flyer)s?\b|(?:card|coupon|voucher|slip|flyer)s?\s+(?:with|for|containing)\s+(?:an?\s+)?` +
        codeWord +
        String.raw`|ダウンロード\s*(?:カード|クーポン|券)`,
    ),
  ],
  ...places.flatMap(([spot, place]): [Spot, RegExp][] => [
    // "booklet with download code", "sticker containing a code", "Sticker: includes free download code"
    [
      spot,
      re(
        "(?:" + place + ")" +
          String.raw`\s*(?::\s*includes?|with|containing|contains|incl\.?|including|has|featuring|carrying)\s+(?:an?\s+|the\s+)?` +
          codeWord,
      ),
    ],
    // "download code on the inner sleeve", "code printed inside the gatefold"
    [
      spot,
      re(
        codeWord +
          String.raw`\s+(?:is\s+|are\s+)?(?:printed\s+|located\s+|found\s+|stuck\s+|included\s+)?(?:on|in|inside|within|under)\s+(?:the\s+)?(?:back\s+of\s+the\s+|reverse\s+of\s+the\s+)?` +
          "(?:" + place + ")",
      ),
    ],
  ]),
  ["printed", re(codeWord + String.raw`\s+(?:is\s+)?printed\b|\bqr\s*-?code`)],
];

const urlPattern = reG(
  String.raw`\[url=([^\]]+)\]|https?://[^\s\]\)\"'<>]+|\bwww\.[^\s\]\)\"'<>]+|\b[a-z0-9-]+\.bandcamp\.com[^\s\]\)\"'<>]*`,
);
const goodURL = re(String.raw`download|redeem|yum|code|digital|voucher|coupon|bandcamp`);
/** Date in group 1. Either "valid/expires … <date>" or "until/before <date>". */
const expiryPattern = re(
  String.raw`(?:\b(?:valid|expires?|expiry|expiration|redeemable|usable|good)\b[^.\d]{0,14}?|\b(?:until|till|before|thru|through)\s+)((?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?\d{4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}\b)`,
);
const formatWord = re(String.raw`\b(download|mp3|digital)\b`);

function trim(s: string, max = 240): string {
  const t = Array.from(s.trim());
  return t.length <= max ? t.join("") : t.slice(0, max - 1).join("") + "…";
}

/** Returns a detection when the notes or formats say a download came with the record. */
export function detect(rawNotes: string | null, formats: Format[]): Detection | null {
  const raw = rawNotes ?? "";
  const cleaned = markupClean(raw);
  const sents = markupSentences(cleaned);

  let hit: number | null = null;
  for (let i = 0; i < sents.length; i++) {
    const s = sents[i];
    if (
      strong.some((p) => p.test(s)) &&
      !negative.test(s) &&
      (!elsewhere.test(s) || bundled.test(s))
    ) {
      hit = i;
      break;
    }
  }

  const bandcamp = cleaned.toLowerCase().includes("bandcamp");

  if (hit !== null) {
    // Spots only from the sentence that mentions the code, and only where it ties the code to a place.
    return {
      kind: "notes",
      snippet: trim(sents[hit]),
      spots: findSpots(sents[hit]),
      redeemURL: redeemURL(raw, bandcamp),
      expiry: expiry(cleaned),
      bandcamp,
    };
  }

  // Format evidence: a digital "File" entry next to the vinyl, or format text that mentions a download.
  const file = formats.find((f) => f.name === "File");
  if (file) {
    const kinds = (file.descriptions ?? []).filter((d) => d !== "").join(", ");
    return {
      kind: "format",
      snippet: "Discogs lists digital files with this release" + (kinds === "" ? "." : ` (${kinds}).`),
      spots: [],
      redeemURL: redeemURL(raw, bandcamp),
      expiry: expiry(cleaned),
      bandcamp,
    };
  }
  for (const f of formats) {
    const t = f.text ?? "";
    if (t !== "" && (strong.some((p) => p.test(t)) || formatWord.test(t))) {
      return {
        kind: "format",
        snippet: `Format note on Discogs: “${t}”`,
        spots: findSpots(t),
        redeemURL: redeemURL(raw, bandcamp),
        expiry: expiry(cleaned),
        bandcamp,
      };
    }
  }
  return null;
}

export function findSpots(s: string): Spot[] {
  let out: Spot[] = [];
  for (const [spot, pattern] of spotPatterns) {
    if (!out.includes(spot) && pattern.test(s)) out.push(spot);
  }
  if (out.length > 1) out = out.filter((x) => x !== "printed"); // "printed" only when nothing more specific
  return out;
}

const TRIM_CHARS = /^[.,;:!?)\]]+|[.,;:!?)\]]+$/g;

function hasHost(u: string): boolean {
  try {
    return new URL(u).host !== "";
  } catch {
    return false;
  }
}

export function redeemURL(raw: string, bandcamp: boolean): string | null {
  const urls: string[] = [];
  for (const m of raw.matchAll(urlPattern)) {
    const s = m[1] ?? m[0];
    let u = s.replace(TRIM_CHARS, "");
    if (!u.toLowerCase().startsWith("http")) u = "https://" + u;
    if (hasHost(u) && !u.includes("discogs.com")) urls.push(u);
  }
  const good = urls.find((u) => goodURL.test(u));
  if (good) return good;
  if (bandcamp) return "https://bandcamp.com/yum";
  return null;
}

export function expiry(cleaned: string): string | null {
  const m = expiryPattern.exec(cleaned);
  if (!m) return null;
  const value = m[1];
  // A bare year after "valid" is only an expiry when it looks like one (not "valid 2 LP set").
  if (Array.from(value).length === 4) {
    if (!/^[0-9]+$/.test(value)) return null;
    const n = Number(value);
    if (n < 1990 || n > 2100) return null;
  }
  return value;
}

/** "Topshelf Records (2)" → "Topshelf Records" */
export function cleanLabel(s: string): string {
  return s.replace(/\s*\(\d+\)$/u, "");
}

export function cleanArtist(s: string): string {
  return cleanLabel(s).replaceAll("*", "");
}

/** "Masayoshi Takanaka & Masayoshi Takanaka" → "Masayoshi Takanaka": Discogs lists an artist once per role. */
export function joinArtists(names: string[]): string {
  const seen = new Set<string>();
  return names
    .filter((n) => {
      const k = n.toLowerCase();
      if (n === "" || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .join(" & ");
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "Dec", "December", "Sept" → 12, 12, 9. A word must be the start of a month name, at least three letters (Detector.month). */
function month(word: string): number | null {
  const w = word.toLowerCase();
  if (w.length < 3) return null;
  if (w === "sept") return 9;
  const i = MONTHS.findIndex((m) => m.startsWith(w));
  return i < 0 ? null : i + 1;
}

/** A real calendar day from 1990 on, as local midnight; JS Date would roll 31 February into March, so check it back. */
function day(y: number, m: number, d: number): Date | null {
  if (y < 1990 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const out = new Date(y, m - 1, d);
  return out.getFullYear() === y && out.getMonth() === m - 1 && out.getDate() === d ? out : null;
}

/** The first day after a month, or after a year when the month is null. */
function firstDayAfter(y: number, m: number | null): Date | null {
  if (!day(y, m ?? 1, 1)) return null;
  return m == null ? new Date(y + 1, 0, 1) : new Date(y, m, 1);
}

/**
 * Detector.parseDate: a "valid until" date from release notes, as local midnight. Strict whole-string patterns:
 * numbers are day first with one separator throughout (two-digit year = 20xx), month first only when day first
 * is impossible; ISO and worded dates; a month or year alone means the first day after it. Impossible dates,
 * unknown month words and years before 1990 are null, and null is never expired.
 */
export function parseExpiry(s: string): Date | null {
  const t = s.replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/([A-Za-z])\./g, "$1").replace(/,/g, " ")
    .replace(/\s+/g, " ").trim();
  let g: RegExpExecArray | null;
  if ((g = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(t)) && month(g[2])) return day(+g[3], month(g[2])!, +g[1]);
  if ((g = /^([A-Za-z]+) (\d{1,2}) (\d{4})$/.exec(t)) && month(g[1])) return day(+g[3], month(g[1])!, +g[2]);
  if ((g = /^([A-Za-z]+) (\d{4})$/.exec(t)) && month(g[1])) return firstDayAfter(+g[2], month(g[1]));
  if ((g = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t))) return day(+g[1], +g[2], +g[3]);
  if ((g = /^(\d{1,2})([./-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(t))) {
    const y = g[4].length === 2 ? 2000 + +g[4] : +g[4];
    const first = +g[1], middle = +g[3];
    // Month first (12/31/20) only when day first can't be: the middle number is no month, the first one is.
    if (middle > 12 && first >= 1 && first <= 12) return day(y, first, middle);
    return day(y, middle, first);
  }
  if ((g = /^(\d{4})$/.exec(t))) return firstDayAfter(+g[1], null);
  return null;
}

/** Detection.isExpired: true when the expiry could be read and lies in the past. */
export function isExpired(expiry: string | null, now = new Date()): boolean {
  if (!expiry) return false;
  const end = parseExpiry(expiry);
  return end != null && end < now;
}
