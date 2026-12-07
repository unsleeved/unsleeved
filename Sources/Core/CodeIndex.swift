import Foundation

/// The distilled index of every vinyl release whose Discogs data mentions a download (built from the CC0 monthly dump).
///
/// Schema (written by unsleeved-distill):
///   codes(id PK, master_id, label_id, label_name, year, kind, snippet, spots, redeem, expiry, bandcamp)
///   label_year(label_id, label_name, year, vinyl, coded)  — only rows where coded > 0
///   master_codes(master_id PK, coded)
///   meta(k PK, v)
final class CodeIndex {
    let db: SQLiteDB
    let path: String
    private(set) var meta: [String: String] = [:]

    init(path: String) throws {
        self.path = path
        db = try SQLiteDB(path: path)
        try db.query("SELECT k, v FROM meta") { meta[$0.string(0) ?? ""] = $0.string(1) }
    }

    var dumpName: String { meta["dump"] ?? "unknown dump" }
    var maxReleaseID: Int { Int(meta["max_release_id"] ?? "") ?? 0 }
    var codeCount: Int { Int(meta["codes"] ?? "") ?? 0 }
    var builtOn: String { meta["built_on"] ?? "" }

    func detection(for id: Int) -> Detection? {
        var out: Detection?
        try? db.query("SELECT kind, snippet, spots, redeem, expiry, bandcamp FROM codes WHERE id = ?", [id]) { r in
            out = Detection(kind: Detection.Kind(rawValue: r.string(0) ?? "notes") ?? .notes,
                            snippet: r.string(1) ?? "",
                            spots: (r.string(2) ?? "").split(separator: ",").compactMap { Spot(rawValue: String($0)) },
                            redeemURL: r.string(3), expiry: r.string(4), bandcamp: (r.int(5) ?? 0) == 1)
        }
        return out
    }

    func masterCoded(_ masterID: Int) -> Int {
        var n = 0
        try? db.query("SELECT coded FROM master_codes WHERE master_id = ?", [masterID]) { n = $0.int(0) ?? 0 }
        return n
    }

    /// (vinyl releases, with a code) for a label in a year, matched by id or, for CSV imports, by name.
    func labelYear(labelID: Int?, name: String, year: Int) -> (vinyl: Int, coded: Int)? {
        var out: (Int, Int)?
        if let labelID, labelID > 0 {
            try? db.query("SELECT vinyl, coded FROM label_year WHERE label_id = ? AND year = ?", [labelID, year]) {
                out = ($0.int(0) ?? 0, $0.int(1) ?? 0)
            }
        }
        if out == nil {
            try? db.query("SELECT vinyl, coded FROM label_year WHERE label_name = ? COLLATE NOCASE AND year = ? ORDER BY vinyl DESC LIMIT 1", [name, year]) {
                out = ($0.int(0) ?? 0, $0.int(1) ?? 0)
            }
        }
        return out
    }

    /// How many vinyl releases of this label have a code on Discogs, across all years. A hint, not a verdict.
    func labelCoded(labelID: Int?, name: String) -> Int {
        var n = 0
        if let labelID, labelID > 0 {
            try? db.query("SELECT COALESCE(SUM(coded), 0) FROM label_year WHERE label_id = ?", [labelID]) { n = $0.int(0) ?? 0 }
        }
        if n == 0 {
            try? db.query("SELECT COALESCE(SUM(coded), 0) FROM label_year WHERE label_name = ? COLLATE NOCASE", [name]) { n = $0.int(0) ?? 0 }
        }
        return n
    }

    /// Redeem sites named in the notes of this label's other coded releases, most used first. Evidence, not a guess.
    func labelRedeemHosts(labelID: Int?, name: String, limit: Int = 2) -> [(host: String, releases: Int, url: String)] {
        var urls: [String] = []
        if let labelID, labelID > 0 {
            try? db.query("SELECT redeem FROM codes WHERE label_id = ? AND redeem <> ''", [labelID]) { if let u = $0.string(0) { urls.append(u) } }
        } else {
            try? db.query("SELECT redeem FROM codes WHERE label_name = ? COLLATE NOCASE AND redeem <> ''", [name]) { if let u = $0.string(0) { urls.append(u) } }
        }
        var count: [String: Int] = [:]
        var perURL: [String: [String: Int]] = [:]
        for u in urls {
            guard let host = URL(string: u)?.host?.lowercased().replacingOccurrences(of: "www.", with: "") else { continue }
            count[host, default: 0] += 1
            perURL[host, default: [:]][u, default: 0] += 1
        }
        // Each site opens at the address its notes give most often (bandcamp.com/yum, not bandcamp.com).
        return count.sorted { $0.value != $1.value ? $0.value > $1.value : $0.key < $1.key }.prefix(limit).map { h in
            let best = perURL[h.key]?.max { $0.value != $1.value ? $0.value < $1.value : $0.key > $1.key }?.key ?? "https://\(h.key)"
            return (h.key, h.value, best)
        }
    }

    /// The verdict for one record. Only the index is used here; the live check is separate.
    func verdict(for r: Record) -> Verdict {
        if let d = detection(for: r.id) { return .confirmed(d) }
        if maxReleaseID > 0, r.id > maxReleaseID {
            return .unknown(reason: "Added to Discogs after the \(dumpName) index")
        }
        guard let year = r.year, year >= 2006 else { return .noSign }   // download cards are a late-2000s habit
        if let m = r.masterID, m > 0 {
            let n = masterCoded(m)
            if n > 0 {
                return .likely(reason: n == 1 ? "Another vinyl pressing of this album shipped with a code."
                                              : "\(n) other vinyl pressings of this album shipped with a code.")
            }
        }
        if let label = r.mainLabel, let s = labelYear(labelID: label.id, name: label.name, year: year), s.vinyl >= 5 {
            let share = Double(s.coded) / Double(s.vinyl)
            if share >= 0.5 {
                return .likely(reason: "\(Detector.cleanLabel(label.name)) put a code in \(s.coded) of its \(s.vinyl) vinyl releases in \(year).")
            }
        }
        return .noSign
    }
}
