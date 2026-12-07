import XCTest
import SwiftUI
@testable import Unsleeved

final class DetectionTests: XCTestCase {
    private func d(_ notes: String, formats: [Detector.Format] = []) -> Detection? {
        Detector.detect(notes: notes, formats: formats)
    }

    // MARK: confirmed

    func testDownloadCardInsideInnerSleeve() throws {
        let r = try XCTUnwrap(d("Comes in a printed inner sleeve.\r\nIncludes download card with code for the full album."))
        XCTAssertEqual(r.kind, .notes)
        XCTAssertTrue(r.snippet.contains("download card"))
        XCTAssertTrue(r.spots.contains(.card))
    }

    func testStickerAndBandcampYum() throws {
        let r = try XCTUnwrap(d("Hype sticker on shrinkwrap. Bandcamp download code included on the sticker."))
        XCTAssertTrue(r.spots.contains(.sticker))
        XCTAssertTrue(r.bandcamp)
        XCTAssertEqual(r.redeemURL, "https://bandcamp.com/yum")
    }

    func testRedeemURLFromMarkup() throws {
        let r = try XCTUnwrap(d("Includes a digital download. Codes can be redeemed at [url=http://www.label.com/download]label.com/download[/url] until 31/12/2020."))
        XCTAssertEqual(r.redeemURL, "http://www.label.com/download")
        XCTAssertEqual(r.expiry, "31/12/2020")
        XCTAssertTrue(r.isExpired())
    }

    func testMarkupIsCleanedInSnippet() throws {
        let r = try XCTUnwrap(d("Includes MP3 download coupon from [l=Partisan Records]."))
        XCTAssertEqual(r.snippet, "Includes MP3 download coupon from Partisan Records.")
    }

    func testGermanFrenchJapanese() {
        XCTAssertNotNil(d("Mit Downloadcode für das komplette Album."))
        XCTAssertNotNil(d("Livré avec un code de téléchargement."))
        XCTAssertNotNil(d("ダウンロードコード付き"))
        XCTAssertNotNil(d("Incluye código de descarga."))
    }

    func testFileFormatCountsAsConfirmed() throws {
        let r = try XCTUnwrap(d("", formats: [.init(name: "Vinyl", qty: "1", text: nil, descriptions: ["LP"]),
                                              .init(name: "File", qty: "10", text: nil, descriptions: ["MP3", "Album"])]))
        XCTAssertEqual(r.kind, .format)
        XCTAssertTrue(r.snippet.contains("MP3"))
    }

    func testFormatTextMentioningDownload() {
        XCTAssertNotNil(d("", formats: [.init(name: "Vinyl", qty: "1", text: "incl. download", descriptions: ["LP"])]))
    }

    /// Real sentences from the December 2026 index. A place only counts when the sentence ties the code to it.
    func testSpotsFromRealNotes() {
        let cases: [(String, [Spot])] = [
            ("Includes 8 page booklet with download code.", [.booklet]),
            ("Comes with a lyric and credit inner sleeve, and MP3 download code.", []),
            ("Gatefold sleeve, printed inner sleeve and download code coupon", [.card]),
            ("Includes hype sticker and download code.", []),
            ("Sticker: Includes Free Download Code.", [.sticker]),
            ("Includes download card.", [.card]),
            ("Full colour, double-sided lyric insert & digital download code included.", []),
            ("Includes lyric insert and a download coupon for digital version of EP.", [.card]),
            ("Gatefold Vinyl with Download Card", [.card]),
            ("Download code printed on the inner sleeve.", [.innerSleeve]),
            ("The download code is on the back of the obi.", [.obi]),
            ("Usually there is a sticker on the front of the shrink-wrap that may differ between copies, and if the sticker is for 'We Are Vinyl\" a download card is included.", [.card]),
        ]
        for (text, expected) in cases {
            XCTAssertEqual(d(text)?.spots, expected, text)
        }
    }

    // MARK: not a code

    func testTrackNamedDownloadIsNotACode() {
        XCTAssertNil(d("On the promo of this the tracks are named 'Download' & 'Darkilla' respectively"))
    }

    func testDownloadStoreForTitlesIsNotACode() {
        XCTAssertNil(d("Track titles taken from Noise X-change download store"))
    }

    func testMissingCardIsNotConfirmed() {
        XCTAssertNil(d("Download card not included with this copy."))
        XCTAssertNil(d("This version does not include a download code."))
    }

    /// Real false positives from the December 2026 dump sample.
    func testAvailableElsewhereIsNotACode() {
        XCTAssertNil(d("In 2003 this audio was available for free mp3 download from the V/Vm website."))
        XCTAssertNil(d("Currently available as clean 320 kbps MP3 free download from the artist's dropbox."))
        XCTAssertNil(d("Also available in MP3, free download from the Multivac website."))
        // …but a code that is included still counts, even when the sentence says "available".
        XCTAssertNotNil(d("Includes a download code, also available on Bandcamp."))
    }

    func testBarcodeAndPostcardAlone() {
        XCTAssertNil(d("Barcode printed on back. Comes with a postcard."))
    }

    // MARK: helpers

    func testCSVParsesQuotedFields() {
        let csv = "Catalog#,Artist,Title,Label,Format,Rating,Released,release_id,CollectionFolder,Date Added\n" +
            "\"TSR209\",\"Lite\",\"Multiple\",\"Topshelf Records (2)\",\"LP, Album\",,2019,14149147,Uncategorized,2026-05-08 10:00:00\n" +
            "\"X, 1\",\"A \"\"B\"\" C\",\"T\",\"L\",\"LP\",,0,42,Uncategorized,\n"
        let rows = CollectionCSV.parse(csv)
        XCTAssertEqual(rows.count, 2)
        XCTAssertEqual(rows[0].id, 14149147)
        XCTAssertEqual(rows[0].year, 2019)
        XCTAssertEqual(rows[0].mainLabel?.name, "Topshelf Records (2)")
        XCTAssertEqual(rows[1].artist, "A \"B\" C")
        XCTAssertNil(rows[1].year)
    }

    func testLibraryFilingCopiesAudioIntoArtistAlbum() throws {
        let fm = FileManager.default
        let tmp = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let dl = tmp.appendingPathComponent("Lite - Multiple")
        try fm.createDirectory(at: dl, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: dl.appendingPathComponent("01 Lite - Multiple.flac"))
        try Data("x".utf8).write(to: dl.appendingPathComponent("cover.jpg"))
        try Data("x".utf8).write(to: dl.appendingPathComponent("ignore.exe"))
        let zip = tmp.appendingPathComponent("Lite - Multiple.zip")
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        p.arguments = ["-c", "-k", "--keepParent", dl.path, zip.path]
        try p.run(); p.waitUntilExit()

        let record = Record(id: 1, masterID: nil, title: "Multiple", artist: "Lite", year: 2019, labels: [], formats: [],
                            formatSummary: "", coverURL: nil, dateAdded: nil)
        let lib = tmp.appendingPathComponent("Library")
        let res = try LibraryFiler.file([zip], record: record, library: lib)
        XCTAssertEqual(res.folder.path, lib.appendingPathComponent("Lite/Multiple (2019)").path)
        XCTAssertEqual(res.audioFiles, 1)
        let names = try fm.contentsOfDirectory(atPath: res.folder.path).sorted()
        XCTAssertEqual(names, ["01 Lite - Multiple.flac", "cover.jpg"])
        XCTAssertTrue(fm.fileExists(atPath: zip.path), "the original download stays put")
        XCTAssertEqual(LibraryFiler.suggestions(in: tmp, for: record).map(\.lastPathComponent), ["Lite - Multiple.zip"])
        try? fm.removeItem(at: tmp)
    }

    func testOwnRipMovesIntoLibrary() throws {
        let fm = FileManager.default
        let tmp = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let rip = tmp.appendingPathComponent("my rip")
        try fm.createDirectory(at: rip, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: rip.appendingPathComponent("A1 Ghost Dance.flac"))
        try Data("x".utf8).write(to: rip.appendingPathComponent("rip notes.rtf"))   // not audio: stays, so the folder stays
        let record = Record(id: 2, masterID: nil, title: "Multiple", artist: "Lite", year: 2019, labels: [], formats: [],
                            formatSummary: "", coverURL: nil, dateAdded: nil)
        let lib = tmp.appendingPathComponent("Library")
        let res = try LibraryFiler.file([rip], record: record, library: lib, move: true)
        XCTAssertEqual(try fm.contentsOfDirectory(atPath: res.folder.path), ["A1 Ghost Dance.flac"])
        XCTAssertFalse(fm.fileExists(atPath: rip.appendingPathComponent("A1 Ghost Dance.flac").path), "moved, not copied")
        XCTAssertTrue(fm.fileExists(atPath: rip.appendingPathComponent("rip notes.rtf").path))
        try? fm.removeItem(at: tmp)
    }
}

final class CorrectionTests: XCTestCase {
    let lite = Record(id: 14149147, masterID: 1599412, title: "Multiple", artist: "Lite", year: 2019,
                      labels: [.init(id: 193702, name: "Topshelf Records (2)", catno: "TSR209")], formats: [],
                      formatSummary: "Vinyl, LP, Album", coverURL: nil, dateAdded: nil)

    func testWhatCountsAsNews() {
        let found = RecordState(foundIt: true), none = RecordState(foundIt: false)
        let d = Detection(kind: .notes, snippet: "x", spots: [], redeemURL: nil, expiry: nil, bandcamp: false)
        XCTAssertTrue(Correction.isNews(found, indexSaid: .noSign))
        XCTAssertTrue(Correction.isNews(found, indexSaid: .likely(reason: "")))
        XCTAssertFalse(Correction.isNews(found, indexSaid: .confirmed(d)))
        XCTAssertTrue(Correction.isNews(none, indexSaid: .confirmed(d)))
        XCTAssertFalse(Correction.isNews(none, indexSaid: .noSign))
        XCTAssertFalse(Correction.isNews(RecordState(), indexSaid: .noSign))
    }

    /// What we ask collectors to paste into Discogs must come back from the next index with the same spot and link.
    func testDiscogsNoteReadsBack() throws {
        for spot in [Spot?.none] + Spot.allCases.map(Optional.some) {
            let line = Correction.discogsNote(spot: spot, redeem: "https://bandcamp.com/yum")
            let d = try XCTUnwrap(Detector.detect(notes: line, formats: []), line)
            XCTAssertEqual(d.spots, spot.map { [$0] } ?? [], line)
            XCTAssertEqual(d.redeemURL, "https://bandcamp.com/yum", line)
        }
    }

    /// An address added to notes that already mention a code comes back as the redeem link.
    func testAddressNoteReadsBack() throws {
        let url = "https://www.myplaydigital.com"
        let alone = try XCTUnwrap(Detector.detect(notes: Correction.addressNote(url), formats: []))
        XCTAssertEqual(alone.redeemURL, url)
        let added = try XCTUnwrap(Detector.detect(notes: "Includes a download code for a digital copy of the album.\r\n" + Correction.addressNote(url), formats: []))
        XCTAssertEqual(added.redeemURL, url)
    }

    func testAddressIsNewsOnlyWhenDiscogsLacksIt() {
        var s = RecordState(); s.redeemAt = "https://bandcamp.com/yum"
        let without = Detection(kind: .notes, snippet: "x", spots: [], redeemURL: nil, expiry: nil, bandcamp: false)
        let with = Detection(kind: .notes, snippet: "x", spots: [], redeemURL: "https://a.example", expiry: nil, bandcamp: false)
        XCTAssertTrue(Correction.isNews(s, indexSaid: .confirmed(without)))
        XCTAssertFalse(Correction.isNews(s, indexSaid: .confirmed(with)))
        XCTAssertTrue(Correction(record: lite, state: s, indexSaid: .confirmed(without)).has_code)
    }

    func testCorrectionCarriesReleaseDataOnly() throws {
        var s = RecordState(foundIt: true); s.spot = .card; s.redeemAt = "https://bandcamp.com/yum"
        let c = Correction(record: lite, state: s, indexSaid: .noSign)
        let json = try XCTUnwrap(String(data: JSONEncoder().encode(c), encoding: .utf8))
        XCTAssertTrue(json.contains("\"release_id\":14149147"))
        XCTAssertTrue(json.contains("\"spot\":\"card\""))
        XCTAssertFalse(json.contains("user"))
        let d = Correction.detection(from: s)
        XCTAssertEqual(d.kind, .collector)
        XCTAssertTrue(d.bandcamp)
        XCTAssertEqual(d.spots, [.card])
    }
}

final class VinylLookTests: XCTestCase {
    func testRealFormatTexts() {
        XCTAssertEqual(VinylLook.parse("Red Satin").satin, true)
        XCTAssertEqual(VinylLook.parse("Yellow Translucent").translucent, true)
        XCTAssertEqual(VinylLook.parse("Pink And Purpled Mixed").kind, .marble)
        XCTAssertEqual(VinylLook.parse("Pink And Purpled Mixed").colors.count, 2)
        XCTAssertEqual(VinylLook.parse("Gray Translucent w/ Black Smoke").kind, .marble)
        XCTAssertEqual(VinylLook.parse("Black/White Splatter").kind, .splatter)
        XCTAssertEqual(VinylLook.parse("180g, Clear Salmonpink").colors, [Color(hex: 0xF4A08A)])
        XCTAssertEqual(VinylLook.parse("Red Labels"), .black)
        XCTAssertEqual(VinylLook.parse("Gatefold, 180 gram"), .black)
        XCTAssertEqual(VinylLook.parse("Pitman Pressing"), .black)
        XCTAssertEqual(VinylLook.parse(nil, descriptions: ["LP", "Picture Disc"]).kind, .picture)
        XCTAssertTrue(VinylLook.parse("Clear").translucent)
    }
}
