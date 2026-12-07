import SwiftUI
import UniformTypeIdentifiers

/// The hero: a record slides out of its sleeve, a golden ticket flutters out after it.
struct HeroRecord: View {
    var size: CGFloat = 300
    var posed = false            // snapshots: freeze in the "out" pose
    @State private var out = false
    @State private var ticketUp = false

    var body: some View {
        let isOut = out || posed
        ZStack(alignment: .leading) {
            VinylDisc(labelColor: Theme.tomato, spinning: isOut && !posed)   // a snapshot can't draw a spin mid-turn
                .frame(width: size * 0.94)
                .offset(x: isOut ? size * 0.56 : size * 0.04)
            GoldenTicket()
                .scaleEffect(1.25)
                .rotationEffect(.degrees(isOut ? -14 : 0))
                .offset(x: size * 0.2, y: (ticketUp || posed) ? -size * 0.58 : -size * 0.1)
                .opacity((ticketUp || posed) ? 1 : 0)
            Sleeve().frame(width: size, height: size)
        }
        .frame(width: size * 1.5, height: size * 1.25, alignment: .leading)
        .accessibilityHidden(true)
        .onAppear {
            withAnimation(.spring(response: 1.1, dampingFraction: 0.75).delay(0.3)) { out = true }
            withAnimation(.spring(response: 0.9, dampingFraction: 0.55).delay(1.1)) { ticketUp = true }
        }
    }
}

/// A printed record sleeve in the house colours.
struct Sleeve: View {
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 6).fill(Theme.teal)
            Canvas { ctx, size in
                // Big organic sun circles, record-shop poster style.
                ctx.fill(Path(ellipseIn: CGRect(x: size.width * 0.18, y: size.height * 0.12, width: size.width * 0.64, height: size.width * 0.64)),
                         with: .color(Theme.ticket))
                ctx.fill(Path(ellipseIn: CGRect(x: size.width * 0.34, y: size.height * 0.28, width: size.width * 0.32, height: size.width * 0.32)),
                         with: .color(Theme.tomato))
                for i in 0..<5 {
                    let y = size.height * (0.82 + CGFloat(i) * 0.035)
                    ctx.fill(Path(CGRect(x: 0, y: y, width: size.width, height: size.height * 0.012)), with: .color(Theme.paper.opacity(0.35)))
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 6))
            VStack {
                Spacer()
                Text("unsleeved").font(Theme.display(28, .black)).foregroundStyle(Theme.paper).padding(.bottom, 40)
            }
        }
        .shadow(color: .black.opacity(0.25), radius: 18, y: 10)
    }
}

struct WelcomeView: View {
    @EnvironmentObject var model: AppModel
    var posed = false
    @State private var importing = false

    var body: some View {
        GeometryReader { geo in
            // A 13-inch screen gets a smaller record and tighter spacing; nothing else changes.
            let compact = geo.size.width < 1060 || geo.size.height < 700
            content(compact: compact).frame(width: geo.size.width, height: geo.size.height)
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.commaSeparatedText, .plainText]) { result in
            if case .success(let url) = result {
                let ok = url.startAccessingSecurityScopedResource()
                model.importCSV(url)
                if ok { url.stopAccessingSecurityScopedResource() }
            }
        }
    }

    private func content(compact: Bool) -> some View {
        ZStack {
            PaperBackground()
            HStack(spacing: compact ? 32 : 56) {
                HeroRecord(size: compact ? 210 : 300, posed: posed)
                VStack(alignment: .leading, spacing: compact ? 16 : 22) {
                    Text("Unsleeved").font(Theme.display(compact ? 52 : 64, .black)).foregroundStyle(Theme.ink)
                    Text("Your records came with free downloads.\nLet’s go find them.")
                        .font(Theme.display(24, .regular)).foregroundStyle(Theme.ink.opacity(0.8))
                        .fixedSize(horizontal: false, vertical: true)
                    VStack(alignment: .leading, spacing: 10) {
                        step("1", "Reads your Discogs collection", "magnifyingglass")
                        step("2", "Checks every release against \(model.index?.codeCount.formatted() ?? "the") known download codes", "ticket")
                        step("3", "Shows where the code hides and where to redeem it", "hand.point.up.left")
                        step("4", "Files the download into your Roon folder", "music.note.house")
                    }
                    .padding(.vertical, compact ? 2 : 6)
                    if model.index == nil { IndexMissingBanner() }
                    HStack(spacing: 12) {
                        Button { model.showTokenSheet = true } label: {
                            Label("Connect Discogs", systemImage: "record.circle")
                                .font(Theme.rounded(16, .bold)).padding(.horizontal, 22).padding(.vertical, 13)
                                .background(Theme.ink, in: Capsule()).foregroundStyle(Theme.paper)
                        }.buttonStyle(.plain)
                        // Outlines use the circular capsule: AppKit's view drawing (snapshots, printing) adds stray
                        // vertical lines at the ends of a stroked continuous one.
                        Button { importing = true } label: {
                            Label("Import a CSV export", systemImage: "tablecells")
                                .font(Theme.rounded(15, .semibold)).padding(.horizontal, 18).padding(.vertical, 12)
                                .overlay(Capsule(style: .circular).strokeBorder(Theme.ink.opacity(0.25), lineWidth: 1.5)).foregroundStyle(Theme.ink)
                        }.buttonStyle(.plain)
                    }
                    Text("Everything stays on this Mac. Your token goes in the keychain, nowhere else.")
                        .font(.system(size: 12)).foregroundStyle(Theme.inkSoft)
                }
                .frame(maxWidth: 470, alignment: .leading)
            }
            .padding(compact ? 32 : 48)
            .padding(.bottom, 24)
            VStack { Spacer(); NoticeFooter() }
        }
    }

    private func step(_ n: String, _ text: String, _ icon: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.tomato)
                .frame(width: 30, height: 30).background(Theme.card, in: Circle())
                .overlay(Circle().strokeBorder(Theme.ink.opacity(0.08)))
                .accessibilityHidden(true)
            Text(text).font(.system(size: 15)).foregroundStyle(Theme.ink)
        }
    }
}

struct TokenSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var token = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Connect Discogs").font(Theme.display(26))
            Text("Unsleeved reads your collection with a personal access token. It's read-only for what we do, it lives in your keychain, and you can revoke it any time.")
                .font(.system(size: 13)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 8) {
                Label("Open your Discogs developer settings", systemImage: "1.circle.fill")
                Label("Press “Generate new token” and copy it", systemImage: "2.circle.fill")
                Label("Paste it here", systemImage: "3.circle.fill")
            }
            .font(.system(size: 13, weight: .medium))
            Link("discogs.com/settings/developers ↗", destination: AppInfo.tokenPage).font(.system(size: 13, weight: .semibold))
            SecureField("Personal access token", text: $token)
                .textFieldStyle(.roundedBorder).font(.system(size: 14, design: .monospaced))
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Dig in") {
                    let t = token
                    dismiss()
                    Task { await model.connect(token: t) }
                }
                .keyboardShortcut(.defaultAction).disabled(token.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(28).frame(width: 460)
        .background(Theme.paper)
    }
}

struct LoadingView: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        ZStack {
            PaperBackground()
            VStack(spacing: 28) {
                CrateRiffle()
                    .frame(width: 340, height: 220)
                    .accessibilityHidden(true)
                Text(model.loadingText).font(Theme.display(22, .regular)).foregroundStyle(Theme.ink)
                    .contentTransition(.numericText())
                TonearmProgress(progress: model.progress).frame(width: 360, height: 46)
            }
        }
    }
}

/// Sleeves flicking forward like a crate dig.
struct CrateRiffle: View {
    @EnvironmentObject var model: AppModel
    var body: some View {
        TimelineView(.animation) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            ZStack {
                ForEach(0..<6) { i in
                    let phase = (t * 1.6 + Double(i) / 6).truncatingRemainder(dividingBy: 1)
                    let rec = model.records.isEmpty ? nil : model.records[(Int(t * 1.6) + i) % model.records.count]
                    Group {
                        if let rec, let img = model.covers[rec.id] { Image(nsImage: img).resizable().aspectRatio(contentMode: .fill) }
                        else { CoverColor.fallback(i * 7).overlay(Circle().strokeBorder(.white.opacity(0.3), lineWidth: 10).padding(26)) }
                    }
                    .frame(width: 150, height: 150).clipShape(RoundedRectangle(cornerRadius: 4))
                    .shadow(color: .black.opacity(0.2), radius: 6, y: 4)
                    .rotation3DEffect(.degrees(-50 + phase * 70), axis: (x: 1, y: 0, z: 0), anchor: .bottom, perspective: 0.6)
                    .offset(y: 30 - phase * 20)
                    .opacity(phase < 0.85 ? 1 : (1 - phase) / 0.15)
                    .zIndex(phase)
                }
            }
        }
    }
}

/// A turntable tonearm sliding across a record as the collection loads.
struct TonearmProgress: View {
    var progress: Double
    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.paperDeep).frame(height: 8)
                Capsule().fill(LinearGradient(colors: [Theme.ticket, Theme.tomato], startPoint: .leading, endPoint: .trailing))
                    .frame(width: max(8, geo.size.width * progress), height: 8)
                Image(systemName: "record.circle.fill").font(.system(size: 24)).foregroundStyle(Theme.ink)
                    .offset(x: max(0, geo.size.width * progress - 12))
            }
            .frame(maxHeight: .infinity)
            .animation(.spring(response: 0.5), value: progress)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Progress")
        .accessibilityValue("\(Int(progress * 100)) percent")
    }
}

/// Discogs attribution, as its API terms ask: the data source with a link, the CC0 dump, and the non-endorsement notice.
struct NoticeFooter: View {
    var body: some View {
        VStack(spacing: 3) {
            HStack(spacing: 4) {
                Link("Data provided by Discogs", destination: AppInfo.discogsHome)
                Text("· The code index is built from the Discogs data dump (CC0).")
            }
            Text(AppInfo.discogsNotice).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        }
        .font(.system(size: 10.5)).foregroundStyle(Theme.inkSoft)
        .padding(.vertical, 10).padding(.horizontal, 24).frame(maxWidth: .infinity)
    }
}
