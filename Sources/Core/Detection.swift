import Foundation

/// Where in the package a download code usually hides.
enum Spot: String, Codable, CaseIterable, Hashable {
    case card, sticker, innerSleeve, printed, obi, backCover, gatefold, booklet

    var title: String {
        switch self {
        case .card: return "A card or insert in the sleeve"
        case .sticker: return "A sticker on the shrink wrap"
        case .innerSleeve: return "On or in the inner sleeve"
        case .printed: return "Printed on the packaging"
        case .obi: return "On the obi strip"
        case .backCover: return "On the back cover"
        case .gatefold: return "Inside the gatefold"
        case .booklet: return "In the booklet or lyric sheet"
        }
    }

    var tip: String {
        switch self {
        case .card: return "Slide the record out and shake the sleeve gently. Cards love to hide behind the inner sleeve."
        case .sticker: return "Check the shrink wrap before it goes in the bin. If it's gone, the label can often help with proof of purchase."
        case .innerSleeve: return "Look on both sides of the inner sleeve, near the bottom edge."
        case .printed: return "Look for a small printed code or QR on the packaging."
        case .obi: return "The obi strip folds around the spine. Check its back."
        case .backCover: return "Scan the small print on the back cover."
        case .gatefold: return "Open the gatefold and check the inside panels."
        case .booklet: return "Flip through the booklet. Codes often sit on the last page."
        }
    }

    var symbol: String {
        switch self {
        case .card: return "rectangle.portrait.on.rectangle.portrait"
        case .sticker: return "seal"
        case .innerSleeve: return "square.stack"
        case .printed: return "qrcode"
        case .obi: return "rectangle.split.1x2"
        case .backCover: return "rectangle.portrait.arrowtriangle.2.inward"
        case .gatefold: return "book"
        case .booklet: return "book.pages"
        }
    }
}

/// What the notes or formats of one release say about a bundled download.
/// Redeem addresses the app opens and the index stores: web pages only. Anything else
/// (file:, javascript:, an app's own scheme) is refused, wherever the address came from.
enum WebAddress {
    static func url(_ text: String?) -> URL? {
        guard let t = text?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty,
              let u = URL(string: t), let scheme = u.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = u.host, !host.isEmpty else { return nil }
        return u
    }
}

struct Detection: Codable, Hashable {
    /// notes / format: read from Discogs. collector: a collector found one in their copy (a correction).
    enum Kind: String, Codable { case notes, format, collector }
    var kind: Kind
    /// The sentence that proves it, cleaned of Discogs markup.
    var snippet: String
    var spots: [Spot]
    var redeemURL: String?
    var expiry: String?
    var bandcamp: Bool

    /// true when the expiry date could be read and lies in the past.
    func isExpired(now: Date = Date(), calendar: Calendar = Detector.gregorian()) -> Bool {
        guard let expiry, let date = Detector.parseDate(expiry, calendar: calendar) else { return false }
        return date < now
    }
}

enum Detector {
    // MARK: patterns

    private static func re(_ s: String) -> NSRegularExpression {
        try! NSRegularExpression(pattern: s, options: [.caseInsensitive])
    }

    /// Phrases that clearly say a download came with the record.
    static let strong: [NSRegularExpression] = [
        #"download\s*-?\s*(code|card|coupon|voucher|insert|slip|key|ticket|token|flyer)s?\b"#,
        #"\b(digital|mp3|flac|wav|free|bonus|instant)\s+(album\s+)?downloads?\b"#,
        #"\binclud(es|ed|ing)\s+(an?\s+|the\s+)?(free\s+|instant\s+)?(digital|download|mp3|flac)"#,
        #"\b(comes?|came|shipped|packaged|supplied|sold)\s+with\s+(an?\s+|the\s+)?(free\s+|instant\s+)?(digital|download|mp3|flac)"#,
        #"\bdownloads?\s+(of|for)\s+(the\s+)?(full\s+|whole\s+|entire\s+)?(album|record|lp|release|tracks|music|songs)"#,
        #"\bbandcamp\s+(download\s+)?(code|card|voucher)"#,
        #"\b(codes?|cards?|vouchers?)\s+(can|could|must|may)?\s*(be\s+)?redeem"#,
        #"\bredeem(able)?\s+(at|on|via|online)\b"#,
        #"\bdigital\s+(copy|version|album|files?|edition)\s+(included|of\s+the\s+album)"#,
        #"\b(mp3|digital|wav|flac)\s*-?\s*(code|coupon|card|voucher)s?\b"#,
        #"downloadcode|downloadkarte|download-?gutschein|gutschein\s*-?code"#,
        #"code\s+(de\s+)?t[ée]l[ée]chargement|carte\s+(de\s+)?t[ée]l[ée]chargement|t[ée]l[ée]chargement\s+(gratuit|inclus|offert|num[ée]rique)"#,
        #"c[oó]digo\s+(de\s+)?descarga|codice\s+(di\s+|per\s+(il\s+)?)?download"#,
        #"ダウンロード\s*[・･]?\s*(コード|カード|クーポン|券)"#,
        #"downloadkaart|downloadcode"#,
    ].map(re)

    /// A strong phrase is cancelled when the same sentence says the download is missing.
    static let negative = re(#"\b(no|not|without|missing|lacks?|lacking|doesn'?t|does\s+not|don'?t|never)\b[^.;]{0,40}(download|digital|code|card|coupon|voucher)|(download|code|card|coupon|voucher)[^.;]{0,40}(not\s+included|missing|not\s+present|absent|removed)"#)

    /// "Also available as a free download from the website" is distribution elsewhere, not a code in the sleeve…
    static let elsewhere = re(#"\bavailable\b|\breleased\s+(digitally|as\s+(an?\s+)?(free\s+)?download)|\bsold\s+(separately|digitally)|\b(itunes|beatport|spotify|soundcloud|dropbox|juno\s*download|stream(ing)?)\b|\bfrom\s+(the\s+|their\s+|his\s+|her\s+)?[\w/ ]{0,30}(website|web\s*site|site|blog|webshop)\b|\bpromo(tional)?\s+download|\bdownload\s+(only|promo|release)\b|\bdigital\s+(only|release)\b"#)
    /// …unless the sentence also speaks of something physical you get with the record.
    static let bundled = re(#"\b(code|card|coupon|voucher|insert|slip|sticker|redeem\w*|includ\w*|comes?\s+with|came\s+with|packaged|supplied)\b|コード|カード"#)

    /// The places a code can be. Each needs the sentence to tie the code to the place, not just list packaging.
    static let places: [(Spot, String)] = [
        (.sticker, #"(?:hype\s+)?sticker|shrink\s*-?wrap|\bshrink\b"#),
        (.innerSleeve, #"inner\s*-?sleeve|innersleeve|dust\s*sleeve"#),
        (.obi, #"\bobi\b|帯"#),
        (.gatefold, #"gatefold"#),
        (.booklet, #"booklet|lyric\s*(?:sheet|insert)|insert"#),
        (.backCover, #"back\s*(?:cover|sleeve)|rear\s+(?:cover|sleeve)"#),
    ]
    static let codeWord = #"(?:(?:free\s+|digital\s+|mp3\s+|bandcamp\s+)*download(?:\s*-?\s*(?:code|card|coupon|voucher))?s?|codes?)"#
    static let spotPatterns: [(Spot, NSRegularExpression)] = [
        // A card in its own right: "download card", "download code coupon", "insert with download code".
        (.card, re(#"(?:download|mp3|digital|code)\s*(?:code\s*)?(?:card|coupon|voucher|slip|ticket|flyer)s?\b|(?:card|coupon|voucher|slip|flyer)s?\s+(?:with|for|containing)\s+(?:an?\s+)?"# + codeWord + #"|ダウンロード\s*(?:カード|クーポン|券)"#)),
    ] + places.flatMap { spot, place in [
        // "booklet with download code", "sticker containing a code", "Sticker: includes free download code"
        (spot, re("(?:" + place + ")" + #"\s*(?::\s*includes?|with|containing|contains|incl\.?|including|has|featuring|carrying)\s+(?:an?\s+|the\s+)?"# + codeWord)),
        // "download code on the inner sleeve", "code printed inside the gatefold"
        (spot, re(codeWord + #"\s+(?:is\s+|are\s+)?(?:printed\s+|located\s+|found\s+|stuck\s+|included\s+)?(?:on|in|inside|within|under)\s+(?:the\s+)?(?:back\s+of\s+the\s+|reverse\s+of\s+the\s+)?"# + "(?:" + place + ")")),
    ] } + [
        (.printed, re(codeWord + #"\s+(?:is\s+)?printed\b|\bqr\s*-?code"#)),
    ]

    static let urlPattern = re(#"\[url=([^\]]+)\]|https?://[^\s\]\)\"'<>]+|\bwww\.[^\s\]\)\"'<>]+|\b[a-z0-9-]+\.bandcamp\.com[^\s\]\)\"'<>]*"#)
    static let goodURL = re(#"download|redeem|yum|code|digital|voucher|coupon|bandcamp"#)
    /// Date in group 1. Either "valid/expires … <date>" or "until/before <date>".
    static let expiryPattern = re(#"(?:\b(?:valid|expires?|expiry|expiration|redeemable|usable|good)\b[^.\d]{0,14}?|\b(?:until|till|before|thru|through)\s+)((?:\d{1,2}(?:st|nd|rd|th)?\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?\d{4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}\b)"#)

    // MARK: detect

    struct Format: Codable, Hashable {
        var name: String
        var qty: String?
        var text: String?
        var descriptions: [String]?
    }

    /// Returns a detection when the notes or formats say a download came with the record.
    static func detect(notes rawNotes: String?, formats: [Format]) -> Detection? {
        let raw = rawNotes ?? ""
        let clean = Markup.clean(raw)
        let sentences = Markup.sentences(clean)

        var hitIndex: Int?
        for (i, s) in sentences.enumerated() {
            let r = NSRange(s.startIndex..., in: s)
            if strong.contains(where: { $0.firstMatch(in: s, range: r) != nil }),
               negative.firstMatch(in: s, range: r) == nil,
               elsewhere.firstMatch(in: s, range: r) == nil || bundled.firstMatch(in: s, range: r) != nil {
                hitIndex = i
                break
            }
        }

        let lowerAll = clean.lowercased()
        let bandcamp = lowerAll.contains("bandcamp")

        if let i = hitIndex {
            // Spots only from the sentence that mentions the code, and only where it ties the code to a place.
            let spots = findSpots(in: sentences[i])
            return Detection(kind: .notes, snippet: trim(sentences[i]), spots: spots,
                             redeemURL: redeemURL(raw: raw, bandcamp: bandcamp),
                             expiry: expiry(in: clean), bandcamp: bandcamp)
        }

        // Format evidence: a digital "File" entry next to the vinyl, or format text that mentions a download.
        if let file = formats.first(where: { $0.name == "File" }) {
            let kinds = (file.descriptions ?? []).filter { !$0.isEmpty }.joined(separator: ", ")
            let snippet = "Discogs lists digital files with this release" + (kinds.isEmpty ? "." : " (\(kinds)).")
            return Detection(kind: .format, snippet: snippet, spots: [], redeemURL: redeemURL(raw: raw, bandcamp: bandcamp),
                             expiry: expiry(in: clean), bandcamp: bandcamp)
        }
        for f in formats {
            let t = (f.text ?? "")
            let r = NSRange(t.startIndex..., in: t)
            if !t.isEmpty, strong.contains(where: { $0.firstMatch(in: t, range: r) != nil })
                || t.range(of: #"\b(download|mp3|digital)\b"#, options: [.regularExpression, .caseInsensitive]) != nil {
                return Detection(kind: .format, snippet: "Format note on Discogs: “\(t)”", spots: findSpots(in: t),
                                 redeemURL: redeemURL(raw: raw, bandcamp: bandcamp), expiry: expiry(in: clean), bandcamp: bandcamp)
            }
        }
        return nil
    }

    static func findSpots(in s: String) -> [Spot] {
        let r = NSRange(s.startIndex..., in: s)
        var out: [Spot] = []
        for (spot, pattern) in spotPatterns where !out.contains(spot) && pattern.firstMatch(in: s, range: r) != nil { out.append(spot) }
        if out.count > 1 { out.removeAll { $0 == .printed } }   // "printed" only when nothing more specific
        return out
    }

    static func redeemURL(raw: String, bandcamp: Bool) -> String? {
        let r = NSRange(raw.startIndex..., in: raw)
        var urls: [String] = []
        for m in urlPattern.matches(in: raw, range: r) {
            let groupRange = m.range(at: 1)
            let s: String
            if groupRange.location != NSNotFound, let gr = Range(groupRange, in: raw) {
                s = String(raw[gr])
            } else if let mr = Range(m.range, in: raw) {
                s = String(raw[mr])
            } else { continue }
            var u = s.trimmingCharacters(in: CharacterSet(charactersIn: ".,;:!?)]"))
            if !u.lowercased().hasPrefix("http") { u = "https://" + u }
            if URL(string: u)?.host != nil, !u.contains("discogs.com") { urls.append(u) }
        }
        if let good = urls.first(where: { goodURL.firstMatch(in: $0, range: NSRange($0.startIndex..., in: $0)) != nil }) {
            return good
        }
        if bandcamp { return "https://bandcamp.com/yum" }
        return nil
    }

    static func expiry(in clean: String) -> String? {
        let r = NSRange(clean.startIndex..., in: clean)
        guard let m = expiryPattern.firstMatch(in: clean, range: r), let gr = Range(m.range(at: 1), in: clean) else { return nil }
        let value = String(clean[gr])
        // A bare year after "valid" is only an expiry when it looks like one (not "valid 2 LP set").
        if value.count == 4, Int(value).map({ $0 < 1990 || $0 > 2100 }) ?? true { return nil }
        return value
    }

    private static let monthNames = ["january", "february", "march", "april", "may", "june",
                                     "july", "august", "september", "october", "november", "december"]

    /// "Dec", "December", "Sept" → 12, 12, 9. A word must be the start of a month name, at least three letters.
    static func month(_ word: String) -> Int? {
        let w = word.lowercased()
        guard w.count >= 3 else { return nil }
        if w == "sept" { return 9 }
        return monthNames.firstIndex { $0.hasPrefix(w) }.map { $0 + 1 }
    }

    /// A "valid until" date from release notes, as local midnight. Strict patterns only, no lenient parsing:
    /// - numbers are day first with one separator throughout (31/12/2020, 8.12.26, 8-12-26); a two-digit year is 20xx.
    ///   Month first (12/31/20) only when day first is impossible; anything ambiguous stays day first
    /// - ISO (2026-12-08), worded (31 December 2026, Dec 31 2026)
    /// - a month or a year alone means the end of it, so the first day after (December 2026 → 1 Jan 2027)
    /// Impossible dates (31.2.2026) and years before 1990 (no download codes then) are nil, and nil is never expired.
    /// The calendar dates in release notes are written in: Gregorian, in this Mac's time zone, whatever the Region setting says.
    static func gregorian(in timeZone: TimeZone = .current) -> Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = timeZone
        return c
    }

    static func parseDate(_ s: String, calendar given: Calendar = Detector.gregorian()) -> Date? {
        // Only the time zone is taken from the caller: a Buddhist or Japanese Region calendar would read 2026 as another year.
        let calendar = gregorian(in: given.timeZone)
        let t = s.replacingOccurrences(of: #"(\d)(st|nd|rd|th)\b"#, with: "$1", options: .regularExpression)
            .replacingOccurrences(of: #"([A-Za-z])\."#, with: "$1", options: .regularExpression)
            .replacingOccurrences(of: ",", with: " ")
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        func groups(_ pattern: String) -> [String]? {
            guard let re = try? NSRegularExpression(pattern: "^" + pattern + "$"),
                  let m = re.firstMatch(in: t, range: NSRange(t.startIndex..., in: t)) else { return nil }
            return (1..<m.numberOfRanges).map { Range(m.range(at: $0), in: t).map { String(t[$0]) } ?? "" }
        }
        func n(_ s: String) -> Int { Int(s) ?? 0 }
        func date(_ y: Int, _ m: Int, _ d: Int) -> Date? {
            guard y >= 1990, (1...12).contains(m), (1...31).contains(d),
                  let out = calendar.date(from: DateComponents(year: y, month: m, day: d)) else { return nil }
            let c = calendar.dateComponents([.year, .month, .day], from: out)
            return c.year == y && c.month == m && c.day == d ? out : nil   // no 31 February
        }
        func firstDayAfter(year y: Int, month m: Int?) -> Date? {
            date(y, m ?? 1, 1).flatMap { calendar.date(byAdding: m == nil ? .year : .month, value: 1, to: $0) }
        }

        if let g = groups(#"(\d{1,2}) ([A-Za-z]+) (\d{4})"#), let m = month(g[1]) { return date(n(g[2]), m, n(g[0])) }
        if let g = groups(#"([A-Za-z]+) (\d{1,2}) (\d{4})"#), let m = month(g[0]) { return date(n(g[2]), m, n(g[1])) }
        if let g = groups(#"([A-Za-z]+) (\d{4})"#), let m = month(g[0]) { return firstDayAfter(year: n(g[1]), month: m) }
        if let g = groups(#"(\d{4})-(\d{1,2})-(\d{1,2})"#) { return date(n(g[0]), n(g[1]), n(g[2])) }
        if let g = groups(#"(\d{1,2})([./-])(\d{1,2})\2(\d{2}|\d{4})"#) {
            let y = g[3].count == 2 ? 2000 + n(g[3]) : n(g[3])
            let first = n(g[0]), middle = n(g[2])
            // Month first (12/31/20) only when day first can't be: the middle number is no month, the first one is.
            if middle > 12, (1...12).contains(first) { return date(y, first, middle) }
            return date(y, middle, first)
        }
        if let g = groups(#"(\d{4})"#) { return firstDayAfter(year: n(g[0]), month: nil) }
        return nil
    }

    static func trim(_ s: String, max: Int = 240) -> String {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.count <= max ? t : String(t.prefix(max - 1)) + "…"
    }
}

/// Discogs notes use a small markup ([url=…]text[/url], [a=Artist], [l=Label], [r=123]).
enum Markup {
    static func clean(_ s: String) -> String {
        var t = s.replacingOccurrences(of: "\r", with: "")
        let rules: [(String, String)] = [
            (#"\[url=[^\]]*\]([^\[]*)\[/url\]"#, "$1"),
            (#"\[(a|l|m|r|g|t)=([^\]]+)\]"#, "$2"),
            (#"\[(a|l|m|r)(\d+)\]"#, ""),
            (#"\[/?[bius]\]"#, ""),
        ]
        for (p, r) in rules { t = t.replacingOccurrences(of: p, with: r, options: .regularExpression) }
        return t
    }

    static func sentences(_ s: String) -> [String] {
        var out: [String] = []
        for line in s.components(separatedBy: "\n") {
            let parts = line.replacingOccurrences(of: #"([.!?。])\s+(?=[A-Z0-9"“(\[])"#, with: "$1\u{1F}", options: .regularExpression)
                .components(separatedBy: "\u{1F}")
            for p in parts {
                let t = p.trimmingCharacters(in: .whitespaces)
                if !t.isEmpty { out.append(t) }
            }
        }
        return out
    }
}
