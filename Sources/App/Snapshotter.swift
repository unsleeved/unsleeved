#if DEBUG
import AppKit
import SwiftUI

/// Renders each screen to a PNG, for the README and for review. Real views, real data, frozen poses.
/// A developer tool: compiled into Debug builds only.
@MainActor
enum Snapshotter {
    /// The loading screen's counter, made from the loaded collection's own size.
    static func demoLoading(total: Int) -> (text: String, progress: Double) {
        let total = max(total, 1)
        let done = total * 7 / 10
        return ("Digging through your crates… \(done) of \(total)", 0.7 * Double(done) / Double(total))
    }

    /// Throwaway settings and token, so a snapshot run never touches the collector's own.
    static func makeModel(support: URL) -> (AppModel, UserDefaults, String) {
        let suite = "unsleeved-snapshot-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite) ?? .standard
        // `--no-index` shows the first-run state: no code index on this Mac yet.
        let bundled = !CommandLine.arguments.contains("--no-index")
        return (AppModel(supportDir: support, defaults: defaults, tokens: .memory(), useBundledIndex: bundled), defaults, suite)
    }

    static func arg(_ name: String) -> String? {
        let a = CommandLine.arguments
        guard let i = a.firstIndex(of: name), i + 1 < a.count else { return nil }
        return a[i + 1]
    }

    static func runAndExit() {
        _ = NSApplication.shared
        NSApp.setActivationPolicy(.prohibited)
        guard let outPath = arg("--snapshot") else { print("usage: --snapshot <dir>"); exit(2) }
        let out = URL(fileURLWithPath: outPath)
        try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        if CommandLine.arguments.contains("--icon") {
            let (iconModel, iconDefaults, iconSuite) = makeModel(support: FileManager.default.temporaryDirectory.appendingPathComponent("unsleeved-icon"))
            shoot(AppIconArt(), iconModel, CGSize(width: 1024, height: 1024), out.appendingPathComponent("icon-1024.png"), scale: 1)
            iconDefaults.removePersistentDomain(forName: iconSuite)
            exit(0)
        }

        // A throwaway support folder, seeded with the index and covers, so the real one is never touched.
        let support = FileManager.default.temporaryDirectory.appendingPathComponent("unsleeved-snap-\(UUID().uuidString)")
        try? FileManager.default.createDirectory(at: support.appendingPathComponent("covers"), withIntermediateDirectories: true)
        if let idx = arg("--index") { try? FileManager.default.copyItem(atPath: idx, toPath: support.appendingPathComponent("codes.sqlite").path) }
        let (model, defaults, suite) = makeModel(support: support)
        model.libraryFolder = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Music/Unsleeved")

        let size: CGSize = {
            guard let v = arg("--size")?.split(separator: "x").compactMap({ Double($0) }), v.count == 2 else { return CGSize(width: 1440, height: 900) }
            return CGSize(width: v[0], height: v[1])
        }()
        shoot(WelcomeView(posed: true), model, size, out.appendingPathComponent("1-welcome.png"))

        if let csv = arg("--demo") { model.importCSV(URL(fileURLWithPath: csv)) }
        if let json = arg("--collection"), let d = try? Data(contentsOf: URL(fileURLWithPath: json)),
           let recs = try? JSONDecoder().decode([Record].self, from: d) {
            model.records = recs.map { var x = $0; x.artist = Detector.joinArtists(x.artist.components(separatedBy: " & ")); return x }
            model.recompute()
            model.phase = .crate
        }
        if let coverDir = arg("--covers") {
            for r in model.records {
                for name in ["\(r.id).jpg", "v-\(r.id).jpg"] {
                    let p = URL(fileURLWithPath: coverDir).appendingPathComponent(name)
                    if let img = NSImage(contentsOf: p) { model.covers[r.id] = img; break }
                }
            }
        }
        // Pretend a couple were already redeemed, so the stamp and counter show.
        let confirmed = model.records.filter { model.verdict($0).isConfirmed }
        for r in confirmed.suffix(2) { model.states[r.id] = RecordState(redeemed: true, foundIt: true, filedTo: nil, redeemedOn: Date()) }

        let demo = demoLoading(total: model.records.count)
        model.loadingText = demo.text
        model.progress = demo.progress
        // SwiftUI's own renderer: the window cache drops the riffle's 3D transforms and pins one sleeve top-left.
        shoot(LoadingView(), model, size, out.appendingPathComponent("2-loading.png"), settle: 0.9, swiftUIRenderer: true)

        model.filter = .all   // the whole crate: the only view where tickets show
        let hover = model.shown.first { VinylLook.of($0).isColoured && model.verdict($0).isConfirmed && !model.state($0).redeemed }?.id
            ?? model.shown.first { VinylLook.of($0).isColoured }?.id ?? model.shown.dropFirst(1).first?.id
        shoot(CrateView(posedHover: hover), model, size, out.appendingPathComponent("3-crate.png"))

        // The best showcase: a confirmed record whose notes name a spot and a link.
        let open = confirmed.filter { !model.state($0).redeemed }
        let star = open.first { model.verdict($0).detection?.spots.isEmpty == false && model.verdict($0).detection?.redeemURL != nil }
            ?? open.first { model.verdict($0).detection?.spots.isEmpty == false }
            ?? open.first
        if let star {
            model.selected = star
            shoot(CrateView(), model, size, out.appendingPathComponent("4-detail.png"))
            var s = model.state(star); s.redeemed = true; s.filedTo = model.libraryFolder.appendingPathComponent("\(star.artist)/\(star.title)").path
            model.states[star.id] = s
            shoot(ZStack { CrateView(); }.overlay(alignment: .trailing) {
                DetailView(record: star, posedConfetti: true).frame(width: 440)
            }, model, size, out.appendingPathComponent("5-unsleeved.png"), settle: 0.55)
            model.states[star.id] = RecordState()
        }

        if let likely = model.records.first(where: { model.verdict($0).isLikely }) {
            model.filter = .likely
            model.selected = likely
            shoot(CrateView(), model, size, out.appendingPathComponent("6-likely.png"))
        }
        // Corrections: a record Discogs says nothing about, before and after "Found a code", plus a collector report.
        model.filter = .all
        // The quiet record comes from the label that most often ships codes, so "Found a code" looks plausible.
        let quiet = model.records.filter { !model.verdict($0).isConfirmed && !model.verdict($0).isLikely
                                           && ($0.year ?? 0) >= 2006 && model.labelHint($0) > 0 }
            .max { model.labelHint($0) < model.labelHint($1) }
        if let quiet {
            model.selected = quiet
            shoot(CrateView(), model, size, out.appendingPathComponent("8-no-sign.png"))
            model.states[quiet.id] = RecordState(foundIt: true, spot: .card, redeemAt: "https://bandcamp.com/yum")
            model.recompute()
            shoot(CrateView(), model, size, out.appendingPathComponent("9-your-code.png"))
            model.states[quiet.id] = nil
            model.recompute()
        }
        // A collector report from the index if the crate has one, else the quiet record found above.
        let collector = model.records.first(where: { model.verdict($0).detection?.kind == .collector })
        if let reported = collector ?? quiet {
            if collector != nil {
                model.selected = reported
                shoot(CrateView(), model, size, out.appendingPathComponent("10-collector.png"))
            }
            // The collector confirms it: the Discogs card, then the contributions sheet with one sent.
            model.states[reported.id] = RecordState(foundIt: true, spot: .card, redeemAt: "https://bandcamp.com/yum")
            model.recompute()
            if collector != nil { shoot(CrateView(), model, size, out.appendingPathComponent("11-contribute.png")) }
            shoot(DetailView(record: reported), model, CGSize(width: 440, height: 1700), out.appendingPathComponent("11b-contribute-panel.png"))
            if let other = model.records.first(where: { model.verdict($0).isLikely }) {
                model.states[other.id] = RecordState(foundIt: true, spot: .sticker, sentToDiscogs: Date())
                model.recompute()
            }
            model.selected = nil
            shoot(ContributionsSheet(), model, CGSize(width: 560, height: 480), out.appendingPathComponent("12-contributions.png"))
            // Marks were only for the pictures: the report below lists what the index alone says, so the web can be held to it.
            for r in model.records where model.states[r.id]?.redeemAt != nil || model.states[r.id]?.sentToDiscogs != nil { model.states[r.id] = nil }
            model.recompute()
        }
        if let quietLink = confirmed.first(where: { model.verdict($0).detection?.redeemURL == nil && !model.labelRedeemHosts($0).isEmpty
                                                    && model.verdict($0).detection?.kind == .notes }) {
            shoot(DetailView(record: quietLink), model, CGSize(width: 440, height: 1500), out.appendingPathComponent("14-redeem-hint.png"))
            // The collector adds the address off the card: it becomes the redeem button and a quiet Discogs card.
            var st = model.state(quietLink); st.redeemAt = "https://bandcamp.com/yum"; model.states[quietLink.id] = st
            model.recompute()
            shoot(DetailView(record: quietLink), model, CGSize(width: 440, height: 1500), out.appendingPathComponent("15-address.png"))
            model.states[quietLink.id] = nil
            model.recompute()
        }
        model.selected = nil
        shoot(RoonGuide(), model, CGSize(width: 520, height: 430), out.appendingPathComponent("7-roon.png"))

        // A small report for the review.
        var lines = ["records\t\(model.records.count)", "confirmed\t\(confirmed.count)",
                     "likely\t\(model.records.filter { model.verdict($0).isLikely }.count)", "index\t\(model.indexSummary)", ""]
        for r in model.records.sorted(by: { model.verdict($0).rank < model.verdict($1).rank }) {
            let v = model.verdict(r)
            var extra = ""
            switch v {
            case .confirmed(let d): extra = "\(d.snippet) | spots=\(d.spots.map(\.rawValue)) | redeem=\(d.redeemURL ?? "-") | expiry=\(d.expiry ?? "-")"
            case .likely(let reason): extra = reason
            default: break
            }
            lines.append("\(v.label)\t\(r.id)\t\(r.artist) — \(r.title) (\(r.year.map(String.init) ?? "?"))\t\(extra)")
        }
        try? lines.joined(separator: "\n").write(to: out.appendingPathComponent("report.tsv"), atomically: true, encoding: .utf8)
        try? FileManager.default.removeItem(at: support)
        defaults.removePersistentDomain(forName: suite)
        exit(0)
    }

    static func shoot<V: View>(_ view: V, _ model: AppModel, _ size: CGSize, _ url: URL, settle: TimeInterval = 0.4, scale: CGFloat? = nil,
                               swiftUIRenderer: Bool = false) {
        let root = view.environmentObject(model).frame(width: size.width, height: size.height).preferredColorScheme(.light)
        if swiftUIRenderer {
            RunLoop.main.run(until: Date().addingTimeInterval(settle))
            let renderer = ImageRenderer(content: root.environment(\.colorScheme, .light))
            renderer.scale = scale ?? NSScreen.main?.backingScaleFactor ?? 2
            guard let cg = renderer.cgImage else { return }
            try? NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:])?.write(to: url)
            print("wrote \(url.lastPathComponent)")
            return
        }
        let host = NSHostingView(rootView: root)
        host.frame = CGRect(origin: .zero, size: size)
        if let scale { host.layer?.contentsScale = scale }
        let window = NSWindow(contentRect: host.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = host
        window.appearance = NSAppearance(named: .aqua)
        window.isOpaque = false
        window.backgroundColor = .clear
        window.orderFrontRegardless()
        RunLoop.main.run(until: Date().addingTimeInterval(settle))
        host.layoutSubtreeIfNeeded()
        guard let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds) else { return }
        host.cacheDisplay(in: host.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: url)
        window.orderOut(nil)
        print("wrote \(url.lastPathComponent)")
    }
}
#endif
