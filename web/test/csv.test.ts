import { describe, expect, it } from "vitest";
import { CSVError, parseCSV } from "../src/shared/csv";

const csv =
  "Catalog#,Artist,Title,Label,Format,Rating,Released,release_id,CollectionFolder,Date Added\n" +
  '"TSR209","Lite","Multiple","Topshelf Records (2)","LP, Album",,2019,14149147,Uncategorized,2026-05-08 10:00:00\n' +
  '"X, 1","A ""B"" C","T, the ""Sequel""","L","LP",,0,42,Uncategorized,\n' +
  '"C1","Zed (3)","Digital only","Some Label, Other","File, MP3",,2021,7,Uncategorized,2026-01-01 00:00:00\n';

describe("parseCSV", () => {
  it("parses the same fields as the Mac app", () => {
    const rows = parseCSV(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      id: 14149147, masterID: null, title: "Multiple", artist: "Lite", year: 2019,
      labels: [{ id: null, name: "Topshelf Records (2)", catno: "TSR209" }],
      formats: [{ name: "Vinyl", qty: null, text: null, descriptions: null }],
      formatSummary: "LP, Album", coverURL: null, dateAdded: "2026-05-08 10:00:00",
    });
    expect(rows[1].artist).toBe('A "B" C');
    expect(rows[1].title).toBe('T, the "Sequel"');
    expect(rows[1].year).toBeNull();
    expect(rows[1].labels[0].catno).toBe("X, 1");
    expect(rows[2].labels[0].name).toBe("Some Label");
    expect(rows[2].formats[0].name).toBe("File, MP3");
    expect(rows[2].artist).toBe("Zed");
  });

  it("gives the same records with a BOM and CRLF", () => {
    const crlf = "﻿" + csv.replace(/\n/g, "\r\n");
    expect(parseCSV(crlf)).toEqual(parseCSV(csv));
  });

  it("throws CSVError when release_id is missing", () => {
    expect(() => parseCSV("Artist,Title\nA,B\n")).toThrow(CSVError);
    expect(() => parseCSV("Artist,Title\nA,B\n")).toThrow("That isn't a Discogs collection export.");
    expect(() => parseCSV("")).toThrow(CSVError);
    expect(() => parseCSV("\u0000\u0001 not text")).toThrow(CSVError);
  });

  it("skips rows without a numeric id", () => {
    expect(parseCSV("release_id,Title\nabc,x\n5,y\n")).toHaveLength(1);
  });
});
