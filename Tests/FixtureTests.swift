import XCTest
@testable import Unsleeved

/// The shared fixtures in `fixtures/` are what the Swift rules answer today. They are written by
/// `unsleeved-fixtures`; these tests fail when the rules move without the fixtures being regenerated.
final class FixtureTests: XCTestCase {
    private static let dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("fixtures", isDirectory: true)

    private func load(_ name: String) throws -> Any {
        try JSONSerialization.jsonObject(with: Data(contentsOf: Self.dir.appendingPathComponent(name)), options: [.fragmentsAllowed])
    }

    private func objects(_ json: Any?) throws -> [[String: Any]] {
        try XCTUnwrap(json as? [[String: Any]])
    }

    private func assertSame(_ actual: Any, _ expected: Any, _ what: @autoclosure () -> String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(FixtureJSON.canonical(actual), FixtureJSON.canonical(expected), what(), file: file, line: line)
    }

    func testDetectionFixtures() throws {
        let cases = try objects(load("detection.json"))
        XCTAssertGreaterThanOrEqual(cases.count, 80)
        for c in cases {
            let notes = c["notes"] as? String
            let formats = try FixtureJSON.decode([Detector.Format].self, c["formats"] as Any)
            assertSame(FixtureJSON.detectionCase(notes: notes, formats: formats), c, notes ?? "(no notes)")
        }
    }

    func testNotesFixtures() throws {
        let file = try XCTUnwrap(load("notes.json") as? [String: Any])
        let notes = try objects(file["discogsNote"])
        XCTAssertEqual(notes.count, 18)
        for c in notes {
            let spot = (c["spot"] as? String).flatMap(Spot.init(rawValue:))
            assertSame(FixtureJSON.discogsNoteCase(spot: spot, redeem: c["redeem"] as? String), c, "\(c)")
        }
        let addresses = try objects(file["addressNote"])
        XCTAssertEqual(addresses.count, 2)
        for c in addresses { assertSame(FixtureJSON.addressNoteCase(try XCTUnwrap(c["address"] as? String)), c, "\(c)") }
    }

    func testMarksFixtures() throws {
        let cases = try objects(load("marks.json"))
        XCTAssertEqual(cases.count, 48)
        for c in cases {
            let said = try FixtureJSON.verdict(from: XCTUnwrap(c["indexSaid"]))
            let state = c["state"] is NSNull ? nil : try FixtureJSON.state(from: XCTUnwrap(c["state"]))
            let record = try FixtureJSON.decode(Record.self, XCTUnwrap(c["record"]))
            assertSame(FixtureJSON.marksCase(indexSaid: said, state: state, record: record, on: FixtureJSON.date("2026-12-07")), c,
                       "\(c["indexSaid"] ?? "") with \(c["state"] ?? "")")
        }
    }

    func testVerdictFixtures() throws {
        let file = try XCTUnwrap(load("verdicts.json") as? [String: Any])
        let meta = try XCTUnwrap(file["meta"] as? [String: Any])
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID()).sqlite").path
        defer { try? FileManager.default.removeItem(atPath: path) }
        let sql = try String(contentsOf: Self.dir.appendingPathComponent("index-subset.sql"), encoding: .utf8)
        try SQLiteDB(path: path, readOnly: false).exec(sql)
        let index = try CodeIndex(path: path)
        XCTAssertEqual(meta["max_release_id"] as? Int, index.maxReleaseID)
        XCTAssertEqual(meta["dump"] as? String, index.dumpName)

        let cases = try objects(file["cases"])
        XCTAssertEqual(cases.count, 55)
        var kinds = Set<String>()
        for c in cases {
            let record = try FixtureJSON.decode(Record.self, XCTUnwrap(c["record"]))
            let answer = FixtureJSON.verdictCase(index: index, record: record)
            assertSame(answer, c, "release \(record.id)")
            kinds.insert(((answer["expected"] as? [String: Any])?["verdict"] as? [String: Any])?["type"] as? String ?? "")
        }
        XCTAssertEqual(kinds, ["confirmed", "likely", "noSign", "unknown"], "the cases cover every kind of verdict")
    }
}
