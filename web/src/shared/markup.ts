/** Discogs notes use a small markup ([url=…]text[/url], [a=Artist], [l=Label], [r=123]). */

const RULES: [RegExp, string][] = [
  [/\[url=[^\]]*\]([^[]*)\[\/url\]/g, "$1"],
  [/\[(a|l|m|r|g|t)=([^\]]+)\]/g, "$2"],
  [/\[(a|l|m|r)(\d+)\]/g, ""],
  [/\[\/?[bius]\]/g, ""],
];

export function clean(s: string): string {
  let t = s.replaceAll("\r", "");
  for (const [p, r] of RULES) t = t.replace(p, r);
  return t;
}

const SENTENCE_END = /([.!?。])\s+(?=[A-Z0-9"“(\[])/gu;

export function sentences(s: string): string[] {
  const out: string[] = [];
  for (const line of s.split("\n")) {
    for (const p of line.replace(SENTENCE_END, "$1\u001F").split("\u001F")) {
      const t = p.trim();
      if (t) out.push(t);
    }
  }
  return out;
}
