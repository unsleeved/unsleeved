import AppKit
import Foundation
import Security
import SwiftUI

enum Filter: String, CaseIterable, Identifiable {
    case confirmed = "Confirmed", likely = "Likely", redeemed = "Redeemed", all = "All"
    var id: String { rawValue }
}

@MainActor
final class AppModel: ObservableObject {
    enum Phase: Equatable { case welcome, loading, crate }

    @Published var phase: Phase = .welcome
    @Published var records: [Record] = []
    @Published var verdicts: [Int: Verdict] = [:]
    @Published var states: [Int: RecordState] = [:]
    @Published var filter: Filter = .confirmed
    @Published var search = ""
    @Published var selected: Record?
    @Published var loadingText = "Digging through your crates…"
    @Published var progress: Double = 0
    /// Something went wrong, said plainly. Shown as an alert.
    @Published var problem: Problem?
    @Published var showRoonGuide = false
    @Published var showTokenSheet = false
    @Published var celebrate: Int?   // record id that was just redeemed
    @Published var libraryFolder: URL
    @Published var source: String = ""    // "token:<user>" or "csv"
    @Published var covers: [Int: NSImage] = [:]
    /// When the collection was last read from the Discogs API. Nil for CSV imports.
    @Published private(set) var collectionReadAt: Date?
    /// A Discogs token is stored on this Mac. Without one the app never calls the Discogs API:
    /// Discogs refuses requests that aren't signed with a token. Asked of the store the first time it's needed,
    /// never while the model is made, so the test host and a fresh launch don't touch the Keychain early.
    var hasToken: Bool {
        if let tokenKnown { return tokenKnown }
        let known = tokens.load() != nil
        tokenKnown = known
        return known
    }
    private var tokenKnown: Bool?
    /// Discogs turned down the token during a live check (401 or 403). Checks stop quietly until you connect again.
    @Published private(set) var liveCheckRejected = false
    @Published private(set) var indexUpdating = false
    /// A read from Discogs is running. Only one at a time; Disconnect cancels it.
    @Published private(set) var reading = false
    /// Shown quietly above the crate when an old crate couldn't be refreshed on open.
    @Published private(set) var refreshNotice: RefreshNotice?

    enum RefreshNotice: Equatable {
        case couldNotRefresh   // offline or Discogs down: the crate as last read stays up
        case needsToken        // read with a token that's gone from the keychain or no longer works
    }

    /// Bumped by every new read, Disconnect and CSV import. A read only commits while its number is current.
    private var readGeneration = 0
    private var readTask: Task<Void, Never>?
    /// Bumped by Edit › Find; the crate's search field takes focus.
    @Published var searchFocusRequest = 0

    @Published private(set) var index: CodeIndex?
    let support: URL
    private let defaults: UserDefaults
    private let tokens: TokenStore
    private let useBundledIndex: Bool
    /// Network seams, swapped in tests.
    var session: URLSession = .shared
    var makeClient: (_ token: String, _ onWait: @escaping @Sendable (Int) -> Void) -> DiscogsClient = { DiscogsClient(token: $0, onWait: $1) }
    /// What time it is. Tests move it forward.
    var clock: () -> Date = { Date() }

    /// Discogs' API terms: data read through the API may not be shown when it is more than 6 hours old.
    static let freshFor: TimeInterval = 6 * 3600

    init(supportDir: URL? = nil, defaults: UserDefaults = .standard, tokens: TokenStore = .keychain, useBundledIndex: Bool = true) {
        let fm = FileManager.default
        let base = supportDir ?? fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            .map { $0.appendingPathComponent("Unsleeved", isDirectory: true) }
            ?? fm.temporaryDirectory.appendingPathComponent("Unsleeved", isDirectory: true)
        support = base
        self.defaults = defaults
        self.tokens = tokens
        self.useBundledIndex = useBundledIndex
        try? fm.createDirectory(at: base.appendingPathComponent("covers"), withIntermediateDirectories: true)
        let music = fm.urls(for: .musicDirectory, in: .userDomainMask).first ?? fm.homeDirectoryForCurrentUser.appendingPathComponent("Music")
        libraryFolder = defaults.url(forKey: "libraryFolder") ?? music.appendingPathComponent("Unsleeved", isDirectory: true)
        loadIndex()
        loadSaved()
    }

    // MARK: index

    var indexPath: URL { support.appendingPathComponent("codes.sqlite") }

    func loadIndex() {
        var candidates = [indexPath]
        if useBundledIndex, let bundled = Bundle.main.url(forResource: "codes", withExtension: "sqlite") { candidates.append(bundled) }
        for url in candidates where FileManager.default.fileExists(atPath: url.path) {
            if let i = try? CodeIndex(path: url.path) { index = i; return }
        }
    }

    var indexDumpName: String { index?.dumpName ?? "latest" }

    var indexSummary: String {
        guard let index else { return "No code index yet" }
        return "\(index.dumpName) index"
    }

    /// Downloads this month's index. A failed or broken download never replaces the index we have.
    func updateIndex() async {
        guard !indexUpdating else { return }
        indexUpdating = true
        defer { indexUpdating = false }
        let fm = FileManager.default
        do {
            var req = URLRequest(url: AppInfo.indexURL)
            req.setValue(AppInfo.userAgent, forHTTPHeaderField: "User-Agent")
            let (tmp, resp) = try await session.download(for: req)
            defer { try? fm.removeItem(at: tmp) }
            let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            guard status == 200 else { throw status == 404 ? IndexDownloadError.notPublished : IndexDownloadError.server(status) }
            // Into the support folder first, so the swap below never crosses volumes.
            try fm.createDirectory(at: support, withIntermediateDirectories: true)
            let staged = support.appendingPathComponent("codes.download.sqlite")
            defer { try? fm.removeItem(at: staged) }
            try? fm.removeItem(at: staged)
            try fm.moveItem(at: tmp, to: staged)
            guard (try? CodeIndex(path: staged.path)) != nil else { throw IndexDownloadError.broken }
            if fm.fileExists(atPath: indexPath.path) {
                _ = try fm.replaceItemAt(indexPath, withItemAt: staged)
            } else {
                try fm.moveItem(at: staged, to: indexPath)
            }
            loadIndex()
            dropCoveredLive()
            recompute()
        } catch {
            problem = Problem(error, while: .indexDownload)
        }
    }

    // MARK: saved state

    private var collectionFile: URL { support.appendingPathComponent("collection.json") }
    private var stateFile: URL { support.appendingPathComponent("state.json") }

    private func loadSaved() {
        if let d = try? Data(contentsOf: stateFile), let s = try? JSONDecoder().decode([Int: RecordState].self, from: d) { states = s }
        if let d = try? Data(contentsOf: collectionFile), let r = try? JSONDecoder().decode([Record].self, from: d), !r.isEmpty {
            records = r.map { var x = $0; x.artist = Detector.joinArtists(x.artist.components(separatedBy: " & ")); return x }
            source = defaults.string(forKey: "source") ?? ""
            collectionReadAt = defaults.object(forKey: "collectionReadAt") as? Date
            recompute()
            loadCachedCovers()
            phase = .crate
        }
    }

    func saveState() {
        try? JSONEncoder().encode(states).write(to: stateFile, options: .atomic)
    }

    private func saveCollection() {
        try? JSONEncoder().encode(records).write(to: collectionFile, options: .atomic)
        defaults.set(source, forKey: "source")
        defaults.set(collectionReadAt, forKey: "collectionReadAt")
    }

    // MARK: freshness

    /// A collection read from the API more than 6 hours ago is read again. CSV exports are the collector's own file.
    static func isStale(source: String, readAt: Date?, now: Date) -> Bool {
        guard source.hasPrefix("token:") else { return false }
        guard let readAt else { return true }
        return now.timeIntervalSince(readAt) > freshFor
    }

    static func collectionSummary(source: String, readAt: Date?, now: Date) -> String {
        if source == "csv" { return "From your CSV export" }
        guard source.hasPrefix("token:") else { return "" }
        guard let readAt else { return "Read from Discogs a while ago" }
        if now.timeIntervalSince(readAt) < 60 { return "Read from Discogs just now" }
        return "Read from Discogs " + readAt.formatted(.relative(presentation: .named, unitsStyle: .wide))
    }

    func collectionSummary(now: Date) -> String { Self.collectionSummary(source: source, readAt: collectionReadAt, now: now) }

    static func waitText(seconds: Int) -> String {
        seconds >= 60 ? "Discogs asked us to slow down. Carrying on in a minute…"
                      : "Pausing \(seconds) seconds to stay within Discogs’ rate limit…"
    }

    private var hasOpened = false

    /// The first window to appear runs `opened()`; later windows don't.
    func openOnce() async {
        guard !hasOpened else { return }
        hasOpened = true
        await opened()
    }

    /// When the app opens: read an old API crate again (covers too), or just live-check what's newer than the index.
    /// If an old crate can't be refreshed, it stays up with a quiet banner instead of an alert on every launch.
    func opened(now: Date? = nil) async {
        guard !records.isEmpty else { return }
        let now = now ?? clock()
        let stale = Self.isStale(source: source, readAt: collectionReadAt, now: now)
        guard stale || !recordsToCheckLive(now: now).isEmpty else { return }   // nothing due: leave the Keychain alone
        let token = tokens.load()
        tokenKnown = token != nil
        guard let token else {
            if stale { refreshNotice = .needsToken }
            return
        }
        if stale {
            lastQuietAttempt = now
            await connect(token: token, rereading: true, quiet: true)
        } else {
            await runLiveChecks(token: token)
        }
    }

    /// When the last automatic re-read started, so a failing one is tried again at most every 15 minutes.
    private var lastQuietAttempt: Date?
    static let quietRetryGap: TimeInterval = 15 * 60

    /// Called every minute and when the app comes to the front: a crate left open past six hours
    /// is read again in place, the same quiet way as on open (a banner if it fails, never an alert).
    /// A crate that isn't due a full read (a CSV crate, or an API crate read less than six hours ago) still has
    /// its live notes looked at: re-checked once six hours old when there's a working token, dropped when there isn't.
    func refreshIfStale() async {
        let now = clock()
        guard phase == .crate, !reading, !records.isEmpty else { return }
        guard Self.isStale(source: source, readAt: collectionReadAt, now: now) else {
            await refreshLiveNotes(now: now)
            return
        }
        if let last = lastQuietAttempt, now.timeIntervalSince(last) < Self.quietRetryGap {
            if dropStaleLive(now: now) { recompute() }   // waiting to retry never keeps a note past six hours
            return
        }
        lastQuietAttempt = now
        guard let token = tokens.load() else {
            tokenKnown = false
            refreshNotice = .needsToken
            if dropStaleLive(now: now) { recompute() }
            return
        }
        await connect(token: token, rereading: true, quiet: true, inPlace: true)
    }

    /// When the last background live check started, so one that keeps failing runs at most every 15 minutes.
    private var lastLiveAttempt: Date?
    /// A live check running outside a full read. One at a time; a new crate cancels it.
    private var liveTask: Task<Void, Never>?

    /// The token store (the Keychain) is read only when a check is actually due: an ad-hoc-signed build
    /// after an update would otherwise ask for Keychain access every minute.
    private func refreshLiveNotes(now: Date) async {
        let due = recordsToCheckLive(now: now)
        let anyOld = liveVerdicts.keys.contains { Self.isOld(liveCheckedAt[$0], now: now) }
        guard !due.isEmpty || anyOld else { return }
        guard !liveCheckRejected, tokenKnown != false else {
            if dropStaleLive(now: now) { recompute() }
            return
        }
        guard liveTask == nil, !due.isEmpty else { return }
        if let last = lastLiveAttempt, now.timeIntervalSince(last) < Self.quietRetryGap {
            if dropStaleLive(now: now) { recompute() }
            return
        }
        lastLiveAttempt = now
        guard let token = tokens.load() else {
            tokenKnown = false
            if dropStaleLive(now: now) { recompute() }
            return
        }
        tokenKnown = true
        await runLiveChecks(token: token)
    }

    /// Live checks outside a full read: on open, after a CSV import, and when live notes get old.
    /// Afterwards any note still older than six hours goes, so a failed or throttled run can't keep one.
    private func runLiveChecks(token: String) async {
        guard liveTask == nil, !recordsToCheckLive.isEmpty else { return }
        lastLiveAttempt = clock()   // on open and after an import too, so a failing run waits 15 minutes
        let gen = readGeneration
        let task = Task { await liveCheckNewer(client: makeClient(token) { _ in }, generation: gen) }
        liveTask = task
        await task.value
        guard gen == readGeneration else { return }   // a new crate or Disconnect took over
        liveTask = nil
        if dropStaleLive(now: clock()) { recompute() }
    }

    func refreshNoticeText(now: Date) -> String {
        switch refreshNotice {
        case .couldNotRefresh:
            let when = collectionReadAt.map { $0.formatted(.relative(presentation: .named, unitsStyle: .wide)) } ?? "a while ago"
            return "Couldn't refresh from Discogs. Showing your crate as read \(when)."
        case .needsToken:
            return "Connect Discogs again to refresh your crate. The token on this Mac is missing or no longer works."
        case nil:
            return ""
        }
    }

    // MARK: verdicts

    func recompute() {
        var v: [Int: Verdict] = [:]
        for r in records { v[r.id] = liveVerdicts[r.id] ?? index?.verdict(for: r) ?? .unknown(reason: "No code index loaded") }
        indexVerdicts = v
        for r in records { v[r.id] = Marks.apply(indexVerdicts[r.id] ?? .noSign, states[r.id]) }
        verdicts = v
    }

    /// What the index (or the live check) said, before the collector's marks.
    @Published private(set) var indexVerdicts: [Int: Verdict] = [:]
    /// Live API answers for releases newer than the index, and when each was checked.
    private var liveVerdicts: [Int: Verdict] = [:]
    private var liveCheckedAt: [Int: Date] = [:]

    private func forgetLive() {
        liveVerdicts = [:]
        liveCheckedAt = [:]
    }

    /// A live note with no time, or one more than six hours old.
    static func isOld(_ at: Date?, now: Date) -> Bool { at.map { now.timeIntervalSince($0) > freshFor } ?? true }

    /// Without a working token a live note can't be checked again, so it goes once it is six hours old.
    /// True when any went.
    private func dropStaleLive(now: Date) -> Bool {
        let old = liveVerdicts.keys.filter { Self.isOld(liveCheckedAt[$0], now: now) }
        for id in old { liveVerdicts[id] = nil; liveCheckedAt[id] = nil }
        return !old.isEmpty
    }

    /// Once the index covers a release (its id is at or below the index's newest), the index verdict takes over.
    private func dropCoveredLive() {
        guard let max = index?.maxReleaseID, max > 0 else { return }
        for id in liveVerdicts.keys where id <= max { liveVerdicts[id] = nil; liveCheckedAt[id] = nil }
    }

    func verdict(_ r: Record) -> Verdict { verdicts[r.id] ?? .noSign }
    func indexVerdict(_ r: Record) -> Verdict { indexVerdicts[r.id] ?? .noSign }

    func labelRedeemHosts(_ r: Record) -> [(host: String, releases: Int, url: String)] {
        guard let l = r.mainLabel else { return [] }
        return index?.labelRedeemHosts(labelID: l.id, name: l.name) ?? []
    }

    func labelHint(_ r: Record) -> Int {
        guard let l = r.mainLabel else { return 0 }
        return index?.labelCoded(labelID: l.id, name: l.name) ?? 0
    }

    /// Marks that tell the index something new, ready to share.
    var corrections: [Correction] {
        records.compactMap { r in
            guard let s = states[r.id], Correction.isNews(s, indexSaid: indexVerdict(r)) else { return nil }
            return Correction(record: r, state: s, indexSaid: indexVerdict(r))
        }
    }

    // MARK: contributing to Discogs

    var discogsUser: String? { source.hasPrefix("token:") ? String(source.dropFirst(6)) : nil }

    /// A code the collector found that Discogs itself doesn't mention (our own collector reports included).
    func missedByDiscogs(_ r: Record) -> Bool { Marks.missedByDiscogs(indexVerdict(r), state(r)) }

    /// Discogs knows this pressing has a code but not where it redeems, and the collector typed the address.
    func addressMissing(_ r: Record) -> Bool { Marks.addressMissing(indexVerdict(r), state(r)) }

    func contributionKind(_ r: Record) -> ContributionKind? { Marks.contributionKind(indexVerdict(r), state(r)) }

    func contribution(_ r: Record) -> Contribution? { Marks.contribution(indexVerdict(r), state(r)) }

    var contributions: [(record: Record, status: Contribution)] {
        records.compactMap { r in contribution(r).map { (r, $0) } }
            .sorted { ($0.record.dateAdded ?? "") > ($1.record.dateAdded ?? "") }
    }

    func discogsNote(_ r: Record) -> String { Marks.discogsNote(indexVerdict(r), state(r)) }

    /// Copies the note line only. Nothing is marked sent.
    func copyDiscogsNote(_ r: Record) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(discogsNote(r), forType: .string)
    }

    /// Copies the note line and opens the release's edit page. Discogs keeps the history and its voters check it.
    func sendToDiscogs(_ r: Record) {
        copyDiscogsNote(r)
        if let edit = URL(string: "https://www.discogs.com/release/edit/\(r.id)") { NSWorkspace.shared.open(edit) }
        var s = state(r)
        s.sentWhat = contributionKind(r)?.rawValue
        s.sentToDiscogs = Date()
        states[r.id] = s
        saveState()
    }

    func unsend(_ r: Record) {
        var s = state(r); s.sentToDiscogs = nil; s.sentWhat = nil; states[r.id] = s; saveState()
    }

    var contributionsPage: URL? {
        discogsUser.flatMap { URL(string: "https://www.discogs.com/contributions?user=\($0)") }
    }

    @Published var showContributions = false

    /// "unsleeved-corrections-2026-12-07.jsonl", in the Gregorian calendar whatever the Mac's own calendar is.
    static func exportFileName(on date: Date, timeZone: TimeZone = .current) -> String {
        "unsleeved-corrections-\(Correction.day(date, timeZone: timeZone)).jsonl"
    }

    func exportCorrections() {
        let list = corrections
        guard !list.isEmpty else {
            problem = Problem(title: "No corrections yet", message: "Mark a record “Found a code” or “No code in mine” first, then export.")
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = Self.exportFileName(on: clock())
        panel.message = "\(list.count) correction\(list.count == 1 ? "" : "s"). Release data only, no username."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        let enc = JSONEncoder(); enc.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let text = list.compactMap { try? String(data: enc.encode($0), encoding: .utf8) }.joined(separator: "\n") + "\n"
        do { try text.write(to: url, atomically: true, encoding: .utf8); NSWorkspace.shared.activateFileViewerSelecting([url]) }
        catch { problem = Problem(error, while: .exporting) }
    }

    func state(_ r: Record) -> RecordState { states[r.id] ?? RecordState() }

    var counts: (confirmed: Int, likely: Int, redeemed: Int, total: Int) {
        let vinyl = records
        return (vinyl.filter { verdict($0).isConfirmed }.count,
                vinyl.filter { verdict($0).isLikely }.count,
                vinyl.filter { state($0).redeemed }.count,
                vinyl.count)
    }

    /// Confirmed codes not redeemed yet.
    var waiting: Int { records.filter { verdict($0).isConfirmed && !state($0).redeemed }.count }

    var shown: [Record] {
        let q = search.trimmingCharacters(in: .whitespaces).lowercased()
        return records.filter { r in
            let v = verdict(r), s = state(r)
            let pass: Bool
            switch filter {
            case .confirmed: pass = v.isConfirmed && !s.redeemed
            case .likely: pass = v.isLikely && !s.redeemed
            case .redeemed: pass = s.redeemed
            case .all: pass = true
            }
            return pass && (q.isEmpty || r.title.lowercased().contains(q) || r.artist.lowercased().contains(q)
                            || (r.mainLabel?.name.lowercased().contains(q) ?? false))
        }
        .sorted { a, b in
            let va = verdict(a).rank, vb = verdict(b).rank
            return va != vb ? va < vb : (a.dateAdded ?? "") > (b.dateAdded ?? "")
        }
    }

    // MARK: loading the collection

    /// Reads the whole collection with the token. One read at a time: a second call while one runs is ignored.
    /// `rereading`: the crate is already there, so covers refresh while you browse.
    /// `quiet`: the automatic re-read; a failure becomes a banner, not an alert.
    /// `inPlace`: the crate stays on screen while it reads (the re-read of a crate left open).
    func connect(token: String, rereading: Bool = false, quiet: Bool = false, inPlace: Bool = false) async {
        let token = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !token.isEmpty, readTask == nil else { return }
        readGeneration += 1
        let gen = readGeneration
        liveTask?.cancel()   // a full read checks live itself; a background run must not hold the slot after it
        liveTask = nil
        reading = true
        let task = Task { await read(token: token, rereading: rereading, quiet: quiet, inPlace: inPlace, generation: gen) }
        readTask = task
        await task.value
        if gen == readGeneration { readTask = nil; reading = false }
    }

    /// Stops a running read. Nothing it fetched afterwards is kept.
    private func cancelRead() {
        readGeneration += 1
        readTask?.cancel()
        readTask = nil
        reading = false
        liveTask?.cancel()
        liveTask = nil
    }

    private func read(token: String, rereading: Bool, quiet: Bool, inPlace: Bool, generation gen: Int) async {
        func current() -> Bool { gen == readGeneration && !Task.isCancelled }
        if !inPlace { phase = .loading }
        progress = 0
        loadingText = rereading ? "Reading your collection again…" : "Saying hi to Discogs…"
        let client = makeClient(token) { [weak self] seconds in
            Task { @MainActor in if self?.readGeneration == gen { self?.loadingText = AppModel.waitText(seconds: seconds) } }
        }
        do {
            let user = try await client.username()
            guard current() else { return }
            tokens.save(token)
            tokenKnown = true
            liveCheckRejected = false
            loadingText = "Digging through \(user)’s crates…"
            let recs = try await client.collection(user: user) { done, total in
                Task { @MainActor in
                    guard self.readGeneration == gen else { return }
                    self.progress = total > 0 ? Double(done) / Double(total) * 0.7 : 0
                    self.loadingText = "Digging through \(user)’s crates… \(done) of \(total)"
                }
            }
            guard current() else { return }
            records = recs
            source = "token:\(user)"
            collectionReadAt = clock()
            refreshNotice = nil
            forgetLive()
            saveCollection()
            dropCoversOfRecordsGone()
            recompute()
            await liveCheckNewer(client: client, generation: gen)
            await fetchCovers(client: client, refresh: rereading, generation: gen)
            guard gen == readGeneration else { return }
            phase = .crate
        } catch {
            guard current() else { return }   // cancelled by Disconnect or overtaken: not an error
            if quiet, !records.isEmpty {
                let rejected = (error as? DiscogsClient.APIError).map { [401, 403].contains($0.status) } ?? false
                refreshNotice = rejected ? .needsToken : .couldNotRefresh
                if rejected { liveCheckRejected = true }
                // The crate stays as read, but live notes older than six hours can't be shown any longer.
                if dropStaleLive(now: clock()) { recompute() }
            } else {
                problem = Problem(error, while: .reading)
            }
            phase = records.isEmpty ? .welcome : .crate
        }
    }

    func importCSV(_ url: URL) {
        do {
            let recs = try CollectionCSV.read(url)
            cancelRead()
            let gen = readGeneration
            refreshNotice = nil
            records = recs
            source = "csv"
            collectionReadAt = nil
            forgetLive()
            saveCollection()
            recompute()
            dropAllCovers()   // covers came from an API read; a CSV crate has none of its own
            phase = .crate
            let token = tokens.load()
            tokenKnown = token != nil
            if let token {
                Task {
                    await runLiveChecks(token: token)
                    await fetchCovers(client: makeClient(token) { _ in }, generation: gen)
                }
            }
        } catch {
            problem = Problem(error, while: .importing)
        }
    }

    func refresh() async {
        guard !reading else { return }
        if let token = tokens.load() { await connect(token: token, rereading: !records.isEmpty) } else { showTokenSheet = true }
    }

    /// Records added to Discogs after the index was built with no live note yet, or one more than six hours old.
    /// Without an index there is nothing to compare with, so nothing is checked live (that would be the whole collection).
    var recordsToCheckLive: [Record] { recordsToCheckLive(now: clock()) }

    func recordsToCheckLive(now: Date) -> [Record] {
        guard let max = index?.maxReleaseID, max > 0 else { return [] }
        return records.filter { $0.id > max && (liveVerdicts[$0.id] == nil || Self.isOld(liveCheckedAt[$0.id], now: now)) }
    }

    /// What the detail panel says about a record that isn't checked yet, and whether it offers Connect Discogs.
    func notCheckedHint(reason: String) -> (text: String, offerConnect: Bool) {
        guard index != nil else {
            return ("There's no code index on this Mac yet. Get it with File › Update Code Index, then this record is checked.", false)
        }
        if !hasToken || liveCheckRejected { return (reason + ".", true) }
        return (reason + ". It's checked live with Discogs the next time Unsleeved opens.", false)
    }

    /// Records added to Discogs after the index was built get one live API check each, signed with your token.
    /// Stops when Discogs keeps saying slow down (the client already waited), or when the read is cancelled.
    private func liveCheckNewer(client: DiscogsClient, generation gen: Int) async {
        let newer = recordsToCheckLive
        checks: for (i, r) in newer.enumerated() {
            guard gen == readGeneration, !Task.isCancelled else { return }
            loadingText = "Checking \(newer.count - i) brand-new releases live…"
            progress = 0.7 + 0.15 * Double(i) / Double(max(1, newer.count))
            do {
                let rel = try await client.release(r.id)
                guard gen == readGeneration else { return }
                liveVerdicts[r.id] = Detector.detect(notes: rel.notes, formats: rel.formats).map { .confirmed($0) } ?? .noSign
                liveCheckedAt[r.id] = clock()
            } catch let e as DiscogsClient.APIError where e.status == 429 {
                break checks
            } catch let e as DiscogsClient.APIError where [401, 403].contains(e.status) {
                liveCheckRejected = true   // the rest would be turned down too; the detail panel offers Connect Discogs
                break checks
            } catch {
                if Task.isCancelled { return }
            }
        }
        guard gen == readGeneration else { return }
        recompute()
    }

    // MARK: covers

    func coverFile(_ id: Int) -> URL { support.appendingPathComponent("covers/\(id).jpg") }

    func loadCachedCovers() {
        for r in records where covers[r.id] == nil {
            if let img = NSImage(contentsOf: coverFile(r.id)) { covers[r.id] = img }
        }
    }

    private func coverDate(_ id: Int) -> Date? {
        (try? coverFile(id).resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
    }

    /// Covers are kept on this Mac for display only. `refresh`: covers older than the freshness window are fetched
    /// again in the background, with the old picture shown until the new one lands.
    private func fetchCovers(client: DiscogsClient, refresh: Bool = false, generation gen: Int) async {
        loadCachedCovers()
        let cutoff = Date().addingTimeInterval(-Self.freshFor)
        // Covers for code records first, they're the stars of the show.
        let todo = records.filter { r in
            guard r.coverURL?.isEmpty == false else { return false }
            return covers[r.id] == nil || (refresh && (coverDate(r.id) ?? .distantPast) < cutoff)
        }
        .sorted { verdict($0).rank < verdict($1).rank }
        if refresh, gen == readGeneration { phase = .crate }
        for (i, r) in todo.enumerated() {
            if !refresh {
                if i < 60 { loadingText = "Pulling the sleeves out… \(i + 1) of \(min(60, todo.count))"; progress = 0.85 + 0.15 * Double(i) / 60 }
                if i == 60, gen == readGeneration { phase = .crate }  // the rest arrive while you browse
            }
            guard gen == readGeneration, !Task.isCancelled else { return }
            guard let url = r.coverURL, let data = try? await client.fetchImage(url), let img = NSImage(data: data) else { continue }
            guard gen == readGeneration else { return }
            try? data.write(to: coverFile(r.id))
            covers[r.id] = img
        }
    }

    /// Every saved cover goes.
    private func dropAllCovers() {
        let dir = support.appendingPathComponent("covers")
        for name in (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? [] {
            try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))
        }
        covers = [:]
    }

    /// Covers of records that left the collection are not kept.
    private func dropCoversOfRecordsGone() {
        let keep = Set(records.map { "\($0.id).jpg" })
        let dir = support.appendingPathComponent("covers")
        for name in (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? [] where !keep.contains(name) {
            try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))
        }
        let ids = Set(records.map(\.id))
        covers = covers.filter { ids.contains($0.key) }
    }

    // MARK: actions

    func mark(_ r: Record, foundIt: Bool?) {
        var s = state(r)
        s.foundIt = (s.foundIt == foundIt) ? nil : foundIt
        states[r.id] = s
        saveState()
        recompute()
    }

    func setSpot(_ r: Record, _ spot: Spot?) {
        var s = state(r); s.spot = spot; states[r.id] = s; saveState(); recompute()
    }

    func setRedeemAt(_ r: Record, _ url: String) {
        var s = state(r); s.redeemAt = url.trimmingCharacters(in: .whitespaces); states[r.id] = s; saveState(); recompute()
    }

    func toggleRedeemed(_ r: Record) {
        var s = state(r)
        s.redeemed.toggle()
        s.redeemedOn = s.redeemed ? Date() : nil
        if s.redeemed { s.foundIt = true; celebrate = r.id }
        states[r.id] = s
        saveState()
        recompute()
    }

    func file(_ urls: [URL], for r: Record) {
        do {
            try FileManager.default.createDirectory(at: libraryFolder, withIntermediateDirectories: true)
            let res = try LibraryFiler.file(urls, record: r, library: libraryFolder)
            var s = state(r)
            s.filedTo = res.folder.path
            if !s.redeemed { s.redeemed = true; s.redeemedOn = Date(); celebrate = r.id }
            s.foundIt = true
            states[r.id] = s
            saveState()
            recompute()
        } catch {
            problem = Problem(error, while: .filing)
        }
    }

    /// The collector's own digitisation of a record: moved into the library, counted as unsleeved.
    func fileOwnRip(_ urls: [URL], for r: Record) {
        guard !urls.isEmpty else { return }
        do {
            try FileManager.default.createDirectory(at: libraryFolder, withIntermediateDirectories: true)
            let res = try LibraryFiler.file(urls, record: r, library: libraryFolder, move: true)
            var s = state(r)
            s.filedTo = res.folder.path
            s.ownRip = true
            if !s.redeemed { s.redeemed = true; s.redeemedOn = Date(); celebrate = r.id }
            states[r.id] = s
            saveState()
        } catch {
            problem = Problem(error, while: .filing)
        }
    }

    func setLibrary(_ url: URL) {
        libraryFolder = url
        defaults.set(url, forKey: "libraryFolder")
    }

    func downloadsSuggestions(for r: Record) -> [URL] {
        guard let dl = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first else { return [] }
        return LibraryFiler.suggestions(in: dl, for: r)
    }

    /// Forgets the token, the collection and its covers. Your marks (state.json) stay.
    func disconnect() {
        cancelRead()
        refreshNotice = nil
        tokens.delete()
        tokenKnown = false
        liveCheckRejected = false
        records = []
        verdicts = [:]
        forgetLive()
        selected = nil
        source = ""
        collectionReadAt = nil
        try? FileManager.default.removeItem(at: collectionFile)
        dropCoversOfRecordsGone()
        defaults.removeObject(forKey: "source")
        defaults.removeObject(forKey: "collectionReadAt")
        phase = .welcome
    }
}

/// Where the token is kept. The app uses the keychain; tests use memory.
struct TokenStore {
    var load: () -> String?
    var save: (String) -> Void
    var delete: () -> Void

    static let keychain = TokenStore(load: Keychain.load, save: Keychain.save, delete: Keychain.delete)

    static func memory(_ initial: String? = nil) -> TokenStore {
        final class Box { var token: String?; init(_ t: String?) { token = t } }
        let box = Box(initial)
        return TokenStore(load: { box.token }, save: { box.token = $0 }, delete: { box.token = nil })
    }
}

/// The personal Discogs token lives in the login keychain, nowhere else.
enum Keychain {
    static let service = "app.unsleeved.discogs-token"

    static func save(_ token: String) {
        delete()
        SecItemAdd([kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: "discogs",
                    kSecValueData: Data(token.utf8)] as CFDictionary, nil)
    }

    static func load() -> String? {
        var out: AnyObject?
        let q = [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: "discogs",
                 kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne] as CFDictionary
        guard SecItemCopyMatching(q, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    static func delete() {
        SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrService: service] as CFDictionary)
    }
}
