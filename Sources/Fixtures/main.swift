import Foundation

// unsleeved-fixtures <codes.sqlite> <stage1.sqlite> <fixtures dir>
//
// Writes what the Swift rules answer for a fixed set of inputs, so the web port can be held to the same answers.
// Reads fixtures/detection-inputs.json; writes detection.json, notes.json, marks.json, verdicts.json, expiry.json, index-subset.sql.

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 4 else { fail("usage: unsleeved-fixtures <codes.sqlite> <stage1.sqlite> <fixtures dir>") }
let dir = URL(fileURLWithPath: args[3], isDirectory: true)
let index: CodeIndex
let stage: SQLiteDB
do {
    index = try CodeIndex(path: args[1])
    stage = try SQLiteDB(path: args[2])
} catch { fail("\(error)") }

func write(_ name: String, _ json: Any) {
    do { try FixtureJSON.pretty(json).write(to: dir.appendingPathComponent(name), atomically: true, encoding: .utf8) }
    catch { fail("\(name): \(error)") }
}

func decodeFormats(_ text: String?) -> [Detector.Format] {
    guard let data = text?.data(using: .utf8), let f = try? JSONDecoder().decode([Detector.Format].self, from: data) else { return [] }
    return f
}

// MARK: detection.json

var detectionCases: [[String: Any]] = []
do {
    let data = try Data(contentsOf: dir.appendingPathComponent("detection-inputs.json"))
    for input in try JSONSerialization.jsonObject(with: data) as! [[String: Any]] {
        detectionCases.append(FixtureJSON.detectionCase(notes: input["notes"] as? String,
                                                        formats: try FixtureJSON.decode([Detector.Format].self, input["formats"] ?? [])))
    }
} catch { fail("detection-inputs.json: \(error)") }
let handPicked = detectionCases.count
try stage.query("SELECT notes, formats FROM candidates WHERE id % 1009 = 0 ORDER BY id LIMIT 50") { r in
    detectionCases.append(FixtureJSON.detectionCase(notes: r.string(0), formats: decodeFormats(r.string(1))))
}
write("detection.json", detectionCases)

// MARK: notes.json

let redeem = "https://bandcamp.com/yum"
var noteCases: [[String: Any]] = []
for spot in [Spot?.none] + Spot.allCases.map(Optional.some) {
    for r in [String?.none, redeem] { noteCases.append(FixtureJSON.discogsNoteCase(spot: spot, redeem: r)) }
}
let addressCases = [redeem, "https://myplaydigital.com"].map(FixtureJSON.addressNoteCase)
write("notes.json", ["discogsNote": noteCases, "addressNote": addressCases] as [String: Any])

// MARK: marks.json

let lite = Record(id: 14149147, masterID: 1599412, title: "Multiple", artist: "Lite", year: 2019,
                  labels: [.init(id: 193702, name: "Topshelf Records (2)", catno: "TSR209")], formats: [],
                  formatSummary: "Vinyl, LP, Album", coverURL: nil, dateAdded: nil)
let day = FixtureJSON.date
func confirmed(redeem: String?, kind: Detection.Kind = .notes) -> Verdict {
    .confirmed(Detection(kind: kind, snippet: kind == .collector ? "You found a code in your copy." : "Includes download card.",
                         spots: kind == .collector ? [] : [.card], redeemURL: redeem, expiry: nil, bandcamp: redeem?.contains("bandcamp") ?? false))
}
let indexSaid: [Verdict] = [
    confirmed(redeem: redeem), confirmed(redeem: nil), confirmed(redeem: nil, kind: .collector),
    .likely(reason: "Another vinyl pressing of this album shipped with a code."), .noSign,
    .unknown(reason: "Added to Discogs after the December 2026 index"),
]
let states: [RecordState?] = [
    nil,
    RecordState(foundIt: true, spot: .card, redeemAt: redeem),
    RecordState(foundIt: true, spot: .booklet),
    RecordState(foundIt: true, spot: .card, sentToDiscogs: day("2026-12-01"), sentWhat: "code"),
    RecordState(foundIt: false),
    RecordState(redeemAt: "https://myplaydigital.com"),
    RecordState(redeemAt: "https://myplaydigital.com", sentToDiscogs: day("2026-12-01"), sentWhat: "address"),
    RecordState(redeemed: true, foundIt: true, redeemedOn: day("2026-12-02")),
]
var marksCases: [[String: Any]] = []
for v in indexSaid { for s in states {
    marksCases.append(FixtureJSON.marksCase(indexSaid: v, state: s, record: lite, on: day("2026-12-07")))
} }
write("marks.json", marksCases)

// MARK: expiry.json

// Detection.isExpired against a fixed "now", in local time on both sides (a Gregorian calendar in this Mac's time zone,
// the web's new Date(y, m, d)).
// endsOn is the local day parseDate reads (a month or year alone gives the first day after it); null means unreadable.
let gregorian = Detector.gregorian()
let expiryNow = gregorian.date(from: DateComponents(year: 2026, month: 12, day: 7, hour: 12))!
let localDay: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.calendar = gregorian
    f.timeZone = gregorian.timeZone
    f.dateFormat = "yyyy-MM-dd"
    return f
}()
let handExpiries = [
    "8.12.26", "8-12-26", "8/12/99", "08/12/2026", "8.12.2026", "31/12/2020", "31/12/20", "7.12.26", "6.12.26",
    "2026-12-08", "2026-12-07", "31st December, 2026", "December 31st, 2026", "31 Dec 2026", "Sept 3 2026",
    "December 2026", "November 2026", "Dec. 2026", "2026", "2025", "29.2.28", "29.2.27",
    "31.2.2026", "13.13.26", "0.5.26", "8.12.0026", "1.1.1985", "1985", "Smarch 2026", "Decade 2026", "soon", "", "8.12",
    "2026-13-01", "8.12/26", "12/31/20", "5/6/20", "2/30/20", "12/32/20",
    "2026/12/08", "2026.12.08", "31 Dec 26", "31 Dezember 2026",
]
var indexExpiries: [String] = []
try index.db.query("SELECT DISTINCT expiry FROM codes WHERE expiry IS NOT NULL ORDER BY expiry") { if let e = $0.string(0) { indexExpiries.append(e) } }
func expiryCase(_ e: String, _ from: String) -> [String: Any] {
    let d = Detection(kind: .notes, snippet: "", spots: [], redeemURL: nil, expiry: e, bandcamp: false)
    return ["expiry": e, "from": from, "endsOn": Detector.parseDate(e, calendar: gregorian).map { localDay.string(from: $0) } ?? NSNull(),
            "expired": d.isExpired(now: expiryNow, calendar: gregorian)] as [String: Any]
}
let expiryCases = handExpiries.map { expiryCase($0, "hand") } + indexExpiries.filter { !handExpiries.contains($0) }.map { expiryCase($0, "index") }
write("expiry.json", ["now": "2026-12-07T12:00:00", "cases": expiryCases] as [String: Any])

// MARK: verdicts.json and index-subset.sql

struct Candidate { var record: Record; var inCodes: Bool }

func record(_ r: SQLiteDB.Row) -> Record? {
    guard let id = r.int(0) else { return nil }
    let decoder = JSONDecoder()
    let labels = (r.string(4)?.data(using: .utf8)).flatMap { try? decoder.decode([Record.Label].self, from: $0) } ?? []
    let formats = decodeFormats(r.string(7))
    let names = (r.string(3)?.data(using: .utf8)).flatMap { try? decoder.decode([String].self, from: $0) } ?? []
    let summary = formats.map { ([$0.name] + ($0.descriptions ?? [])).joined(separator: ", ") }.joined(separator: " + ")
    return Record(id: id, masterID: r.int(1), title: r.string(2) ?? "", artist: Detector.joinArtists(names.map(Detector.cleanArtist)),
                  year: r.int(5), labels: labels, formats: formats, formatSummary: summary, coverURL: nil, dateAdded: nil)
}

// How many index rows a label drags into the subset (by id and by name), to keep index-subset.sql small.
let labelCap = 40
var rowsByLabelID: [Int: Int] = [:], rowsByLabelName: [String: Int] = [:]
var codeIDs = Set<Int>()
try index.db.query("SELECT id, label_id, label_name FROM codes") { r in
    codeIDs.insert(r.int(0)!)
    if let l = r.int(1) { rowsByLabelID[l, default: 0] += 1 }
    if let n = r.string(2) { rowsByLabelName[n.lowercased(), default: 0] += 1 }
}
func light(_ r: Record) -> Bool {
    guard let l = r.mainLabel else { return false }
    return (l.id.flatMap { rowsByLabelID[$0] } ?? 0) + (rowsByLabelName[l.name.lowercased()] ?? 0) <= labelCap
}

var inCodes: [Record] = [], sameMaster: [Record] = [], labelYear: [Record] = [], others: [Record] = [], old: [Record] = []
try stage.query("SELECT id, master_id, title, artists, labels, year, country, formats FROM candidates WHERE id % 5 = 0 ORDER BY id") { row in
    guard let r = record(row), light(r) else { return }
    if codeIDs.contains(r.id) { inCodes.append(r); return }
    guard r.id <= index.maxReleaseID, let year = r.year, year > 0 else { return }
    if year < 2006 { if index.masterCoded(r.masterID ?? 0) > 0 { old.append(r) }; return }
    switch index.verdict(for: r) {
    case .likely(let reason): if reason.hasPrefix("Another") || reason.contains("other vinyl") { sameMaster.append(r) } else { labelYear.append(r) }
    case .noSign: others.append(r)
    default: break
    }
}

func spread(_ list: [Record], _ n: Int, _ name: String) -> [Record] {
    guard list.count >= n else { fail("only \(list.count) records for \(name), need \(n)") }
    return (0..<n).map { list[$0 * list.count / n] }
}

let picksA = spread(inCodes, 15, "in codes")
let picksB = spread(sameMaster, 10, "same master")
let picksC = spread(labelYear, 15, "label share")      // 10 as they are, 5 more copied below without label ids
let picksD = spread(others, 12, "others")              // 10 as they are, 2 more become synthetic newer ids
let picksE = spread(old, 3, "before 2006")
let nameOnly: [Record] = picksC.suffix(5).map { r -> Record in var c = r; c.labels = c.labels.map { var l = $0; l.id = nil; return l }; return c }
let newer: [Record] = picksD.suffix(2).enumerated().map { i, r -> Record in var c = r; c.id = index.maxReleaseID + (i == 0 ? 1 : 100); return c }
let cases: [Record] = picksA + picksB + Array(picksC.prefix(10)) + Array(picksD.prefix(10)) + picksE + newer + nameOnly

write("verdicts.json", ["meta": ["max_release_id": index.maxReleaseID, "dump": index.dumpName] as [String: Any],
                        "cases": cases.map { FixtureJSON.verdictCase(index: index, record: $0) }] as [String: Any])

// The rows of the index those cases can touch: the records themselves, their masters, and their main label (by id and by name).
func lit(_ s: String?) -> String { s.map { "'" + $0.replacingOccurrences(of: "'", with: "''") + "'" } ?? "NULL" }
func lit(_ i: Int?) -> String { i.map(String.init) ?? "NULL" }

var codeRows: [Int: String] = [:], yearRows: [Int: String] = [:]
func collectCodes(_ sql: String, _ args: [Any?]) throws {
    try index.db.query("SELECT id, master_id, label_id, label_name, year, kind, snippet, spots, redeem, expiry, bandcamp FROM codes WHERE " + sql, args) { r in
        let id = r.int(0)!
        codeRows[id] = "INSERT INTO codes VALUES(\(lit(id)), \(lit(r.int(1))), \(lit(r.int(2))), \(lit(r.string(3))), \(lit(r.int(4))), "
            + "\(lit(r.string(5))), \(lit(r.string(6))), \(lit(r.string(7))), \(lit(r.string(8))), \(lit(r.string(9))), \(lit(r.int(10))));"
    }
}
func collectYears(_ sql: String, _ args: [Any?]) throws {
    try index.db.query("SELECT rowid, label_id, label_name, year, vinyl, coded FROM label_year WHERE " + sql, args) { r in
        yearRows[r.int(0)!] = "INSERT INTO label_year VALUES(\(lit(r.int(1))), \(lit(r.string(2))), \(lit(r.int(3))), \(lit(r.int(4))), \(lit(r.int(5))));"
    }
}
var masterRows: [Int: String] = [:]
for r in cases {
    try collectCodes("id = ?", [r.id])
    if let m = r.masterID {
        try index.db.query("SELECT master_id, coded FROM master_codes WHERE master_id = ?", [m]) {
            masterRows[$0.int(0)!] = "INSERT INTO master_codes VALUES(\(lit($0.int(0))), \(lit($0.int(1))));"
        }
    }
    if let l = r.mainLabel {
        try collectCodes("label_id = ? OR label_name = ? COLLATE NOCASE", [l.id, l.name])
        try collectYears("label_id = ? OR label_name = ? COLLATE NOCASE", [l.id, l.name])
    }
}
var meta: [String] = []
try index.db.query("SELECT k, v FROM meta ORDER BY k") { meta.append("INSERT INTO meta VALUES(\(lit($0.string(0))), \(lit($0.string(1))));") }

let schema = """
CREATE TABLE codes(id INTEGER PRIMARY KEY, master_id INTEGER, label_id INTEGER, label_name TEXT, year INTEGER,
  kind TEXT, snippet TEXT, spots TEXT, redeem TEXT, expiry TEXT, bandcamp INTEGER);
CREATE TABLE label_year(label_id INTEGER, label_name TEXT, year INTEGER, vinyl INTEGER, coded INTEGER, PRIMARY KEY(label_id, year));
CREATE TABLE master_codes(master_id INTEGER PRIMARY KEY, coded INTEGER);
CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
"""
let inserts: [String] = codeRows.sorted { $0.key < $1.key }.map { $0.value }
    + masterRows.sorted { $0.key < $1.key }.map { $0.value }
    + yearRows.sorted { $0.key < $1.key }.map { $0.value }
    + meta
let sql: String = schema + "\n" + inserts.joined(separator: "\n") + "\n"
do { try sql.write(to: dir.appendingPathComponent("index-subset.sql"), atomically: true, encoding: .utf8) } catch { fail("\(error)") }

print("detection.json  \(detectionCases.count) cases (\(handPicked) hand-picked, \(detectionCases.count - handPicked) real notes)")
print("notes.json      \(noteCases.count) discogsNote, \(addressCases.count) addressNote")
print("marks.json      \(marksCases.count) cases")
print("expiry.json     \(expiryCases.count) cases (\(handExpiries.count) hand-picked, \(expiryCases.count - handExpiries.count) from the index)")
print("verdicts.json   \(cases.count) cases (\(picksA.count) in codes, \(picksB.count) same master, 10 label share, 10 others, \(picksE.count) old, \(newer.count) newer than index, \(nameOnly.count) name only)")
print("index-subset.sql \(codeRows.count) codes, \(masterRows.count) master_codes, \(yearRows.count) label_year rows, \(sql.utf8.count) bytes")
