import Foundation

enum AppInfo {
    /// The one place the repository address lives on the Mac side.
    static let repoURLString = "https://github.com/unsleeved/unsleeved"
    /// Set from MARKETING_VERSION in project.yml. Command-line tools and tests have no app bundle, so they fall back.
    static let version: String = (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "0.1.0"
    static let repo = URL(string: repoURLString)!
    static let userAgent = "Unsleeved/\(version) +\(repoURLString)"
    static let indexURL = URL(string: "\(repoURLString)/releases/latest/download/codes.sqlite")!
    static let discogsHome = URL(string: "https://www.discogs.com")!
    static let tokenPage = URL(string: "https://www.discogs.com/settings/developers")!
    static let exportPage = URL(string: "https://www.discogs.com/users/export")!
    static let discogsNotice = "This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC."
}

/// Talks to the Discogs API with the user's personal access token. 60 requests a minute, so it paces itself.
actor DiscogsClient {
    typealias Sleeper = @Sendable (TimeInterval) async throws -> Void
    /// How often a 429 is waited out before we give up and say so.
    static let maxRateLimitRetries = 3

    let token: String
    private let session: URLSession
    private let spacing: TimeInterval
    private let sleep: Sleeper
    private let onWait: (@Sendable (Int) -> Void)?
    private var lastRequest = Date.distantPast

    /// `onWait` hears how many seconds we pause for Discogs' rate limit, so the screen can say so.
    init(token: String, session: URLSession = .shared, spacing: TimeInterval = 1.05,
         sleep: @escaping Sleeper = { try await Task.sleep(nanoseconds: UInt64($0 * 1_000_000_000)) },
         onWait: (@Sendable (Int) -> Void)? = nil) {
        self.token = token
        self.session = session
        self.spacing = spacing
        self.sleep = sleep
        self.onWait = onWait
    }

    /// A Discogs answer other than 2xx. The body is kept for debugging only and never shown to people.
    struct APIError: LocalizedError {
        let status: Int
        let body: String
        var errorDescription: String? {
            switch status {
            case 401, 403: return "Discogs didn't accept that token. Make a new one in your Discogs developer settings and connect again."
            case 404: return "Discogs couldn't find that collection. Read it again, and if it keeps happening, make a new token."
            case 429: return "Discogs is busy with too many requests from us. Wait a minute, then read the collection again."
            case 500...599: return "Discogs isn't answering right now. Try again in a few minutes."
            default: return "Discogs answered with an error (\(status)). Try again in a little while."
            }
        }
    }

    private func get(_ path: String, attempt: Int = 0) async throws -> Data {
        let wait = spacing - Date().timeIntervalSince(lastRequest)
        if wait > 0 { try await sleep(wait) }
        lastRequest = Date()
        guard let url = URL(string: "https://api.discogs.com" + path) else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.setValue(AppInfo.userAgent, forHTTPHeaderField: "User-Agent")
        req.setValue("Discogs token=\(token)", forHTTPHeaderField: "Authorization")
        let (data, resp) = try await session.data(for: req)
        guard let http = resp as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        if http.statusCode == 429 {
            guard attempt < Self.maxRateLimitRetries else { throw APIError(status: 429, body: "") }
            onWait?(60)
            try await sleep(60)
            return try await get(path, attempt: attempt + 1)
        }
        if let left = http.value(forHTTPHeaderField: "X-Discogs-Ratelimit-Remaining").flatMap(Int.init), left <= 2 {
            onWait?(30)
            try await sleep(30)   // let the 60-second window recover
        }
        guard (200..<300).contains(http.statusCode) else {
            throw APIError(status: http.statusCode, body: String(data: data, encoding: .utf8) ?? "")
        }
        return data
    }

    func username() async throws -> String {
        struct Identity: Decodable { let username: String }
        return try JSONDecoder().decode(Identity.self, from: try await get("/oauth/identity")).username
    }

    /// The whole collection, 100 records a call. `progress` gets (loaded, total).
    func collection(user: String, progress: @Sendable (Int, Int) -> Void) async throws -> [Record] {
        struct Page: Decodable {
            struct Pagination: Decodable { let pages: Int; let items: Int }
            struct Item: Decodable {
                let id: Int
                let date_added: String?
                let basic_information: Info
            }
            struct Info: Decodable {
                let id: Int
                let master_id: Int?
                let title: String
                let year: Int?
                let cover_image: String?
                let artists: [Artist]?
                let labels: [Lbl]?
                let formats: [Fmt]?
            }
            struct Artist: Decodable { let name: String }
            struct Lbl: Decodable { let id: Int?; let name: String; let catno: String? }
            struct Fmt: Decodable { let name: String; let qty: String?; let text: String?; let descriptions: [String]? }
            let pagination: Pagination
            let releases: [Item]
        }
        var out: [Record] = []
        var page = 1, pages = 1
        let user = user.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? user
        repeat {
            let data = try await get("/users/\(user)/collection/folders/0/releases?per_page=100&page=\(page)&sort=added&sort_order=desc")
            let p = try JSONDecoder().decode(Page.self, from: data)
            pages = p.pagination.pages
            for item in p.releases {
                let b = item.basic_information
                let fmts = (b.formats ?? []).map { Detector.Format(name: $0.name, qty: $0.qty, text: $0.text, descriptions: $0.descriptions) }
                out.append(Record(
                    id: b.id, masterID: (b.master_id ?? 0) > 0 ? b.master_id : nil, title: b.title,
                    artist: Detector.joinArtists((b.artists ?? []).map { Detector.cleanArtist($0.name) }),
                    year: (b.year ?? 0) > 0 ? b.year : nil,
                    labels: (b.labels ?? []).map { Record.Label(id: $0.id, name: $0.name, catno: $0.catno) },
                    formats: fmts,
                    formatSummary: fmts.map { ([$0.name] + ($0.descriptions ?? [])).joined(separator: ", ") }.joined(separator: " + "),
                    coverURL: b.cover_image, dateAdded: item.date_added))
            }
            progress(out.count, p.pagination.items)
            page += 1
        } while page <= pages
        return out
    }

    /// Live check for one release, for records newer than the index.
    func release(_ id: Int) async throws -> (notes: String?, formats: [Detector.Format]) {
        struct Rel: Decodable {
            let notes: String?
            let formats: [Fmt]?
            struct Fmt: Decodable { let name: String; let qty: String?; let text: String?; let descriptions: [String]? }
        }
        let r = try JSONDecoder().decode(Rel.self, from: try await get("/releases/\(id)"))
        return (r.notes, (r.formats ?? []).map { .init(name: $0.name, qty: $0.qty, text: $0.text, descriptions: $0.descriptions) })
    }

    func fetchImage(_ url: String) async throws -> Data {
        guard let u = URL(string: url) else { throw URLError(.badURL) }
        var req = URLRequest(url: u)
        req.setValue(AppInfo.userAgent, forHTTPHeaderField: "User-Agent")
        let (data, resp) = try await session.data(for: req)
        guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw URLError(.badServerResponse) }
        return data
    }
}

/// Reads the CSV that Discogs gives you under Collection → Export. No token needed, no covers either.
enum CollectionCSV {
    enum ImportError: LocalizedError {
        case unreadable, notAnExport, empty
        var errorDescription: String? {
            switch self {
            case .unreadable: return "We couldn't read that file. Export your collection from Discogs again and pick the CSV."
            case .notAnExport: return "That doesn't look like a Discogs collection export. It has no release_id column."
            case .empty: return "That export has no records in it."
            }
        }
    }

    /// Reads an export from disk and says plainly what's wrong with it, if anything.
    static func read(_ url: URL) throws -> [Record] {
        guard let data = try? Data(contentsOf: url),
              let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) else { throw ImportError.unreadable }
        guard let header = parseRows(text).first,
              header.contains(where: { $0.trimmingCharacters(in: .whitespaces).lowercased() == "release_id" }) else { throw ImportError.notAnExport }
        let recs = parse(text)
        guard !recs.isEmpty else { throw ImportError.empty }
        return recs
    }

    static func parse(_ text: String) -> [Record] {
        let rows = parseRows(text)
        guard let header = rows.first else { return [] }
        func col(_ name: String) -> Int? { header.firstIndex { $0.trimmingCharacters(in: .whitespaces).lowercased() == name.lowercased() } }
        guard let idCol = col("release_id") else { return [] }
        let artist = col("Artist"), title = col("Title"), label = col("Label"), format = col("Format"),
            released = col("Released"), catno = col("Catalog#"), added = col("Date Added")
        return rows.dropFirst().compactMap { row in
            func v(_ i: Int?) -> String { i.flatMap { $0 < row.count ? row[$0] : nil } ?? "" }
            guard let id = Int(v(idCol)) else { return nil }
            let labelName = v(label).components(separatedBy: ", ").first ?? ""
            let fmt = v(format)
            return Record(id: id, masterID: nil, title: v(title), artist: Detector.cleanArtist(v(artist)),
                          year: Int(v(released).prefix(4)).flatMap { $0 > 0 ? $0 : nil },
                          labels: labelName.isEmpty ? [] : [.init(id: nil, name: labelName, catno: v(catno))],
                          formats: fmt.isEmpty ? [] : [.init(name: fmt.contains("Vinyl") || fmt.contains("LP") ? "Vinyl" : fmt, qty: nil, text: nil, descriptions: nil)],
                          formatSummary: fmt, coverURL: nil, dateAdded: v(added))
        }
    }

    /// RFC 4180-ish CSV parsing: quotes, doubled quotes, newlines inside quotes.
    static func parseRows(_ text: String) -> [[String]] {
        var rows: [[String]] = [], row: [String] = [], field = "", inQuotes = false
        var it = Array(text).makeIterator()
        var pending: Character? = nil
        while let c = pending ?? it.next() {
            pending = nil
            if inQuotes {
                if c == "\"" {
                    if let n = it.next() { if n == "\"" { field.append("\"") } else { inQuotes = false; pending = n } } else { inQuotes = false }
                } else { field.append(c) }
            } else {
                switch c {
                case "\"": inQuotes = true
                case ",": row.append(field); field = ""
                case "\n", "\r\n": row.append(field); field = ""; rows.append(row); row = []
                case "\r": break
                default: field.append(c)
                }
            }
        }
        if !field.isEmpty || !row.isEmpty { row.append(field); rows.append(row) }
        return rows.filter { !($0.count == 1 && $0[0].isEmpty) }
    }
}
