import XCTest
@testable import Unsleeved

/// Reading the "valid until" date from release notes. Dates are local midnight, like the web port's `new Date(y, m, d)`.
final class ExpiryTests: XCTestCase {
    private static let gregorian: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = .current; return c }()

    private func day(_ y: Int, _ m: Int, _ d: Int, hour: Int = 0) -> Date {
        Self.gregorian.date(from: DateComponents(year: y, month: m, day: d, hour: hour))!
    }

    private func expired(_ expiry: String, on now: Date) -> Bool {
        Detection(kind: .notes, snippet: "x", spots: [], redeemURL: nil, expiry: expiry, bandcamp: false).isExpired(now: now)
    }

    func testTwoDigitYearsMeanThisCentury() {
        XCTAssertEqual(Detector.parseDate("8.12.26"), day(2026, 12, 8))
        XCTAssertEqual(Detector.parseDate("8-12-26"), day(2026, 12, 8))
        XCTAssertEqual(Detector.parseDate("8/12/99"), day(2099, 12, 8))
        XCTAssertEqual(Detector.parseDate("31/12/20"), day(2020, 12, 31))
    }

    func testFourDigitYearsAsWrittenDayFirst() {
        XCTAssertEqual(Detector.parseDate("08/12/2026"), day(2026, 12, 8))
        XCTAssertEqual(Detector.parseDate("8.12.2026"), day(2026, 12, 8))
        XCTAssertEqual(Detector.parseDate("31/12/2020"), day(2020, 12, 31))
        XCTAssertEqual(Detector.parseDate("2026-12-08"), day(2026, 12, 8))
    }

    func testMonthFirstOnlyWhenDayFirstIsImpossible() {
        XCTAssertEqual(Detector.parseDate("12/31/20"), day(2020, 12, 31))
        XCTAssertEqual(Detector.parseDate("3.15.2013"), day(2013, 3, 15))
        XCTAssertEqual(Detector.parseDate("12-31-18"), day(2018, 12, 31))
        // Ambiguous stays day first.
        XCTAssertEqual(Detector.parseDate("5/6/20"), day(2020, 6, 5))
        XCTAssertEqual(Detector.parseDate("12/11/20"), day(2020, 11, 12))
        // Neither reading is a real date.
        XCTAssertNil(Detector.parseDate("2/30/20"))
        XCTAssertNil(Detector.parseDate("13/31/20"))
        XCTAssertNil(Detector.parseDate("12/32/20"))
        XCTAssertNil(Detector.parseDate("12/31/1985"))
    }

    func testWordedDates() {
        XCTAssertEqual(Detector.parseDate("31st December, 2026"), day(2026, 12, 31))
        XCTAssertEqual(Detector.parseDate("31 Dec 2026"), day(2026, 12, 31))
        XCTAssertEqual(Detector.parseDate("December 31st, 2026"), day(2026, 12, 31))
        XCTAssertEqual(Detector.parseDate("Sept 3 2026"), day(2026, 9, 3))
        // A month or a year alone means the end of it.
        XCTAssertEqual(Detector.parseDate("December 2026"), day(2027, 1, 1))
        XCTAssertEqual(Detector.parseDate("Dec. 2026"), day(2027, 1, 1))
        XCTAssertEqual(Detector.parseDate("2026"), day(2027, 1, 1))
    }

    func testNonsenseIsNotADate() {
        for s in ["31.2.2026", "13.13.26", "0.5.26", "8.12.0026", "1.1.1985", "1985", "Smarch 2026", "soon", "", "8.12", "2026-13-01", "8.12/26", "Decade 2026",
                  "2026/12/08", "2026.12.08", "31 Dec 26", "31 Dezember 2026"] {
            XCTAssertNil(Detector.parseDate(s), s)
        }
    }

    func testExpiredOnlyWhenTheDateHasPassed() {
        let now = day(2026, 12, 7, hour: 12)
        XCTAssertFalse(expired("8.12.26", on: now), "8 Dec 2026 is tomorrow, not year 8")
        XCTAssertTrue(expired("8.12.26", on: day(2026, 12, 9)))
        XCTAssertFalse(expired("8/12/99", on: now))
        XCTAssertTrue(expired("6.12.26", on: now))
        XCTAssertTrue(expired("7.12.26", on: now), "the day itself counts as over once it has started, like the web port")
        XCTAssertFalse(expired("December 2026", on: now))
        XCTAssertFalse(expired("not a date", on: now))
        XCTAssertFalse(expired("1.1.1985", on: now), "an unreadable date is not expired")
    }

    /// The user's Region may use another calendar. "2026" in the notes is still the Gregorian year.
    func testOtherCalendarsGiveTheSameAnswers() {
        let now = day(2026, 12, 7, hour: 12)
        let cases = ["8.12.26", "8/12/99", "12/31/20", "31st December, 2026", "December 2026", "2026", "2025", "6.12.26", "soon"]
        for id in [Calendar.Identifier.buddhist, .japanese, .islamicUmmAlQura] {
            var other = Calendar(identifier: id)
            other.timeZone = .current
            for s in cases {
                XCTAssertEqual(Detector.parseDate(s, calendar: other), Detector.parseDate(s, calendar: Self.gregorian), "\(id) \(s)")
                let d = Detection(kind: .notes, snippet: "x", spots: [], redeemURL: nil, expiry: s, bandcamp: false)
                XCTAssertEqual(d.isExpired(now: now, calendar: other), d.isExpired(now: now, calendar: Self.gregorian), "\(id) \(s)")
            }
        }
    }
}
