import XCTest
@testable import Unsleeved

/// Answers every request from a handler instead of the network.
final class StubProtocol: URLProtocol {
    struct Reply { var status = 200; var headers: [String: String] = [:]; var body = Data() }
    nonisolated(unsafe) static var handler: (URLRequest) -> Reply = { _ in Reply(status: 500) }
    nonisolated(unsafe) static var requests: [URLRequest] = []
    private static let lock = NSLock()

    static func reset(_ h: @escaping (URLRequest) -> Reply) {
        lock.lock(); defer { lock.unlock() }
        handler = h; requests = []
    }
    static var seen: [URLRequest] { lock.lock(); defer { lock.unlock() }; return requests }

    static func session() -> URLSession {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [StubProtocol.self]
        return URLSession(configuration: c)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.lock.lock()
        Self.requests.append(request)
        let h = Self.handler
        Self.lock.unlock()
        let r = h(request)
        guard let url = request.url, let resp = HTTPURLResponse(url: url, statusCode: r.status, httpVersion: "HTTP/1.1", headerFields: r.headers) else { return }
        client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: r.body)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

/// Collects what the client waited for, without waiting.
final class Waits: @unchecked Sendable {
    private let lock = NSLock()
    private var _slept: [TimeInterval] = [], _told: [Int] = []
    var slept: [TimeInterval] { lock.lock(); defer { lock.unlock() }; return _slept }
    var told: [Int] { lock.lock(); defer { lock.unlock() }; return _told }
    func sleep(_ t: TimeInterval) { lock.lock(); _slept.append(t); lock.unlock() }
    func tell(_ s: Int) { lock.lock(); _told.append(s); lock.unlock() }
}

enum DiscogsJSON {
    static func page(_ page: Int, of pages: Int, items: Int, ids: [Int]) -> Data {
        let releases = ids.map { id in
            """
            {"id": \(id), "date_added": "2026-11-0\(id % 9 + 1)T10:00:00-08:00", "basic_information": {
              "id": \(id), "master_id": 0, "title": "Title \(id)", "year": 2021,
              "cover_image": "https://i.discogs.test/\(id).jpg",
              "artists": [{"name": "Artist (2)"}],
              "labels": [{"id": 7, "name": "Label", "catno": "L-\(id)"}],
              "formats": [{"name": "Vinyl", "qty": "1", "descriptions": ["LP", "Album"]}]
            }}
            """
        }
        return Data("""
        {"pagination": {"page": \(page), "pages": \(pages), "items": \(items), "per_page": 100},
         "releases": [\(releases.joined(separator: ","))]}
        """.utf8)
    }
    static let identity = Data(#"{"id": 1, "username": "tester"}"#.utf8)
}

final class DiscogsClientTests: XCTestCase {
    private func client(_ waits: Waits = Waits()) -> DiscogsClient {
        DiscogsClient(token: "abc", session: StubProtocol.session(), spacing: 0,
                      sleep: { waits.sleep($0) }, onWait: { waits.tell($0) })
    }

    func testReadsEveryPageOfTheCollection() async throws {
        StubProtocol.reset { req in
            let page = URLComponents(url: req.url!, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "page" }?.value
            return page == "1" ? .init(body: DiscogsJSON.page(1, of: 2, items: 3, ids: [11, 12]))
                               : .init(body: DiscogsJSON.page(2, of: 2, items: 3, ids: [13]))
        }
        let progress = Waits()
        let recs = try await client().collection(user: "tester") { done, total in progress.tell(done * 1000 + total) }

        XCTAssertEqual(recs.map(\.id), [11, 12, 13])
        XCTAssertEqual(recs[0].artist, "Artist")
        XCTAssertEqual(recs[0].mainLabel?.catno, "L-11")
        XCTAssertEqual(recs[0].coverURL, "https://i.discogs.test/11.jpg")
        XCTAssertNil(recs[0].masterID)
        XCTAssertEqual(progress.told, [2003, 3003])

        let seen = StubProtocol.seen
        XCTAssertEqual(seen.count, 2)
        XCTAssertEqual(seen.map { $0.url?.path }, ["/users/tester/collection/folders/0/releases", "/users/tester/collection/folders/0/releases"])
        XCTAssertTrue(seen[0].value(forHTTPHeaderField: "User-Agent")?.hasPrefix("Unsleeved/") == true)
        XCTAssertEqual(seen[0].value(forHTTPHeaderField: "Authorization"), "Discogs token=abc")
    }

    func testRateLimitWaitsAMinuteSaysSoAndRetries() async throws {
        var calls = 0
        StubProtocol.reset { _ in
            calls += 1
            return calls == 1 ? .init(status: 429) : .init(body: DiscogsJSON.identity)
        }
        let waits = Waits()
        let name = try await client(waits).username()
        XCTAssertEqual(name, "tester")
        XCTAssertEqual(StubProtocol.seen.count, 2)
        XCTAssertTrue(waits.slept.contains(60))
        XCTAssertEqual(waits.told, [60])
    }

    func testRateLimitGivesUpAfterAFewTries() async {
        StubProtocol.reset { _ in .init(status: 429) }
        let waits = Waits()
        do {
            _ = try await client(waits).username()
            XCTFail("should give up")
        } catch let e as DiscogsClient.APIError {
            XCTAssertEqual(e.status, 429)
        } catch { XCTFail("\(error)") }
        XCTAssertEqual(StubProtocol.seen.count, DiscogsClient.maxRateLimitRetries + 1)
        XCTAssertEqual(waits.told.count, DiscogsClient.maxRateLimitRetries)
    }

    func testAlmostOutOfRequestsPausesAndSaysSo() async throws {
        StubProtocol.reset { _ in .init(headers: ["X-Discogs-Ratelimit-Remaining": "1"], body: DiscogsJSON.identity) }
        let waits = Waits()
        _ = try await client(waits).username()
        XCTAssertEqual(waits.told, [30])
    }

    func testBadTokenIsAFriendlyError() async {
        StubProtocol.reset { _ in .init(status: 401, body: Data(#"{"message": "You must authenticate to access this resource."}"#.utf8)) }
        do {
            _ = try await client().username()
            XCTFail("should throw")
        } catch let e as DiscogsClient.APIError {
            XCTAssertEqual(e.status, 401)
            XCTAssertTrue(e.localizedDescription.contains("token"))
            XCTAssertFalse(e.localizedDescription.contains("authenticate"))
        } catch { XCTFail("\(error)") }
    }

    func testAPIErrorNeverShowsTheResponseBody() {
        for status in [401, 404, 500, 503] {
            let text = DiscogsClient.APIError(status: status, body: "<html>secret server text</html>").localizedDescription
            XCTAssertFalse(text.contains("secret"), "status \(status): \(text)")
            XCTAssertFalse(text.contains("<html>"), "status \(status): \(text)")
        }
    }
}
