import Foundation

/// Files a redeemed download into the music library folder that Roon watches: Library/Artist/Album (Year)/.
enum LibraryFiler {
    static let audioExtensions: Set<String> = ["flac", "m4a", "alac", "mp3", "wav", "aiff", "aif", "ogg", "opus", "aac"]
    static let keepExtensions: Set<String> = ["jpg", "jpeg", "png", "pdf", "cue", "log", "txt"]

    struct Result {
        let folder: URL
        let audioFiles: Int
    }

    enum FilerError: LocalizedError {
        /// unzipFailed keeps ditto's own words for debugging; people see a plain sentence.
        case noAudio, unzipFailed(String)
        var errorDescription: String? {
            switch self {
            case .noAudio: return "That download has no audio files in it."
            case .unzipFailed: return "We couldn't open that zip. It may still be downloading or be damaged. Download it again and try once more."
            }
        }
    }

    static func safeName(_ s: String) -> String {
        let bad = CharacterSet(charactersIn: "/:\\?%*|\"<>").union(.controlCharacters)
        let t = s.components(separatedBy: bad).joined(separator: "-").trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? "Unknown" : String(t.prefix(120))
    }

    static func albumFolder(library: URL, record: Record) -> URL {
        let album = record.year.map { "\(record.title) (\($0))" } ?? record.title
        return library.appendingPathComponent(safeName(record.artist), isDirectory: true)
            .appendingPathComponent(safeName(album), isDirectory: true)
    }

    /// Accepts a .zip, a folder or loose audio files and puts the audio (and cover/booklet) into the album folder.
    /// move: false copies (a code download stays in Downloads). move: true is for the collector's own rips: the files
    /// move into the library, and a zip or emptied folder goes to the Trash once its audio is safely filed.
    static func file(_ sources: [URL], record: Record, library: URL, move: Bool = false) throws -> Result {
        let fm = FileManager.default
        let staging = fm.temporaryDirectory.appendingPathComponent("unsleeved-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: staging) }

        var files: [URL] = []
        for src in sources {
            if src.pathExtension.lowercased() == "zip" {
                let out = staging.appendingPathComponent(UUID().uuidString)
                try unzip(src, to: out)
                files += allFiles(in: out)
            } else if (try? src.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true {
                files += allFiles(in: src)
            } else {
                files.append(src)
            }
        }
        let audio = files.filter { audioExtensions.contains($0.pathExtension.lowercased()) }
        guard !audio.isEmpty else { throw FilerError.noAudio }
        let extras = files.filter { keepExtensions.contains($0.pathExtension.lowercased()) }

        let dest = albumFolder(library: library, record: record)
        try fm.createDirectory(at: dest, withIntermediateDirectories: true)
        for f in audio + extras {
            let target = dest.appendingPathComponent(f.lastPathComponent)
            if target.standardizedFileURL == f.standardizedFileURL { continue }
            if fm.fileExists(atPath: target.path) { try fm.removeItem(at: target) }
            if move { try fm.moveItem(at: f, to: target) } else { try fm.copyItem(at: f, to: target) }
        }
        if move {
            for src in sources {
                let isDir = (try? src.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
                if src.pathExtension.lowercased() == "zip" || (isDir && allFiles(in: src).allSatisfy { $0.lastPathComponent == ".DS_Store" }) {
                    try? fm.trashItem(at: src, resultingItemURL: nil)
                }
            }
        }
        return Result(folder: dest, audioFiles: audio.count)
    }

    static func allFiles(in dir: URL) -> [URL] {
        guard let e = FileManager.default.enumerator(at: dir, includingPropertiesForKeys: [.isRegularFileKey]) else { return [] }
        return e.compactMap { $0 as? URL }.filter {
            (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true && !$0.path.contains("__MACOSX")
        }
    }

    static func unzip(_ zip: URL, to out: URL) throws {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        p.arguments = ["-x", "-k", zip.path, out.path]
        let err = Pipe()
        p.standardError = err
        try p.run()
        p.waitUntilExit()
        guard p.terminationStatus == 0 else {
            throw FilerError.unzipFailed(String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? "")
        }
    }

    /// Recent zips in a folder (Downloads) whose name looks like this record. Bandcamp names them "Artist - Album.zip".
    static func suggestions(in folder: URL, for record: Record, maxAgeDays: Double = 30) -> [URL] {
        let fm = FileManager.default
        guard let items = try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey]) else { return [] }
        let cutoff = Date().addingTimeInterval(-maxAgeDays * 86400)
        let a = normalize(record.artist), t = normalize(record.title)
        return items.filter { url in
            guard url.pathExtension.lowercased() == "zip" || audioExtensions.contains(url.pathExtension.lowercased()) else { return false }
            let date = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            guard date > cutoff else { return false }
            let n = normalize(url.deletingPathExtension().lastPathComponent)
            return (!t.isEmpty && n.contains(t)) && (a.isEmpty || n.contains(a) || t.count > 6)
        }
    }

    static func normalize(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
            .replacingOccurrences(of: #"[^a-z0-9]+"#, with: "", options: .regularExpression)
    }
}
