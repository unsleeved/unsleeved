import XCTest
@testable import Unsleeved

/// The CSV a collector exports from Discogs (Collection, Export), and where a filed download lands.
final class ImportAndFilingTests: XCTestCase {
    static let csv = #"""
    Catalog#,Artist,Title,Label,Format,Rating,Released,release_id,CollectionFolder,Date Added,Collection Media Condition,Collection Sleeve Condition,Collection Notes
    PRT-001,The Testers (2),"Songs, Mostly",Partisan Records,"LP, Album",,2022,1001,Uncategorized,2026-11-02 10:00:00,,,
    ABC 12,Artist*,Plain Title,Small Label,"2xLP, Album, Ltd",,2019-05-03,1002,Uncategorized,2026-10-01 09:00:00,,,"note with ""quotes"""
    CD9,Some Band,On Disc,"Big Label, Sub Label",CD,,0,1003,Uncategorized,2026-09-01 08:00:00,,,

    """#

    func testParsesThreeRowExport() {
        let recs = CollectionCSV.parse(Self.csv)
        XCTAssertEqual(recs.map(\.id), [1001, 1002, 1003])

        XCTAssertEqual(recs[0].title, "Songs, Mostly")
        XCTAssertEqual(recs[0].artist, "The Testers")          // "(2)" disambiguation dropped
        XCTAssertEqual(recs[0].year, 2022)
        XCTAssertEqual(recs[0].mainLabel?.name, "Partisan Records")
        XCTAssertEqual(recs[0].mainLabel?.catno, "PRT-001")
        XCTAssertEqual(recs[0].formats.first?.name, "Vinyl")
        XCTAssertNil(recs[0].coverURL)
        XCTAssertEqual(recs[0].dateAdded, "2026-11-02 10:00:00")

        XCTAssertEqual(recs[1].artist, "Artist")                // "*" dropped
        XCTAssertEqual(recs[1].year, 2019)
        XCTAssertTrue(recs[1].isVinyl)

        XCTAssertNil(recs[2].year)                              // "0" means unknown
        XCTAssertEqual(recs[2].mainLabel?.name, "Big Label")    // first label only
        XCTAssertFalse(recs[2].isVinyl)
    }

    func testFilingPathIsArtistAlbumYear() {
        let lib = URL(fileURLWithPath: "/tmp/lib", isDirectory: true)
        let rec = Record(id: 1, masterID: nil, title: "Songs: Mostly", artist: "AC/DC", year: 2022, labels: [], formats: [],
                         formatSummary: "", coverURL: nil, dateAdded: nil)
        XCTAssertEqual(LibraryFiler.albumFolder(library: lib, record: rec).path, "/tmp/lib/AC-DC/Songs- Mostly (2022)")
        var noYear = rec; noYear.year = nil
        XCTAssertEqual(LibraryFiler.albumFolder(library: lib, record: noYear).lastPathComponent, "Songs- Mostly")
    }

    func testFilingCopiesAudioAndArtIntoTheAlbumFolder() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent("unsleeved-test-\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: root) }
        let download = root.appendingPathComponent("Download", isDirectory: true)
        try fm.createDirectory(at: download, withIntermediateDirectories: true)
        for name in ["01 One.flac", "02 Two.flac", "cover.jpg", "ignore.exe"] {
            try Data("x".utf8).write(to: download.appendingPathComponent(name))
        }
        let rec = Record(id: 1, masterID: nil, title: "Album", artist: "Artist", year: 2020, labels: [], formats: [],
                         formatSummary: "", coverURL: nil, dateAdded: nil)
        let library = root.appendingPathComponent("Library", isDirectory: true)

        let result = try LibraryFiler.file([download], record: rec, library: library)

        XCTAssertEqual(result.folder.path, library.appendingPathComponent("Artist/Album (2020)").path)
        XCTAssertEqual(result.audioFiles, 2)
        let filed = try fm.contentsOfDirectory(atPath: result.folder.path).sorted()
        XCTAssertEqual(filed, ["01 One.flac", "02 Two.flac", "cover.jpg"])
        XCTAssertTrue(fm.fileExists(atPath: download.appendingPathComponent("01 One.flac").path), "a code download is copied, not moved")
    }

    func testFilingWithoutAudioSaysSo() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent("unsleeved-test-\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: root) }
        try fm.createDirectory(at: root, withIntermediateDirectories: true)
        let pdf = root.appendingPathComponent("booklet.pdf")
        try Data("x".utf8).write(to: pdf)
        let rec = Record(id: 1, masterID: nil, title: "A", artist: "B", year: nil, labels: [], formats: [], formatSummary: "", coverURL: nil, dateAdded: nil)
        XCTAssertThrowsError(try LibraryFiler.file([pdf], record: rec, library: root.appendingPathComponent("L"))) { err in
            XCTAssertEqual(err.localizedDescription, "That download has no audio files in it.")
        }
    }
}
