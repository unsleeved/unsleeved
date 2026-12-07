import Foundation

// Stage 2: turn stage1.sqlite (broad candidates from the CC0 dump) into codes.sqlite, the small index the app ships with.
// Usage: unsleeved-distill out/stage1.sqlite out/codes.sqlite [corrections/]
// Collectors' corrections (*.jsonl, one per line) add codes Discogs never wrote down; "no code" reports are kept for review.

let args = CommandLine.arguments
guard args.count == 3 || args.count == 4 else {
    FileHandle.standardError.write("usage: unsleeved-distill <stage1.sqlite> <codes.sqlite> [corrections dir]\n".data(using: .utf8)!)
    exit(2)
}
let started = Date()
let src = try SQLiteDB(path: args[1])
try? FileManager.default.removeItem(atPath: args[2])
let out = try SQLiteDB(path: args[2], readOnly: false)
try out.exec("""
PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
CREATE TABLE codes(id INTEGER PRIMARY KEY, master_id INTEGER, label_id INTEGER, label_name TEXT, year INTEGER,
  kind TEXT, snippet TEXT, spots TEXT, redeem TEXT, expiry TEXT, bandcamp INTEGER);
CREATE TABLE label_year(label_id INTEGER, label_name TEXT, year INTEGER, vinyl INTEGER, coded INTEGER, PRIMARY KEY(label_id, year));
CREATE TABLE master_codes(master_id INTEGER PRIMARY KEY, coded INTEGER);
CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE reports(release_id INTEGER, has_code INTEGER, spot TEXT, redeem TEXT, index_said TEXT, reported_on TEXT, file TEXT);
BEGIN;
""")

struct L: Decodable { let id: Int; let name: String }
var seen = 0, coded = 0, maxID = 0
var labelNames: [Int: String] = [:]
var codedPerLabelYear: [String: Int] = [:]
var perMaster: [Int: Int] = [:]
var kinds: [String: Int] = [:]
var codedIDs = Set<Int>()

try src.query("SELECT id, master_id, labels, year, formats, notes FROM candidates") { r in
    seen += 1
    let id = r.int(0) ?? 0
    maxID = max(maxID, id)
    let labels = (try? JSONDecoder().decode([L].self, from: Data((r.string(2) ?? "[]").utf8))) ?? []
    let formats = (try? JSONDecoder().decode([Detector.Format].self, from: Data((r.string(4) ?? "[]").utf8))) ?? []
    for l in labels where l.id > 0 { labelNames[l.id] = l.name }
    guard let d = Detector.detect(notes: r.string(5), formats: formats) else { return }
    coded += 1
    codedIDs.insert(id)
    kinds[d.kind.rawValue, default: 0] += 1
    let year = r.int(3) ?? 0
    let label = labels.first
    try out.run("INSERT INTO codes VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                [id, r.int(1), label?.id, label?.name, year, d.kind.rawValue, d.snippet,
                 d.spots.map(\.rawValue).joined(separator: ","), d.redeemURL, d.expiry, d.bandcamp])
    if let l = label { codedPerLabelYear["\(l.id)|\(year)", default: 0] += 1 }
    if let m = r.int(1), m > 0 { perMaster[m, default: 0] += 1 }
    if seen % 100_000 == 0 { print("\(seen) candidates, \(coded) with a code") }
}

// Collectors' corrections. A found code the dump didn't mention joins the index as kind "collector".
struct CorrectionLine: Decodable {
    let release_id: Int; let master_id: Int?; let label_id: Int?; let label: String?; let year: Int?
    let has_code: Bool; let spot: String?; let redeem: String?; let index_said: String?; let reported_on: String?
}
var reports = 0
var addresses = 0
var rejected = 0
if args.count == 4 {
    let dir = URL(fileURLWithPath: args[3])
    let files = ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [])
        .filter { $0.pathExtension == "jsonl" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
    for f in files {
        for line in ((try? String(contentsOf: f, encoding: .utf8)) ?? "").split(whereSeparator: \.isNewline) {
            guard let c = try? JSONDecoder().decode(CorrectionLine.self, from: Data(line.utf8)) else {
                print("skipped a line in \(f.lastPathComponent)"); continue
            }
            let redeem = c.redeem.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.flatMap { $0.isEmpty ? nil : $0 }
            if let r = redeem, WebAddress.url(r) == nil {
                FileHandle.standardError.write(Data("rejected a correction in \(f.lastPathComponent): release \(c.release_id) has redeem address \"\(r)\", which isn't an http or https link\n".utf8))
                rejected += 1
                continue
            }
            reports += 1
            try out.run("INSERT INTO reports VALUES(?,?,?,?,?,?,?)",
                        [c.release_id, c.has_code, c.spot, redeem, c.index_said, c.reported_on, f.lastPathComponent])
            guard c.has_code else { continue }
            if codedIDs.contains(c.release_id) {
                // Discogs already knew the code: a collector's address fills the gap, never overwrites the notes.
                if let r = redeem {
                    try out.run("UPDATE codes SET redeem = ?, bandcamp = ? WHERE id = ? AND (redeem IS NULL OR redeem = '')",
                                [r, r.localizedCaseInsensitiveContains("bandcamp"), c.release_id])
                    addresses += 1
                }
                continue
            }
            let spot = c.spot.flatMap(Spot.init(rawValue:))
            let year = c.year ?? 0
            try out.run("INSERT INTO codes VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                        [c.release_id, c.master_id, c.label_id, c.label, year, Detection.Kind.collector.rawValue,
                         "A collector found a code in this pressing.", spot?.rawValue, redeem, nil,
                         redeem?.localizedCaseInsensitiveContains("bandcamp") ?? false])
            codedIDs.insert(c.release_id)
            coded += 1
            kinds["collector", default: 0] += 1
            if let l = c.label_id, l > 0 { codedPerLabelYear["\(l)|\(year)", default: 0] += 1; if let n = c.label { labelNames[l] = labelNames[l] ?? n } }
            if let m = c.master_id, m > 0 { perMaster[m, default: 0] += 1 }
        }
    }
    print("corrections: \(reports) lines from \(files.count) files, \(addresses) addresses filled in, \(rejected) rejected")
}

// Label-year totals come from stage 1 (all vinyl); keep only label-years with at least one code.
try src.query("SELECT label_id, year, vinyl FROM label_year") { r in
    let lid = r.int(0) ?? 0, year = r.int(1) ?? 0
    guard let c = codedPerLabelYear["\(lid)|\(year)"], c > 0 else { return }
    try out.run("INSERT OR REPLACE INTO label_year VALUES(?,?,?,?,?)", [lid, labelNames[lid], year, r.int(2) ?? 0, c])
}
for (m, c) in perMaster { try out.run("INSERT INTO master_codes VALUES(?,?)", [m, c]) }

var meta: [String: String] = [:]
try src.query("SELECT k, v FROM meta") { meta[$0.string(0) ?? ""] = $0.string(1) }
let dumpSource = (meta["source"] ?? "").replacingOccurrences(of: "\"", with: "")
let dump = dumpSource.range(of: #"discogs_\d{8}"#, options: .regularExpression).map { String(dumpSource[$0]) } ?? "discogs dump"
let pretty: String = {
    guard let r = dump.range(of: #"\d{8}"#, options: .regularExpression) else { return dump }
    let f = DateFormatter(); f.dateFormat = "yyyyMMdd"
    guard let d = f.date(from: String(dump[r])) else { return dump }
    f.dateFormat = "MMMM yyyy"
    return f.string(from: d)
}()
let iso = ISO8601DateFormatter().string(from: Date())
for (k, v) in ["dump": pretty, "dump_file": dump, "max_release_id": String(maxID), "codes": String(coded),
               "candidates": String(seen), "reports": String(reports), "vinyl": meta["vinyl"] ?? "", "built_on": iso,
               "kinds": kinds.map { "\($0.key)=\($0.value)" }.sorted().joined(separator: " "),
               "license": "Built from Discogs monthly data (CC0). Data provided by Discogs."] {
    try out.run("INSERT INTO meta VALUES(?,?)", [k, v])
}
try out.exec("COMMIT; CREATE INDEX lyname ON label_year(label_name, year); VACUUM;")
print("done: \(seen) candidates → \(coded) codes (\(kinds)), \(perMaster.count) masters, in \(Int(Date().timeIntervalSince(started)))s")
