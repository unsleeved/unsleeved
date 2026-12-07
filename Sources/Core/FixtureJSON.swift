import Foundation

/// The JSON shape of the shared fixtures. Every optional is written as `null`, never left out, and dates are
/// `yyyy-MM-dd`. The fixtures tool writes with this and the tests read with it, so both agree on one encoding.
enum FixtureJSON {
    struct Bad: Error, CustomStringConvertible { let description: String }

    static func opt<T>(_ v: T?) -> Any { v.map { $0 as Any } ?? NSNull() }

    // MARK: dates (local time, like Correction.reported_on)

    private static var dayFormatter: DateFormatter {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = Locale(identifier: "en_US_POSIX"); return f
    }
    static func date(_ s: String) -> Date { dayFormatter.date(from: s)! }
    static func day(_ d: Date?) -> Any { opt(d.map { dayFormatter.string(from: $0) }) }

    // MARK: encode

    static func detection(_ d: Detection?) -> Any {
        guard let d else { return NSNull() }
        return ["kind": d.kind.rawValue, "snippet": d.snippet, "spots": d.spots.map(\.rawValue),
                "redeemURL": opt(d.redeemURL), "expiry": opt(d.expiry), "bandcamp": d.bandcamp] as [String: Any]
    }

    static func verdict(_ v: Verdict) -> [String: Any] {
        switch v {
        case .confirmed(let d): return ["type": "confirmed", "detection": detection(d)]
        case .likely(let reason): return ["type": "likely", "reason": reason]
        case .noSign: return ["type": "noSign"]
        case .unknown(let reason): return ["type": "unknown", "reason": reason]
        }
    }

    static func format(_ f: Detector.Format) -> [String: Any] {
        ["name": f.name, "qty": opt(f.qty), "text": opt(f.text), "descriptions": opt(f.descriptions)]
    }

    static func state(_ s: RecordState) -> [String: Any] {
        ["redeemed": s.redeemed, "foundIt": opt(s.foundIt), "filedTo": opt(s.filedTo), "redeemedOn": day(s.redeemedOn),
         "spot": opt(s.spot?.rawValue), "redeemAt": opt(s.redeemAt), "ownRip": opt(s.ownRip),
         "sentToDiscogs": day(s.sentToDiscogs), "sentWhat": opt(s.sentWhat)]
    }

    static func correction(_ c: Correction) -> [String: Any] {
        ["release_id": c.release_id, "master_id": opt(c.master_id), "label_id": opt(c.label_id), "label": opt(c.label),
         "year": opt(c.year), "artist": c.artist, "title": c.title, "has_code": c.has_code, "spot": opt(c.spot),
         "redeem": opt(c.redeem), "index_said": c.index_said, "reported_on": c.reported_on]
    }

    static func record(_ r: Record) -> [String: Any] {
        ["id": r.id, "masterID": opt(r.masterID), "title": r.title, "artist": r.artist, "year": opt(r.year),
         "labels": r.labels.map { ["id": opt($0.id), "name": $0.name, "catno": opt($0.catno)] as [String: Any] },
         "formats": r.formats.map(format), "formatSummary": r.formatSummary,
         "coverURL": opt(r.coverURL), "dateAdded": opt(r.dateAdded)]
    }

    // MARK: decode

    static func decode<T: Decodable>(_ type: T.Type, _ json: Any) throws -> T {
        try JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: json, options: [.fragmentsAllowed]))
    }

    static func verdict(from json: Any) throws -> Verdict {
        guard let o = json as? [String: Any], let type = o["type"] as? String else { throw Bad(description: "verdict: \(json)") }
        switch type {
        case "confirmed": return .confirmed(try decode(Detection.self, o["detection"] as Any))
        case "likely": return .likely(reason: o["reason"] as? String ?? "")
        case "noSign": return .noSign
        case "unknown": return .unknown(reason: o["reason"] as? String ?? "")
        default: throw Bad(description: "verdict type \(type)")
        }
    }

    static func state(from json: Any) throws -> RecordState {
        guard let o = json as? [String: Any] else { throw Bad(description: "state: \(json)") }
        func str(_ k: String) -> String? { o[k] as? String }
        var s = RecordState()
        s.redeemed = o["redeemed"] as? Bool ?? false
        s.foundIt = o["foundIt"] as? Bool
        s.filedTo = str("filedTo")
        s.redeemedOn = str("redeemedOn").map(date)
        s.spot = str("spot").flatMap(Spot.init(rawValue:))
        s.redeemAt = str("redeemAt")
        s.ownRip = o["ownRip"] as? Bool
        s.sentToDiscogs = str("sentToDiscogs").map(date)
        s.sentWhat = str("sentWhat")
        return s
    }

    // MARK: answers (what Swift says; shared by the tool that writes the fixtures and the tests that check them)

    static func detectionCase(notes: String?, formats: [Detector.Format]) -> [String: Any] {
        ["notes": opt(notes), "formats": formats.map(format), "expected": detection(Detector.detect(notes: notes, formats: formats))]
    }

    static func discogsNoteCase(spot: Spot?, redeem: String?) -> [String: Any] {
        ["spot": opt(spot?.rawValue), "redeem": opt(redeem), "expected": Correction.discogsNote(spot: spot, redeem: redeem)]
    }

    static func addressNoteCase(_ address: String) -> [String: Any] {
        ["address": address, "expected": Correction.addressNote(address)]
    }

    /// The `record` is only here because a correction carries release data; it plays no part in the marks.
    static func marksCase(indexSaid: Verdict, state: RecordState?, record: Record, on date: Date) -> [String: Any] {
        let s = state ?? RecordState()
        let kind = Marks.contributionKind(indexSaid, s)
        let contribution: String? = Marks.contribution(indexSaid, s).map {
            switch $0 { case .toAdd: return "toAdd"; case .sent: return "sent"; case .live: return "live" }
        }
        let isNews = Correction.isNews(s, indexSaid: indexSaid)
        return ["indexSaid": verdict(indexSaid), "state": opt(state.map { Self.state($0) }), "record": Self.record(record),
                "expected": ["verdict": verdict(Marks.apply(indexSaid, state)),
                             "contributionKind": opt(kind?.rawValue), "contribution": opt(contribution),
                             "discogsNote": Marks.discogsNote(indexSaid, s), "isNews": isNews,
                             "correction": isNews ? correction(Correction(record: record, state: s, indexSaid: indexSaid, on: date)) : NSNull()] as [String: Any]]
    }

    static func verdictCase(index: CodeIndex, record r: Record) -> [String: Any] {
        let hosts = r.mainLabel.map { index.labelRedeemHosts(labelID: $0.id, name: $0.name, limit: 2) } ?? []
        return ["record": record(r),
                "expected": ["verdict": verdict(index.verdict(for: r)),
                             "labelCoded": r.mainLabel.map { index.labelCoded(labelID: $0.id, name: $0.name) } ?? 0,
                             "redeemHosts": hosts.map { ["host": $0.host, "releases": $0.releases, "url": $0.url] as [String: Any] }] as [String: Any]]
    }

    // MARK: text

    /// Stable one-line text, for comparing two JSON values.
    static func canonical(_ json: Any) -> String {
        let d = try? JSONSerialization.data(withJSONObject: json, options: [.sortedKeys, .withoutEscapingSlashes, .fragmentsAllowed])
        return d.flatMap { String(data: $0, encoding: .utf8) } ?? "?"
    }

    /// The text written to a fixture file.
    static func pretty(_ json: Any) -> String {
        let d = try! JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes, .fragmentsAllowed])
        return String(data: d, encoding: .utf8)! + "\n"
    }
}
