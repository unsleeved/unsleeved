import Foundation

/// What the collector's own marks do to what the index said. Pure rules, no state: the same answers
/// feed the app and the shared fixtures that the web port has to reproduce.
enum Marks {
    /// The verdict after the collector's marks. The collector's own copy beats the index:
    /// a found code is confirmed, "no code in mine" is no sign.
    static func apply(_ indexSaid: Verdict, _ s: RecordState?) -> Verdict {
        guard let s else { return indexSaid }
        var v = indexSaid
        switch s.foundIt {
        case true?: if !v.isConfirmed { v = .confirmed(Correction.detection(from: s)) }
        case false?: v = .noSign
        case nil: break
        }
        // The address off the collector's card fills in what the notes left out.
        if s.foundIt != false, let u = s.address, case .confirmed(var d) = v, d.redeemURL == nil {
            d.redeemURL = u
            d.bandcamp = u.localizedCaseInsensitiveContains("bandcamp")
            v = .confirmed(d)
        }
        return v
    }

    /// A code the collector found that Discogs itself doesn't mention (our own collector reports included).
    static func missedByDiscogs(_ indexSaid: Verdict, _ s: RecordState) -> Bool {
        guard s.foundIt == true else { return false }
        if let d = indexSaid.detection { return d.kind == .collector || s.sentToDiscogs != nil }
        return true
    }

    /// Discogs knows this pressing has a code but not where it redeems, and the collector typed the address.
    static func addressMissing(_ indexSaid: Verdict, _ s: RecordState) -> Bool {
        guard s.foundIt != false, s.address != nil, let d = indexSaid.detection else { return false }
        return d.kind != .collector && d.redeemURL == nil
    }

    static func contributionKind(_ indexSaid: Verdict, _ s: RecordState) -> ContributionKind? {
        if s.sentToDiscogs != nil { return ContributionKind(rawValue: s.sentWhat ?? "code") ?? .code }
        if missedByDiscogs(indexSaid, s) { return .code }
        return addressMissing(indexSaid, s) ? .address : nil
    }

    static func contribution(_ indexSaid: Verdict, _ s: RecordState) -> Contribution? {
        guard let kind = contributionKind(indexSaid, s) else { return nil }
        if let sent = s.sentToDiscogs {
            let d = indexSaid.detection
            let live = kind == .address ? (d?.kind != .collector && d?.redeemURL != nil) : (d != nil && d?.kind != .collector)
            return live ? .live : .sent(sent)
        }
        return .toAdd
    }

    static func discogsNote(_ indexSaid: Verdict, _ s: RecordState) -> String {
        if contributionKind(indexSaid, s) == .address, let u = s.address { return Correction.addressNote(u) }
        return Correction.discogsNote(spot: s.spot, redeem: s.address ?? indexSaid.detection?.redeemURL)
    }
}
