import AppKit
import SwiftUI

@main
struct UnsleevedApp: App {
    @StateObject private var model = AppModel()

    init() {
        #if DEBUG
        // `Unsleeved --snapshot <dir> [--demo <csv>] [--covers <dir>]` renders every screen to PNGs and quits. Debug builds only.
        if CommandLine.arguments.contains("--snapshot") { Snapshotter.runAndExit() }
        #endif
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(model)
                .frame(minWidth: 900, minHeight: 620)
                .preferredColorScheme(.light)
        }
        .windowStyle(.hiddenTitleBar)
        .commands {
            CommandGroup(replacing: .appInfo) {
                Button("About Unsleeved") {
                    NSApp.orderFrontStandardAboutPanel(options: [.credits: AboutCredits.make()])
                }
            }
            CommandGroup(after: .newItem) {
                Button("Read Collection Again") { Task { await model.refresh() } }.keyboardShortcut("r")
                    .disabled(model.reading)
                Button(model.indexUpdating ? "Updating Code Index…" : "Update Code Index") { Task { await model.updateIndex() } }
                    .disabled(model.indexUpdating)
                Button("Your Contributions…") { model.showContributions = true }
                Button("Export Corrections…") { model.exportCorrections() }.keyboardShortcut("e", modifiers: [.command, .shift])
                Divider()
                Button("Disconnect Discogs") { model.disconnect() }
            }
            CommandGroup(after: .textEditing) {
                Button("Find…") { model.searchFocusRequest += 1 }
                    .keyboardShortcut("f")
                    .disabled(model.phase != .crate)
            }
        }
    }
}

/// The credits in the standard About window: Discogs attribution, the non-endorsement notice, the CC0 note.
enum AboutCredits {
    static func make() -> NSAttributedString {
        let center = NSMutableParagraphStyle()
        center.alignment = .center
        center.paragraphSpacing = 6
        let base: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 11), .foregroundColor: NSColor.labelColor,
                                                   .paragraphStyle: center]
        let out = NSMutableAttributedString()
        func line(_ text: String, link: URL? = nil) {
            var attrs = base
            if let link { attrs[.link] = link }
            out.append(NSAttributedString(string: text, attributes: attrs))
        }
        line("Finds the download codes that came with your records.\n\n")
        line("Data provided by Discogs", link: AppInfo.discogsHome)
        line(".\n")
        line(AppInfo.discogsNotice + "\n\n")
        line("The code index is built from the Discogs monthly data dump, which Discogs releases under CC0.\n\n")
        line("Source code and index", link: AppInfo.repo)
        line(" · MIT licence")
        return out
    }
}

struct RootView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        ZStack {
            switch model.phase {
            case .welcome: WelcomeView().transition(.opacity)
            case .loading: LoadingView().transition(.opacity)
            case .crate: CrateView().transition(.opacity.combined(with: .scale(scale: 0.98)))
            }
        }
        .animation(.easeInOut(duration: 0.45), value: model.phase)
        .sheet(isPresented: $model.showTokenSheet) { TokenSheet().environmentObject(model) }
        .alert(model.problem?.title ?? "", isPresented: Binding(get: { model.problem != nil }, set: { if !$0 { model.problem = nil } })) {
            Button("OK") { model.problem = nil }
        } message: { Text(model.problem?.message ?? "") }
        .task {
            // Never while the test runner hosts the app.
            guard !Self.testHost else { return }
            await model.openOnce()
            // A crate left open is read again once it is six hours old; the model checks the rest.
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                await model.refreshIfStale()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            guard !Self.testHost else { return }
            Task { await model.refreshIfStale() }
        }
    }

    private static let testHost = ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
}
