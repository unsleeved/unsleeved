import AppKit
import Combine
import XCTest
@testable import Unsleeved

/// The app's model with a throwaway folder, throwaway settings, an in-memory token and a stubbed network.
@MainActor
final class AppModelTests: XCTestCase {
    var dir: URL!
    var defaults: UserDefaults!
    var suite: String!

    override func setUp() async throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("unsleeved-model-\(UUID().uuidString)", isDirectory: true)
        suite = "unsleeved-tests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: dir)
        defaults.removePersistentDomain(forName: suite)
    }

    private func model(token: String? = nil, store: TokenStore? = nil) -> AppModel {
        let m = AppModel(supportDir: dir, defaults: defaults, tokens: store ?? .memory(token), useBundledIndex: false)
        m.session = StubProtocol.session()
        m.makeClient = { token, onWait in
            DiscogsClient(token: token, session: StubProtocol.session(), spacing: 0, sleep: { _ in }, onWait: onWait)
        }
        return m
    }

    private static func png() -> Data {
        let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 2, pixelsHigh: 2, bitsPerSample: 8, samplesPerPixel: 4,
                                   hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        return rep.representation(using: .png, properties: [:])!
    }

    /// Identity, one page with the given ids, and a picture for every cover.
    private func stubDiscogs(ids: [Int]) {
        let png = Self.png()
        StubProtocol.reset { req in
            switch req.url?.host {
            case "i.discogs.test": return .init(body: png)
            default:
                if req.url?.path == "/oauth/identity" { return .init(body: DiscogsJSON.identity) }
                return .init(body: DiscogsJSON.page(1, of: 1, items: ids.count, ids: ids))
            }
        }
    }

    // MARK: CSV import

    func testImportingAThreeRowExport() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let csv = dir.appendingPathComponent("export.csv")
        try ImportAndFilingTests.csv.write(to: csv, atomically: true, encoding: .utf8)
        let m = model()
        m.importCSV(csv)
        XCTAssertNil(m.problem)
        XCTAssertEqual(m.records.count, 3)
        XCTAssertEqual(m.source, "csv")
        XCTAssertEqual(m.phase, .crate)
        XCTAssertEqual(defaults.string(forKey: "source"), "csv")
        XCTAssertTrue(FileManager.default.fileExists(atPath: dir.appendingPathComponent("collection.json").path))
        XCTAssertEqual(m.collectionSummary(now: Date()), "From your CSV export")
    }

    func testImportProblemsArePlain() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let m = model()

        m.importCSV(dir.appendingPathComponent("missing.csv"))
        XCTAssertEqual(m.problem?.title, "Couldn't import that file")
        XCTAssertTrue(m.problem?.message.contains("couldn't read") == true, m.problem?.message ?? "")

        let notExport = dir.appendingPathComponent("other.csv")
        try "name,price\nfoo,1\n".write(to: notExport, atomically: true, encoding: .utf8)
        m.importCSV(notExport)
        XCTAssertTrue(m.problem?.message.contains("release_id") == true)

        let empty = dir.appendingPathComponent("empty.csv")
        try "Catalog#,Artist,Title,release_id\n".write(to: empty, atomically: true, encoding: .utf8)
        m.importCSV(empty)
        XCTAssertEqual(m.problem?.message, "That export has no records in it.")
        XCTAssertTrue(m.records.isEmpty)
    }

    // MARK: friendly errors

    func testErrorsBecomePlainSentencesWithANextStep() {
        let offline = Problem(URLError(.notConnectedToInternet), while: .reading)
        XCTAssertEqual(offline.title, "Couldn't read your collection")
        XCTAssertTrue(offline.message.contains("offline"))

        let token = Problem(DiscogsClient.APIError(status: 401, body: "raw"), while: .reading)
        XCTAssertTrue(token.message.contains("token"))

        let down = Problem(DiscogsClient.APIError(status: 503, body: "raw"), while: .reading)
        XCTAssertTrue(down.message.contains("Try again"))
        XCTAssertFalse(down.message.contains("raw"))

        let index = Problem(IndexDownloadError.notPublished, while: .indexDownload)
        XCTAssertEqual(index.title, "Couldn't get the code index")
        XCTAssertFalse(index.message.isEmpty)

        let file = Problem(CocoaError(.fileReadNoPermission), while: .filing)
        XCTAssertEqual(file.title, "Couldn't file the download")
        XCTAssertFalse(file.message.contains("NSCocoaErrorDomain"))
    }

    func testRateLimitWaitText() {
        XCTAssertEqual(AppModel.waitText(seconds: 60), "Discogs asked us to slow down. Carrying on in a minute…")
        XCTAssertEqual(AppModel.waitText(seconds: 30), "Pausing 30 seconds to stay within Discogs’ rate limit…")
    }

    // MARK: index

    func testNoIndexMeansNoLiveCheckOfTheWholeCollection() {
        let m = model()
        m.records = CollectionCSV.parse(ImportAndFilingTests.csv)
        m.recompute()
        XCTAssertNil(m.index)
        XCTAssertTrue(m.recordsToCheckLive.isEmpty)
    }

    func testFailedIndexDownloadKeepsWhatWeHadAndSaysWhy() async {
        let m = model()
        StubProtocol.reset { _ in .init(status: 404) }
        await m.updateIndex()
        XCTAssertEqual(m.problem?.title, "Couldn't get the code index")
        XCTAssertFalse(m.indexUpdating)

        StubProtocol.reset { _ in .init(body: Data("<html>not a database</html>".utf8)) }
        await m.updateIndex()
        XCTAssertEqual(m.problem?.title, "Couldn't get the code index")
        XCTAssertFalse(FileManager.default.fileExists(atPath: m.indexPath.path), "a broken download never replaces the index")
    }

    // MARK: reading from Discogs, and keeping it fresh

    func testConnectRemembersWhenTheCollectionWasRead() async {
        stubDiscogs(ids: [21, 22])
        let m = model()
        let before = Date()
        await m.connect(token: "abc")
        XCTAssertNil(m.problem)
        XCTAssertEqual(m.records.map(\.id), [21, 22])
        XCTAssertEqual(m.source, "token:tester")
        XCTAssertEqual(m.phase, .crate)
        XCTAssertGreaterThanOrEqual(m.collectionReadAt ?? .distantPast, before)
        XCTAssertNotNil(defaults.object(forKey: "collectionReadAt") as? Date)
        XCTAssertTrue(m.collectionSummary(now: Date()).hasPrefix("Read from Discogs"))
    }

    func testStaleness() {
        let now = Date()
        XCTAssertTrue(AppModel.isStale(source: "token:a", readAt: now.addingTimeInterval(-7 * 3600), now: now))
        XCTAssertFalse(AppModel.isStale(source: "token:a", readAt: now.addingTimeInterval(-5 * 3600), now: now))
        XCTAssertTrue(AppModel.isStale(source: "token:a", readAt: nil, now: now))
        XCTAssertFalse(AppModel.isStale(source: "csv", readAt: now.addingTimeInterval(-90 * 86400), now: now))
    }

    func testOpeningRereadsAnOldCollectionAndRefreshesCovers() async throws {
        stubDiscogs(ids: [31, 32])
        let first = model(token: "abc")
        await first.connect(token: "abc")
        let covers = dir.appendingPathComponent("covers")
        // A cover for a record that has since left the collection, and an old cover for one that stays.
        try Data("old".utf8).write(to: covers.appendingPathComponent("99.jpg"))
        let old = Date().addingTimeInterval(-8 * 3600)
        try FileManager.default.setAttributes([.modificationDate: old], ofItemAtPath: covers.appendingPathComponent("31.jpg").path)
        defaults.set(old, forKey: "collectionReadAt")

        stubDiscogs(ids: [31, 33])
        let reopened = model(token: "abc")
        XCTAssertEqual(reopened.records.map(\.id), [31, 32])
        await reopened.opened(now: Date())

        XCTAssertEqual(reopened.records.map(\.id), [31, 33])
        XCTAssertGreaterThan(reopened.collectionReadAt ?? .distantPast, old)
        XCTAssertFalse(FileManager.default.fileExists(atPath: covers.appendingPathComponent("99.jpg").path), "covers of records you no longer have are dropped")
        let mod = try FileManager.default.attributesOfItem(atPath: covers.appendingPathComponent("31.jpg").path)[.modificationDate] as? Date
        XCTAssertGreaterThan(mod ?? .distantPast, old, "old covers are fetched again")
    }

    func testOpeningAFreshCollectionDoesNotCallDiscogs() async {
        stubDiscogs(ids: [41])
        let first = model(token: "abc")
        await first.connect(token: "abc")
        StubProtocol.reset { _ in .init(status: 500) }
        let reopened = model(token: "abc")
        await reopened.opened(now: Date())
        XCTAssertTrue(StubProtocol.seen.isEmpty)
        XCTAssertNil(reopened.problem)
    }

    // MARK: one read at a time

    /// Holds a request until the test lets it go.
    final class Gate: @unchecked Sendable {
        let sem = DispatchSemaphore(value: 0)
        func wait() { _ = sem.wait(timeout: .now() + 5) }
        func open() { sem.signal(); sem.signal(); sem.signal() }
    }

    private func waitFor(_ what: String, _ ok: @escaping () -> Bool) async throws {
        for _ in 0..<500 where !ok() { try await Task.sleep(nanoseconds: 10_000_000) }
        XCTAssertTrue(ok(), "timed out waiting for \(what)")
    }

    /// Identity answers at once; the collection page waits for the gate.
    private func stubSlowCollection(ids: [Int], gate: Gate) {
        let png = Self.png()
        StubProtocol.reset { req in
            if req.url?.host == "i.discogs.test" { return .init(body: png) }
            if req.url?.path == "/oauth/identity" { return .init(body: DiscogsJSON.identity) }
            gate.wait()
            return .init(body: DiscogsJSON.page(1, of: 1, items: ids.count, ids: ids))
        }
    }

    private func collectionRequests() -> Int { StubProtocol.seen.filter { $0.url?.path.hasSuffix("/releases") == true }.count }

    func testASecondReadWhileOneRunsIsIgnored() async throws {
        let gate = Gate()
        stubSlowCollection(ids: [51], gate: gate)
        let m = model(token: "abc")
        let first = Task { await m.connect(token: "abc") }
        try await waitFor("the first read to ask for the collection") { self.collectionRequests() == 1 }
        XCTAssertTrue(m.reading)
        await m.connect(token: "abc")          // Command-R in the middle: ignored
        await m.refresh()
        XCTAssertEqual(StubProtocol.seen.filter { $0.url?.path == "/oauth/identity" }.count, 1)
        gate.open()
        await first.value
        XCTAssertFalse(m.reading)
        XCTAssertEqual(collectionRequests(), 1)
        XCTAssertEqual(m.records.map(\.id), [51])
    }

    func testDisconnectDuringAReadLeavesNothingBehind() async throws {
        let gate = Gate()
        stubSlowCollection(ids: [61, 62], gate: gate)
        let m = model(token: "abc")
        let read = Task { await m.connect(token: "abc") }
        try await waitFor("the read to ask for the collection") { self.collectionRequests() == 1 }
        m.disconnect()
        gate.open()
        await read.value
        try await Task.sleep(nanoseconds: 200_000_000)
        XCTAssertTrue(m.records.isEmpty)
        XCTAssertEqual(m.phase, .welcome)
        XCTAssertEqual(m.source, "")
        XCTAssertNil(m.problem, "a cancelled read is not an error")
        XCTAssertFalse(m.reading)
        XCTAssertNil(defaults.string(forKey: "source"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("collection.json").path))
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: dir.appendingPathComponent("covers").path), [])
    }

    // MARK: a stale crate that can't be refreshed

    private func staleCrate(token: String?) async -> AppModel {
        stubDiscogs(ids: [71, 72])
        let first = model(token: "abc")
        await first.connect(token: "abc")
        defaults.set(Date().addingTimeInterval(-8 * 3600), forKey: "collectionReadAt")
        return model(token: token)
    }

    func testStaleCrateThatCantRefreshShowsABannerNotAnAlert() async {
        let m = await staleCrate(token: "abc")
        StubProtocol.reset { _ in .init(status: 503) }
        await m.opened(now: Date())
        XCTAssertNil(m.problem)
        XCTAssertEqual(m.phase, .crate)
        XCTAssertEqual(m.records.map(\.id), [71, 72])
        guard case .couldNotRefresh = m.refreshNotice else { return XCTFail("\(String(describing: m.refreshNotice))") }
        XCTAssertTrue(m.refreshNoticeText(now: Date()).hasPrefix("Couldn't refresh from Discogs. Showing your crate as read "))

        stubDiscogs(ids: [71, 72])
        await m.refresh()
        XCTAssertNil(m.refreshNotice, "a good read clears the banner")
    }

    func testStaleCrateWithoutATokenAsksToConnectAgain() async {
        let m = await staleCrate(token: nil)
        StubProtocol.reset { _ in .init(status: 500) }
        await m.opened(now: Date())
        XCTAssertNil(m.problem)
        XCTAssertEqual(m.refreshNotice, .needsToken)
        XCTAssertTrue(StubProtocol.seen.isEmpty)
    }

    // MARK: index and live checks

    /// A minimal valid index: `maxReleaseID` 10, so every test record is newer than it.
    private static func tinyIndex(at url: URL, max: Int = 10) throws {
        let db = try SQLiteDB(path: url.path, readOnly: false)
        try db.exec("""
        CREATE TABLE codes(id INTEGER PRIMARY KEY, master_id INTEGER, label_id INTEGER, label_name TEXT, year INTEGER,
          kind TEXT, snippet TEXT, spots TEXT, redeem TEXT, expiry TEXT, bandcamp INTEGER);
        CREATE TABLE label_year(label_id INTEGER, label_name TEXT, year INTEGER, vinyl INTEGER, coded INTEGER);
        CREATE TABLE master_codes(master_id INTEGER PRIMARY KEY, coded INTEGER);
        CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
        INSERT INTO meta VALUES('max_release_id', '\(max)'), ('dump', 'Test dump'), ('codes', '0');
        """)
    }

    func testIndexDownloadReplacesTheIndexAndLeavesNoTempFiles() async throws {
        let src = FileManager.default.temporaryDirectory.appendingPathComponent("tiny-\(UUID().uuidString).sqlite")
        defer { try? FileManager.default.removeItem(at: src) }
        try Self.tinyIndex(at: src)
        let bytes = try Data(contentsOf: src)
        let m = model()
        StubProtocol.reset { _ in .init(body: bytes) }
        await m.updateIndex()
        XCTAssertNil(m.problem)
        XCTAssertEqual(m.index?.dumpName, "Test dump")
        await m.updateIndex()                  // again, over the existing one
        XCTAssertNil(m.problem)
        let left = try FileManager.default.contentsOfDirectory(atPath: dir.path).filter { $0.hasSuffix(".sqlite") || $0.contains("download") }
        XCTAssertEqual(left, ["codes.sqlite"])
    }

    func testLiveChecksStopWhenDiscogsKeepsSayingSlowDown() async throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Self.tinyIndex(at: dir.appendingPathComponent("codes.sqlite"))
        let m = model(token: "abc")
        m.records = CollectionCSV.parse(ImportAndFilingTests.csv)   // ids 1001-1003, all newer than the index
        m.recompute()
        XCTAssertEqual(m.recordsToCheckLive.count, 3)
        StubProtocol.reset { _ in .init(status: 429) }
        await m.opened(now: Date())             // fresh CSV crate: live checks only
        let releaseCalls = StubProtocol.seen.filter { $0.url?.path.hasPrefix("/releases/") == true }.count
        XCTAssertEqual(releaseCalls, DiscogsClient.maxRateLimitRetries + 1, "one record's tries, then stop")
    }

    // MARK: an open crate stays fresh

    private func identityCalls() -> Int { StubProtocol.seen.filter { $0.url?.path == "/oauth/identity" }.count }

    /// A crate read from the API, open, with the clock under the test's control.
    private func openCrate(ids: [Int], at start: Date) async -> (AppModel, ClockBox) {
        stubDiscogs(ids: ids)
        let clock = ClockBox(start)
        let m = model(token: "abc")
        m.clock = { clock.now }
        await m.connect(token: "abc")
        XCTAssertEqual(m.phase, .crate)
        return (m, clock)
    }

    final class ClockBox: @unchecked Sendable {
        var now: Date
        init(_ d: Date) { now = d }
        func advance(_ s: TimeInterval) { now = now.addingTimeInterval(s) }
    }

    func testAnOpenCrateIsReadAgainInPlaceAfterSixHours() async throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Self.tinyIndex(at: dir.appendingPathComponent("codes.sqlite"))   // 81 and 82 are newer than it: live-checked
        let (m, clock) = await openCrate(ids: [81, 82], at: Date())
        let liveBefore = StubProtocol.seen.filter { $0.url?.path.hasPrefix("/releases/") == true }.count

        clock.advance(5 * 3600)
        await m.refreshIfStale()
        XCTAssertEqual(identityCalls(), 1, "under six hours: nothing to do")

        stubDiscogs(ids: [81, 83])
        var phases: [AppModel.Phase] = []
        let watch = m.$phase.sink { phases.append($0) }
        clock.advance(2 * 3600)
        await m.refreshIfStale()
        watch.cancel()

        XCTAssertEqual(identityCalls(), 1, "the stub was reset, so this counts the refresh only")
        XCTAssertEqual(m.records.map(\.id), [81, 83])
        XCTAssertEqual(m.collectionReadAt, clock.now)
        XCTAssertFalse(phases.contains(.loading), "the crate stays on screen")
        XCTAssertEqual(m.phase, .crate)
        XCTAssertGreaterThan(StubProtocol.seen.filter { $0.url?.path.hasPrefix("/releases/") == true }.count, 0,
                             "live notes are checked again (\(liveBefore) before)")
    }

    func testAFailedQuietRefreshTriesAgainAtMostEveryFifteenMinutes() async {
        let (m, clock) = await openCrate(ids: [91], at: Date())
        StubProtocol.reset { _ in .init(status: 503) }
        clock.advance(7 * 3600)
        await m.refreshIfStale()
        XCTAssertEqual(identityCalls(), 1)
        XCTAssertNil(m.problem)
        XCTAssertEqual(m.refreshNotice, .couldNotRefresh)
        XCTAssertEqual(m.phase, .crate)
        XCTAssertEqual(m.records.map(\.id), [91])

        clock.advance(10 * 60)
        await m.refreshIfStale()
        XCTAssertEqual(identityCalls(), 1, "ten minutes later: too soon")

        clock.advance(6 * 60)
        await m.refreshIfStale()
        XCTAssertEqual(identityCalls(), 2, "sixteen minutes later: one more try")
        XCTAssertNil(m.problem)
    }

    func testNoQuietRefreshOutsideTheCrateOrWithoutAToken() async {
        let (m, clock) = await openCrate(ids: [95], at: Date())
        StubProtocol.reset { _ in .init(status: 500) }
        clock.advance(7 * 3600)
        m.phase = .welcome
        await m.refreshIfStale()
        XCTAssertTrue(StubProtocol.seen.isEmpty)

        m.phase = .crate
        let (n, c2) = (model(token: nil), clock)
        n.clock = { c2.now }
        await n.refreshIfStale()
        XCTAssertTrue(StubProtocol.seen.isEmpty)
        XCTAssertEqual(n.refreshNotice, .needsToken)
    }

    // MARK: unsigned API: Discogs answers 401 to requests without a token

    private func releaseCalls() -> [URLRequest] { StubProtocol.seen.filter { $0.url?.path.hasPrefix("/releases/") == true } }

    /// A CSV crate whose three records (1001-1003) are all newer than the index.
    private func csvCrate(token: String?, store: TokenStore? = nil, clock: ClockBox? = nil) throws -> AppModel {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Self.tinyIndex(at: dir.appendingPathComponent("codes.sqlite"))
        let csv = dir.appendingPathComponent("export.csv")
        try ImportAndFilingTests.csv.write(to: csv, atomically: true, encoding: .utf8)
        let m = model(token: token, store: store)
        if let clock { m.clock = { clock.now } }
        m.importCSV(csv)
        XCTAssertEqual(m.source, "csv")
        return m
    }

    func testACSVCrateWithoutATokenNeverCallsDiscogsAndOffersToConnect() async throws {
        StubProtocol.reset { _ in .init(status: 401, body: Data(#"{"message": "You must authenticate to access this resource."}"#.utf8)) }
        let m = try csvCrate(token: nil)
        await m.opened()
        await m.refreshIfStale()
        try await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertTrue(StubProtocol.seen.isEmpty, "no token, no calls")
        XCTAssertNil(m.problem)
        XCTAssertNil(m.refreshNotice)
        XCTAssertEqual(m.recordsToCheckLive.count, 3)
        let hint = m.notCheckedHint(reason: "Added to Discogs after the Test dump index")
        XCTAssertEqual(hint.text, "Added to Discogs after the Test dump index.")
        XCTAssertTrue(hint.offerConnect)
    }

    func testACSVCrateLiveChecksWithTheTokenOnThisMac() async throws {
        StubProtocol.reset { _ in .init(body: Data(#"{"id": 1, "notes": "Includes a download card.", "formats": [{"name": "Vinyl", "qty": "1"}]}"#.utf8)) }
        let m = try csvCrate(token: "abc")
        try await waitFor("the live checks") { m.recordsToCheckLive.isEmpty }
        XCTAssertEqual(releaseCalls().count, 3)
        for r in releaseCalls() { XCTAssertEqual(r.value(forHTTPHeaderField: "Authorization"), "Discogs token=abc") }
    }

    func testA401OnALiveCheckStopsQuietlyAndOffersToConnect() async throws {
        StubProtocol.reset { _ in .init(status: 401) }
        let m = try csvCrate(token: "old")
        try await waitFor("the rejected check") { m.liveCheckRejected }
        try await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertEqual(releaseCalls().count, 1, "one 401 is enough: the rest would be refused too")
        XCTAssertNil(m.problem)
        XCTAssertNil(m.refreshNotice)
        XCTAssertTrue(m.notCheckedHint(reason: "Added").offerConnect)

        await m.opened()                     // the next launch tries once more, still quietly
        XCTAssertNil(m.problem)
        XCTAssertNil(m.refreshNotice)
        XCTAssertEqual(m.phase, .crate)
    }

    func testWithAWorkingTokenTheHintSaysWhenItIsChecked() throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Self.tinyIndex(at: dir.appendingPathComponent("codes.sqlite"))
        let m = model(token: "abc")
        XCTAssertEqual(m.notCheckedHint(reason: "Added").text, "Added. It's checked live with Discogs the next time Unsleeved opens.")
        XCTAssertFalse(m.notCheckedHint(reason: "Added").offerConnect)
        let none = model(token: nil)
        XCTAssertTrue(none.notCheckedHint(reason: "Added").offerConnect)
    }

    // MARK: review fixes

    /// A token store the test can empty, and that counts how often it is read.
    final class TokenBox: @unchecked Sendable {
        var token: String?
        var loads = 0
        init(_ t: String?) { token = t }
        var store: TokenStore { TokenStore(load: { self.loads += 1; return self.token }, save: { self.token = $0 }, delete: { self.token = nil }) }
    }

    private static let codeNotes = Data(#"{"id": 1, "notes": "Includes a download code for a digital copy of the album.", "formats": [{"name": "Vinyl", "qty": "1"}]}"#.utf8)
    private func isUnknown(_ v: Verdict) -> Bool { if case .unknown = v { return true }; return false }

    func testMakingTheModelLeavesTheTokenStoreAlone() {
        let box = TokenBox("abc")
        _ = model(store: box.store)
        XCTAssertEqual(box.loads, 0, "the test host and a fresh launch must not touch the Keychain while the model is made")
    }

    func testCSVLiveNotesAreCheckedAgainAfterSixHoursWithAToken() async throws {
        StubProtocol.reset { _ in .init(body: Self.codeNotes) }
        let clock = ClockBox(Date())
        let m = try csvCrate(token: "abc", clock: clock)
        try await waitFor("the first live checks") { m.recordsToCheckLive.isEmpty }
        XCTAssertEqual(releaseCalls().count, 3)
        XCTAssertTrue(m.indexVerdict(m.records[0]).isConfirmed)

        clock.advance(5 * 3600)
        await m.refreshIfStale()
        XCTAssertEqual(releaseCalls().count, 3, "five hours: still fresh")

        clock.advance(2 * 3600)
        await m.refreshIfStale()
        XCTAssertEqual(releaseCalls().count, 6, "seven hours: each live note is checked again")
        XCTAssertTrue(m.recordsToCheckLive.isEmpty)
    }

    func testCSVLiveNotesGoAfterSixHoursWithoutAToken() async throws {
        StubProtocol.reset { _ in .init(body: Self.codeNotes) }
        let clock = ClockBox(Date())
        let box = TokenBox("abc")
        let m = try csvCrate(token: nil, store: box.store, clock: clock)
        try await waitFor("the live checks") { m.recordsToCheckLive.isEmpty }
        box.token = nil                                   // the token left the Keychain
        StubProtocol.reset { _ in .init(status: 401) }

        clock.advance(5 * 3600)
        await m.refreshIfStale()
        XCTAssertTrue(m.indexVerdict(m.records[0]).isConfirmed, "under six hours the note stays")

        clock.advance(2 * 3600)
        await m.refreshIfStale()
        XCTAssertTrue(StubProtocol.seen.isEmpty, "no token, no calls")
        XCTAssertTrue(m.records.allSatisfy { isUnknown(m.indexVerdict($0)) }, "old notes go, the records wait as not checked yet")
        XCTAssertTrue(m.notCheckedHint(reason: "Added").offerConnect)
        XCTAssertNil(m.refreshNotice)
    }

    func testANewIndexTakesOverFromLiveNotesItCovers() async throws {
        StubProtocol.reset { _ in .init(body: Self.codeNotes) }
        let m = try csvCrate(token: "abc")
        try await waitFor("the live checks") { m.recordsToCheckLive.isEmpty }
        XCTAssertTrue(m.indexVerdict(m.records[0]).isConfirmed)

        let src = FileManager.default.temporaryDirectory.appendingPathComponent("tiny-\(UUID().uuidString).sqlite")
        defer { try? FileManager.default.removeItem(at: src) }
        try Self.tinyIndex(at: src, max: 1002)            // covers 1001 and 1002, not 1003
        let bytes = try Data(contentsOf: src)
        StubProtocol.reset { _ in .init(body: bytes) }
        await m.updateIndex()
        XCTAssertNil(m.problem)
        let byID = Dictionary(uniqueKeysWithValues: m.records.map { ($0.id, m.indexVerdict($0)) })
        XCTAssertEqual(byID[1001], .noSign, "the index says no code, and the index now has the say")
        XCTAssertEqual(byID[1002], .noSign)
        XCTAssertTrue(byID[1003]?.isConfirmed == true, "still newer than the index: the live note stays")
    }

    func testACSVImportForgetsSavedCovers() throws {
        let covers = dir.appendingPathComponent("covers")
        try FileManager.default.createDirectory(at: covers, withIntermediateDirectories: true)
        for id in [1001, 55] { try Self.png().write(to: covers.appendingPathComponent("\(id).jpg")) }
        let m = model()
        m.loadCachedCovers()
        let csv = dir.appendingPathComponent("export.csv")
        try ImportAndFilingTests.csv.write(to: csv, atomically: true, encoding: .utf8)
        m.importCSV(csv)
        XCTAssertTrue(m.covers.isEmpty)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: covers.path), [])
    }

    func testOnlyWebLinksAreOpenedOrStored() {
        for ok in ["https://x.bandcamp.com/yum", "http://label.example/redeem", "HTTPS://Label.example", "  https://x.example/a  "] {
            XCTAssertNotNil(WebAddress.url(ok), ok)
        }
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "spotify:album:1", "https://", "ftp://x.example", "x.bandcamp.com/yum", "", "   "] {
            XCTAssertNil(WebAddress.url(bad), bad)
        }
        XCTAssertNil(WebAddress.url(nil))
    }

    func testTheExportFileIsNamedWithAGregorianDay() {
        let date = Date(timeIntervalSince1970: 1_796_644_800)   // 2026-12-07 12:00 UTC
        let utc = TimeZone(identifier: "UTC")!
        XCTAssertEqual(AppModel.exportFileName(on: date, timeZone: utc), "unsleeved-corrections-2026-12-07.jsonl")
        XCTAssertEqual(Correction.day(date, timeZone: utc), "2026-12-07")
    }

    // MARK: second review

    func testTicksWithNothingDueLeaveTheTokenStoreAlone() async throws {
        StubProtocol.reset { _ in .init(body: Self.codeNotes) }
        let clock = ClockBox(Date())
        let box = TokenBox("abc")
        let m = try csvCrate(token: nil, store: box.store, clock: clock)
        try await waitFor("the live checks") { m.recordsToCheckLive.isEmpty }
        box.loads = 0
        for _ in 0..<5 {                                  // five hours of ticks, every note still fresh
            clock.advance(3600)
            await m.refreshIfStale()
        }
        XCTAssertEqual(box.loads, 0, "nothing due: no Keychain read, so no prompt every minute")

        clock.advance(2 * 3600)                           // now the notes are old: one read, one round of checks
        await m.refreshIfStale()
        XCTAssertEqual(box.loads, 1)
        XCTAssertEqual(releaseCalls().count, 6)
    }

    func testTicksWithoutATokenNeverReadTheStore() async throws {
        StubProtocol.reset { _ in .init(status: 401) }
        let clock = ClockBox(Date())
        let box = TokenBox(nil)
        let m = try csvCrate(token: nil, store: box.store, clock: clock)
        XCTAssertEqual(m.recordsToCheckLive.count, 3, "unchecked, so they stay due")
        box.loads = 0
        for _ in 0..<10 { clock.advance(60); await m.refreshIfStale() }
        XCTAssertEqual(box.loads, 0, "the store already said there's no token")
        XCTAssertTrue(StubProtocol.seen.isEmpty)
    }

    func testARefusedQuietReReadDropsOldLiveNotes() async throws {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Self.tinyIndex(at: dir.appendingPathComponent("codes.sqlite"))
        StubProtocol.reset { req in
            if req.url?.path.hasPrefix("/releases/") == true { return .init(body: Self.codeNotes) }
            if req.url?.path == "/oauth/identity" { return .init(body: DiscogsJSON.identity) }
            return .init(body: DiscogsJSON.page(1, of: 1, items: 2, ids: [81, 82]))
        }
        let clock = ClockBox(Date())
        let m = model(token: "abc")
        m.clock = { clock.now }
        await m.connect(token: "abc")
        XCTAssertTrue(m.indexVerdict(m.records[0]).isConfirmed)

        StubProtocol.reset { _ in .init(status: 401) }
        clock.advance(7 * 3600)
        await m.refreshIfStale()
        XCTAssertEqual(m.refreshNotice, .needsToken)
        XCTAssertTrue(m.liveCheckRejected)
        XCTAssertTrue(m.records.allSatisfy { isUnknown(m.indexVerdict($0)) }, "notes older than six hours go")
        XCTAssertNil(m.problem)
    }

    func testFailedLiveChecksDontKeepNotesPastSixHours() async throws {
        StubProtocol.reset { _ in .init(body: Self.codeNotes) }
        let clock = ClockBox(Date())
        let m = try csvCrate(token: "abc", clock: clock)
        try await waitFor("the live checks") { m.recordsToCheckLive.isEmpty }

        StubProtocol.reset { _ in .init(status: 503) }
        clock.advance(7 * 3600)
        await m.refreshIfStale()
        XCTAssertEqual(releaseCalls().count, 3, "each was tried")
        XCTAssertTrue(m.records.allSatisfy { isUnknown(m.indexVerdict($0)) }, "Discogs didn't answer, so the old notes go")
        XCTAssertFalse(m.liveCheckRejected)
        XCTAssertNil(m.problem)
    }

    func testANewCSVImportChecksItsOwnRecordsWhileAnOldCheckIsStuck() async throws {
        let gate = Gate()
        defer { gate.open() }
        StubProtocol.reset { req in
            if req.url?.path == "/releases/1001" { gate.wait() }   // the first crate's check hangs here
            return .init(body: Self.codeNotes)
        }
        let m = try csvCrate(token: "abc")
        try await waitFor("the first check to start") { self.releaseCalls().count == 1 }

        let second = dir.appendingPathComponent("second.csv")
        try ImportAndFilingTests.csv.replacingOccurrences(of: ",100", with: ",200").write(to: second, atomically: true, encoding: .utf8)
        m.importCSV(second)
        gate.open()   // the old request may finish now; its answer belongs to a crate that's gone
        XCTAssertEqual(Set(m.records.map(\.id)), [2001, 2002, 2003])
        try await waitFor("the new crate's live checks") { m.recordsToCheckLive.isEmpty }
        XCTAssertTrue(m.records.allSatisfy { m.indexVerdict($0).isConfirmed })
    }

    // MARK: third review

    /// Collection 81 and 82 (both newer than the index) reads fine; release lookups get `releases`.
    private func stubAPI(releases: @escaping (URLRequest) -> StubProtocol.Reply) {
        StubProtocol.reset { req in
            if req.url?.path.hasPrefix("/releases/") == true { return releases(req) }
            if req.url?.path == "/oauth/identity" { return .init(body: DiscogsJSON.identity) }
            return .init(body: DiscogsJSON.page(1, of: 1, items: 2, ids: [81, 82]))
        }
    }

    private func apiCrate(clock: ClockBox) async throws -> AppModel {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Self.tinyIndex(at: dir.appendingPathComponent("codes.sqlite"))
        let m = model(token: "abc")
        m.clock = { clock.now }
        await m.connect(token: "abc")
        return m
    }

    func testAReReadDuringABackgroundLiveCheckLeavesLaterChecksWorking() async throws {
        let clock = ClockBox(Date())
        stubAPI { _ in .init(status: 503) }
        let m = try await apiCrate(clock: clock)
        XCTAssertEqual(m.recordsToCheckLive.count, 2, "Discogs didn't answer, so both wait")

        let gate = Gate()
        defer { gate.open() }
        stubAPI { _ in gate.wait(); return .init(status: 503) }
        clock.advance(16 * 60)
        let tick = Task { await m.refreshIfStale() }      // a background live check, hanging
        try await waitFor("the background check to start") { self.releaseCalls().count == 1 }

        stubAPI { _ in .init(status: 503) }
        await m.connect(token: "abc")                     // Refresh while it hangs
        gate.open()
        await tick.value

        stubAPI { _ in .init(body: Self.codeNotes) }
        clock.advance(16 * 60)
        await m.refreshIfStale()
        XCTAssertTrue(m.records.allSatisfy { m.indexVerdict($0).isConfirmed }, "later ticks still check live")
    }

    func testNotesGoAtSixHoursEvenBetweenQuietRetries() async throws {
        let clock = ClockBox(Date())
        stubAPI { _ in .init(status: 503) }
        let m = try await apiCrate(clock: clock)
        stubAPI { _ in .init(body: Self.codeNotes) }
        clock.advance(10 * 60)
        await m.refreshIfStale()
        XCTAssertTrue(m.records.allSatisfy { m.indexVerdict($0).isConfirmed })

        StubProtocol.reset { _ in .init(status: 500) }
        clock.advance(5 * 3600 + 51 * 60)                 // the crate is six hours old; its notes are not yet
        await m.refreshIfStale()
        XCTAssertEqual(m.refreshNotice, .couldNotRefresh)
        XCTAssertTrue(m.records.allSatisfy { m.indexVerdict($0).isConfirmed })

        clock.advance(10 * 60)                            // still inside the 15-minute wait, notes now past six hours
        await m.refreshIfStale()
        XCTAssertTrue(m.records.allSatisfy { isUnknown(m.indexVerdict($0)) })
    }

    func testOpeningACrateWithNothingDueLeavesTheTokenStoreAlone() async {
        stubDiscogs(ids: [41])
        let first = model(token: "abc")
        await first.connect(token: "abc")
        let box = TokenBox("abc")
        let reopened = model(store: box.store)
        await reopened.opened(now: Date())
        XCTAssertEqual(box.loads, 0, "fresh, and no index to be newer than: nothing to check")
    }

    func testAFailedFirstLiveRunWaitsFifteenMinutes() async throws {
        StubProtocol.reset { _ in .init(status: 503) }
        let clock = ClockBox(Date())
        let m = try csvCrate(token: "abc", clock: clock)
        try await waitFor("the first run") { self.releaseCalls().count == 3 }
        try await Task.sleep(nanoseconds: 100_000_000)
        clock.advance(60)
        await m.refreshIfStale()
        XCTAssertEqual(releaseCalls().count, 3, "a minute later: not yet")
        clock.advance(15 * 60)
        await m.refreshIfStale()
        XCTAssertEqual(releaseCalls().count, 6)
    }

    func testCopyNotePutsTheLineOnThePasteboardWithoutMarkingItSent() {
        let m = model()
        m.records = CollectionCSV.parse(ImportAndFilingTests.csv)
        let r = m.records[0]
        m.states[r.id] = RecordState(foundIt: true, spot: .card, redeemAt: "https://bandcamp.com/yum")
        m.copyDiscogsNote(r)
        XCTAssertEqual(NSPasteboard.general.string(forType: .string), m.discogsNote(r))
        XCTAssertNil(m.state(r).sentToDiscogs)
    }
}
