import { cleanArtist } from "./detector";
import type { VinylRecord } from "./types";

export class CSVError extends Error {
  constructor(message = "That isn't a Discogs collection export.") {
    super(message);
    this.name = "CSVError";
  }
}

/** Port of CollectionCSV.parseRows: quotes, doubled quotes, newlines inside quotes. */
export function parseRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); field = ""; rows.push(row); row = []; }
    else if (c === "\r") { /* CRLF: the \n ends the row */ }
    else field += c;
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

/** Port of CollectionCSV.parse. Throws CSVError when there is no release_id column. */
export function parseCSV(input: string): VinylRecord[] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows = parseRows(text);
  const header = rows[0];
  const col = (name: string) => header?.findIndex((h) => h.trim().toLowerCase() === name.toLowerCase()) ?? -1;
  const idCol = col("release_id");
  if (!header || idCol < 0) throw new CSVError();
  const [artist, title, label, format, released, catno, added] = ["Artist", "Title", "Label", "Format", "Released", "Catalog#", "Date Added"].map(col);
  const out: VinylRecord[] = [];
  for (const row of rows.slice(1)) {
    const v = (i: number) => (i >= 0 && i < row.length ? row[i] : "");
    const idText = v(idCol);
    if (!/^\s*\d+\s*$/.test(idText)) continue;
    const labelName = v(label).split(", ")[0] ?? "";
    const fmt = v(format);
    const year = parseInt(v(released).slice(0, 4), 10);
    out.push({
      id: parseInt(idText, 10),
      masterID: null,
      title: v(title),
      artist: cleanArtist(v(artist)),
      year: year > 0 ? year : null,
      labels: labelName === "" ? [] : [{ id: null, name: labelName, catno: v(catno) }],
      formats: fmt === "" ? [] : [{ name: fmt.includes("Vinyl") || fmt.includes("LP") ? "Vinyl" : fmt, qty: null, text: null, descriptions: null }],
      formatSummary: fmt,
      coverURL: null,
      dateAdded: v(added),
    });
  }
  return out;
}
