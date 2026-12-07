import Foundation

/// One record in the user's collection, from the Discogs API or a CSV export.
struct Record: Codable, Identifiable, Hashable {
    var id: Int                 // Discogs release id
    var masterID: Int?
    var title: String
    var artist: String
    var year: Int?
    var labels: [Label]
    var formats: [Detector.Format]
    var formatSummary: String
    var coverURL: String?
    var dateAdded: String?

    struct Label: Codable, Hashable {
        var id: Int?
        var name: String
        var catno: String?
    }

    var discogsURL: URL { URL(string: "https://www.discogs.com/release/\(id)")! }
    var isVinyl: Bool { formats.isEmpty || formats.contains { $0.name == "Vinyl" } || formatSummary.localizedCaseInsensitiveContains("vinyl") || formatSummary.contains("LP") }
    var mainLabel: Label? { labels.first }
    var subtitle: String {
        [mainLabel.map { Detector.cleanLabel($0.name) }, year.map(String.init)].compactMap { $0 }.joined(separator: " · ")
    }
}

extension Detector {
    /// "Topshelf Records (2)" → "Topshelf Records"
    static func cleanLabel(_ s: String) -> String {
        s.replacingOccurrences(of: #"\s*\(\d+\)$"#, with: "", options: .regularExpression)
    }
    static func cleanArtist(_ s: String) -> String { cleanLabel(s).replacingOccurrences(of: "*", with: "") }
    /// "Masayoshi Takanaka & Masayoshi Takanaka" → "Masayoshi Takanaka": Discogs lists an artist once per role.
    static func joinArtists(_ names: [String]) -> String {
        var seen = Set<String>()
        return names.filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }.joined(separator: " & ")
    }
}

/// The app's answer for one record.
enum Verdict: Hashable {
    case confirmed(Detection)
    case likely(reason: String)
    case noSign
    case unknown(reason: String)   // newer than the index and not checked live yet

    var rank: Int {
        switch self { case .confirmed: return 0; case .likely: return 1; case .unknown: return 2; case .noSign: return 3 }
    }
    var isConfirmed: Bool { if case .confirmed = self { return true }; return false }
    var isLikely: Bool { if case .likely = self { return true }; return false }
    var detection: Detection? { if case .confirmed(let d) = self { return d }; return nil }

    var label: String {
        switch self {
        case .confirmed: return "Code confirmed"
        case .likely: return "Code likely"
        case .noSign: return "No sign of a code"
        case .unknown: return "Not checked yet"
        }
    }
}

/// What the user did with a record, kept on this Mac only.
struct RecordState: Codable, Hashable {
    var redeemed: Bool = false     // in the library: a redeemed code or an own rip
    var foundIt: Bool? = nil       // true: found the code, false: no code in my copy
    var filedTo: String? = nil     // folder the audio was filed into
    var redeemedOn: Date? = nil
    var spot: Spot? = nil          // where the collector found the code
    var redeemAt: String? = nil    // the address on their card
    var ownRip: Bool? = nil        // digitised by the collector, not from a code
    var sentToDiscogs: Date? = nil // the collector opened the Discogs edit page with our note line
    var sentWhat: String? = nil    // "code" or "address": what that note line added

    /// The address the collector typed, if any.
    var address: String? { redeemAt.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 } }
}

/// What a contribution adds to Discogs: a code it never mentioned, or the address for one it did.
enum ContributionKind: String { case code, address }

/// Where one collector's fix stands on its way into everyone's index.
enum Contribution: Equatable {
    case toAdd        // found a code Discogs doesn't mention, not sent yet
    case sent(Date)   // added to Discogs, waiting for the next monthly index
    case live         // the index now reads it from Discogs

    var label: String {
        switch self {
        case .toAdd: return "Not on Discogs yet"
        case .sent: return "Goes live with next month’s index"
        case .live: return "Live for everyone"
        }
    }
}

/// One collector's correction to the index, shared as a line of JSON. Release data only, never who sent it.
struct Correction: Codable, Hashable {
    var release_id: Int
    var master_id: Int?
    var label_id: Int?
    var label: String?
    var year: Int?
    var artist: String
    var title: String
    var has_code: Bool
    var spot: String?
    var redeem: String?
    var index_said: String
    var reported_on: String

    init(record r: Record, state s: RecordState, indexSaid: Verdict, on date: Date = Date()) {
        release_id = r.id; master_id = r.masterID; label_id = r.mainLabel?.id; label = r.mainLabel?.name
        year = r.year; artist = r.artist; title = r.title
        has_code = s.foundIt == true || (s.foundIt == nil && indexSaid.isConfirmed && s.address != nil)
        spot = s.foundIt == true ? s.spot?.rawValue : nil
        redeem = has_code ? s.address : nil
        index_said = indexSaid.label
        reported_on = Self.day(date)
    }

    /// "2026-12-07": POSIX locale and the Gregorian calendar, so a Mac set to another calendar writes the same day.
    static func day(_ date: Date, timeZone: TimeZone = .current) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = timeZone
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }

    /// A mark is worth sharing when it tells the index something new.
    static func isNews(_ s: RecordState, indexSaid v: Verdict) -> Bool {
        let addressNews = s.address != nil && v.detection != nil && v.detection?.redeemURL == nil
        switch s.foundIt {
        case true?: return !v.isConfirmed || addressNews
        case false?: return v.isConfirmed || v.isLikely
        case nil: return addressNews
        }
    }

    /// The line for a release Discogs already knows has a code, adding where it redeems.
    static func addressNote(_ url: String) -> String { "Redeem the download code at \(url)." }

    /// A line for the release notes on Discogs, written so the next index reads it back with the same spot.
    static func discogsNote(spot: Spot?, redeem: String?) -> String {
        let first: String
        switch spot {
        case .card?: first = "Includes a download card."
        case .booklet?: first = "Includes booklet with download code."
        case .sticker?: first = "Download code printed on the sticker."
        case .innerSleeve?: first = "Download code printed on the inner sleeve."
        case .obi?: first = "Download code printed on the obi."
        case .backCover?: first = "Download code printed on the back cover."
        case .gatefold?: first = "Download code printed inside the gatefold."
        case .printed?: first = "Download code printed on the packaging."
        case nil: first = "Includes a download code."
        }
        guard let r = redeem?.trimmingCharacters(in: .whitespaces), !r.isEmpty else { return first }
        return first + " Redeem at " + r + "."
    }

    var discogsNote: String { Self.discogsNote(spot: spot.flatMap(Spot.init(rawValue:)), redeem: redeem) }

    /// The collector's word as a detection, for records the index had no proof for.
    static func detection(from s: RecordState) -> Detection {
        let url = s.redeemAt.flatMap { $0.isEmpty ? nil : $0 }
        return Detection(kind: .collector, snippet: "You found a code in your copy.", spots: s.spot.map { [$0] } ?? [],
                         redeemURL: url, expiry: nil, bandcamp: url?.localizedCaseInsensitiveContains("bandcamp") ?? false)
    }
}
