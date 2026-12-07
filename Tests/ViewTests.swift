import AppKit
import XCTest
@testable import Unsleeved

/// What the views promise: Discogs attribution, VoiceOver text, neutral snapshot numbers.
@MainActor
final class ViewTests: XCTestCase {
    func testAboutCreditsCarryTheDiscogsNotice() {
        let credits = AboutCredits.make()
        XCTAssertTrue(credits.string.contains(AppInfo.discogsNotice))
        XCTAssertTrue(credits.string.contains("Data provided by Discogs"))
        XCTAssertTrue(credits.string.contains("CC0"))
        var links: [String] = []
        credits.enumerateAttribute(.link, in: NSRange(location: 0, length: credits.length)) { v, _, _ in
            if let u = v as? URL { links.append(u.absoluteString) } else if let s = v as? String { links.append(s) }
        }
        XCTAssertTrue(links.contains { $0.hasPrefix("https://www.discogs.com") })
    }

    func testCoverCardReadsTitleArtistAndVerdict() {
        let r = Record(id: 5, masterID: nil, title: "Album", artist: "Artist", year: 2020, labels: [], formats: [],
                       formatSummary: "", coverURL: nil, dateAdded: nil)
        let d = Detection(kind: .notes, snippet: "Includes download card.", spots: [.card], redeemURL: nil, expiry: nil, bandcamp: false)
        let a = RecordCard.accessibilityText(record: r, verdict: .confirmed(d), state: RecordState())
        XCTAssertEqual(a.label, "Album, Artist")
        XCTAssertEqual(a.value, "Code confirmed")
        let done = RecordCard.accessibilityText(record: r, verdict: .confirmed(d), state: RecordState(redeemed: true))
        XCTAssertEqual(done.value, "Code confirmed, unsleeved")
    }

    func testSnapshotLoadingNumbersComeFromTheCollection() {
        let demo = Snapshotter.demoLoading(total: 50)
        XCTAssertEqual(demo.text, "Digging through your crates… 35 of 50")
        XCTAssertEqual(demo.progress, 0.49, accuracy: 0.001)
    }

    /// Find sits beside the standard Edit items instead of replacing them, and owns Command-F alone.
    func testEditMenuKeepsStandardItemsAndAddsFind() throws {
        let edit = try XCTUnwrap(NSApp.mainMenu?.items.first { $0.title == "Edit" }?.submenu)
        let titles = edit.items.map(\.title)
        for standard in ["Undo", "Cut", "Copy", "Paste", "Select All"] { XCTAssertTrue(titles.contains(standard), standard) }
        let commandF = edit.items.filter { $0.keyEquivalent == "f" && $0.keyEquivalentModifierMask == .command }
        XCTAssertEqual(commandF.map(\.title), ["Find…"])
    }

    func testThumbnailsShowInitialsNotATruncatedTitle() {
        XCTAssertEqual(CoverArt.initials("Boards of Canada"), "BC")
        XCTAssertEqual(CoverArt.initials("Björk"), "B")
        XCTAssertEqual(CoverArt.initials("The Testers (2)"), "TT")
        XCTAssertEqual(CoverArt.initials("Artist*"), "A")
        XCTAssertEqual(CoverArt.initials("!!!"), "♪")
        XCTAssertGreaterThan(CoverArt.smallestWithText, 44, "the contributions sheet's 44 pt thumbnails get initials")
    }
}
