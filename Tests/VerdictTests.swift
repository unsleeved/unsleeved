import XCTest
@testable import Unsleeved

final class VerdictTests: XCTestCase {
    var index: CodeIndex!
    var path: String!

    override func setUpWithError() throws {
        path = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).sqlite").path
        let db = try SQLiteDB(path: path, readOnly: false)
        try db.exec("""
        CREATE TABLE codes(id INTEGER PRIMARY KEY, master_id INTEGER, label_id INTEGER, label_name TEXT, year INTEGER,
          kind TEXT, snippet TEXT, spots TEXT, redeem TEXT, expiry TEXT, bandcamp INTEGER);
        CREATE TABLE label_year(label_id INTEGER, label_name TEXT, year INTEGER, vinyl INTEGER, coded INTEGER);
        CREATE TABLE master_codes(master_id INTEGER PRIMARY KEY, coded INTEGER);
        CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
        INSERT INTO codes VALUES(100, 9, 1, 'Partisan Records', 2022, 'notes', 'Includes download card.', 'card', 'https://bandcamp.com/yum', NULL, 1);
        INSERT INTO master_codes VALUES(9, 1);
        INSERT INTO label_year VALUES(1, 'Partisan Records', 2022, 10, 9);
        INSERT INTO meta VALUES('max_release_id', '5000'), ('dump', 'December 2026'), ('codes', '1');
        """)
        index = try CodeIndex(path: path)
    }

    override func tearDown() { try? FileManager.default.removeItem(atPath: path) }

    private func rec(_ id: Int, master: Int? = nil, label: String = "Partisan Records", labelID: Int? = nil, year: Int? = 2022) -> Record {
        Record(id: id, masterID: master, title: "T", artist: "A", year: year,
               labels: [.init(id: labelID, name: label, catno: nil)], formats: [], formatSummary: "Vinyl", coverURL: nil, dateAdded: nil)
    }

    func testConfirmedFromIndex() {
        let v = index.verdict(for: rec(100))
        XCTAssertTrue(v.isConfirmed)
        XCTAssertEqual(v.detection?.spots, [.card])
        XCTAssertEqual(v.detection?.redeemURL, "https://bandcamp.com/yum")
    }

    func testLikelyFromSameMaster() {
        guard case .likely(let reason) = index.verdict(for: rec(200, master: 9, label: "Other")) else { return XCTFail() }
        XCTAssertTrue(reason.contains("Another vinyl pressing"))
    }

    func testLikelyFromLabelYearByName() {
        guard case .likely(let reason) = index.verdict(for: rec(201)) else { return XCTFail() }
        XCTAssertEqual(reason, "Partisan Records put a code in 9 of its 10 vinyl releases in 2022.")
    }

    func testOldPressingIsNoSign() {
        XCTAssertEqual(index.verdict(for: rec(202, master: 9, year: 1984)), .noSign)
    }

    func testNewerThanIndexIsUnknown() {
        guard case .unknown = index.verdict(for: rec(9_999)) else { return XCTFail() }
    }
}

final class ArtistTests: XCTestCase {
    func testDuplicateArtistsCollapse() {
        XCTAssertEqual(Detector.joinArtists(["Masayoshi Takanaka", "Masayoshi Takanaka"]), "Masayoshi Takanaka")
        XCTAssertEqual(Detector.joinArtists(["Simon", "Garfunkel"]), "Simon & Garfunkel")
    }
}

final class RedeemHostTests: XCTestCase {
    func testHostsComeFromTheLabelsOwnNotes() throws {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).sqlite").path
        defer { try? FileManager.default.removeItem(atPath: path) }
        let db = try SQLiteDB(path: path, readOnly: false)
        try db.exec("""
        CREATE TABLE codes(id INTEGER PRIMARY KEY, master_id INTEGER, label_id INTEGER, label_name TEXT, year INTEGER,
          kind TEXT, snippet TEXT, spots TEXT, redeem TEXT, expiry TEXT, bandcamp INTEGER);
        CREATE TABLE label_year(label_id INTEGER, label_name TEXT, year INTEGER, vinyl INTEGER, coded INTEGER);
        CREATE TABLE master_codes(master_id INTEGER PRIMARY KEY, coded INTEGER);
        CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
        INSERT INTO codes VALUES(1, NULL, 7, 'RCA', 2016, 'notes', 'x', '', 'https://www.myplaydigital.com/a', NULL, 0);
        INSERT INTO codes VALUES(2, NULL, 7, 'RCA', 2017, 'notes', 'x', '', 'https://www.myplaydigital.com/b', NULL, 0);
        INSERT INTO codes VALUES(3, NULL, 7, 'RCA', 2018, 'notes', 'x', '', 'https://bandcamp.com/yum', NULL, 1);
        INSERT INTO codes VALUES(4, NULL, 8, 'Other', 2018, 'notes', 'x', '', 'https://other.example', NULL, 0);
        INSERT INTO meta VALUES('codes', '4');
        """)
        let index = try CodeIndex(path: path)
        let hosts = index.labelRedeemHosts(labelID: 7, name: "RCA")
        XCTAssertEqual(hosts.map(\.host), ["myplaydigital.com", "bandcamp.com"])
        XCTAssertEqual(hosts.first?.releases, 2)
        XCTAssertEqual(hosts.last?.url, "https://bandcamp.com/yum")
        XCTAssertTrue(index.labelRedeemHosts(labelID: 99, name: "Nobody").isEmpty)
    }
}
