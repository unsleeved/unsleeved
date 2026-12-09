import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct DetailView: View {
    @EnvironmentObject var model: AppModel
    let record: Record
    var posedConfetti = false
    @State private var dropping = false
    @State private var confettiStart: Date?
    @State private var picking = false
    @State private var pickingOwnRip = false
    @State private var redeemDraft = ""
    @State private var downloadsFound: [URL]?
    @State private var addressDraft = ""

    private func saveAddress() {
        let t = normalised(addressDraft)
        guard !t.isEmpty else { return }
        model.setRedeemAt(record, t)
        addressDraft = ""
    }

    var body: some View {
        let v = model.verdict(record)
        let s = model.state(record)
        let img = model.covers[record.id]
        let tint = CoverColor.of(img, id: record.id)
        ZStack(alignment: .top) {
            LinearGradient(colors: [tint.opacity(0.55), Theme.paper.opacity(0.98), Theme.paper], startPoint: .top, endPoint: .center)
                .background(Theme.paper)
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HStack {
                        Spacer()
                        Button { withAnimation(.spring(response: 0.4)) { model.selected = nil } } label: {
                            Image(systemName: "xmark").font(.system(size: 12, weight: .bold))
                                .frame(width: 28, height: 28).background(.ultraThinMaterial, in: Circle())
                        }
                        .buttonStyle(.plain)
                        .keyboardShortcut(.cancelAction)
                        .help("Close")
                        .accessibilityLabel("Close details")
                    }
                    // Sleeve and record scale to the panel, so the record never runs off a narrow (13-inch) panel.
                    GeometryReader { geo in
                        let cover = min(230, geo.size.width * 0.66)
                        let disc = cover * 0.96
                        ZStack(alignment: .leading) {
                            VinylDisc(labelColor: tint, spinning: true, speed: 2.4, look: VinylLook.of(record), picture: img)
                                .frame(width: disc).offset(x: min(cover * 0.65, geo.size.width - disc))
                            CoverArt(record: record, image: img).frame(width: cover, height: cover)
                                .clipShape(RoundedRectangle(cornerRadius: 6))
                                .shadow(color: .black.opacity(0.3), radius: 16, y: 10)
                                .overlay(alignment: .center) { if s.redeemed { RedeemedStamp().scaleEffect(1.3) } }
                        }
                        .frame(height: geo.size.height)
                    }
                    .frame(height: 236)
                    .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(record.title).font(Theme.display(26)).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
                        Text(record.artist).font(.system(size: 16, weight: .medium)).foregroundStyle(Theme.ink.opacity(0.8))
                        Text([record.subtitle, record.mainLabel?.catno, record.formatSummary.isEmpty ? nil : record.formatSummary]
                            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(.system(size: 12)).foregroundStyle(Theme.inkSoft).lineLimit(2)
                        // Discogs' API terms: the attribution sits next to the data and links to the release it came from.
                        Link(destination: record.discogsURL) {
                            Label("Data provided by Discogs", systemImage: "arrow.up.right.square")
                        }
                        .font(.system(size: 11, weight: .medium)).padding(.top, 2)
                        .help("Open this release on discogs.com")
                    }
                    verdictBlock(v)
                    if let d = v.detection { whereBlock(d); redeemBlock(d) }
                    if case .likely = v { likelyTips }
                    if v.isConfirmed || v.isLikely { fileBlock(s) } else { ownRipBlock(s) }
                    crowdBlock(s, v)
                }
                .padding(24)
            }
            if let start = confettiStart {
                ConfettiBurst(colors: [tint, Theme.ticket, Theme.tomato, Theme.teal], start: start)
            }
        }
        .overlay(alignment: .leading) { Rectangle().fill(Theme.ink.opacity(0.08)).frame(width: 1) }
        .onChange(of: model.celebrate) { _, id in
            if id == record.id { confettiStart = Date(); model.celebrate = nil }
        }
        .onAppear { if posedConfetti { confettiStart = Date().addingTimeInterval(-0.35) } }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.zip, .audio, .folder], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result {
                let scoped = urls.map { $0.startAccessingSecurityScopedResource() }
                if pickingOwnRip { model.fileOwnRip(urls, for: record) } else { model.file(urls, for: record) }
                for (u, ok) in zip(urls, scoped) where ok { u.stopAccessingSecurityScopedResource() }
            }
        }
    }

    // MARK: blocks

    @ViewBuilder private func verdictBlock(_ v: Verdict) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                switch v {
                case .confirmed: GoldenTicket(text: "CODE CONFIRMED")
                case .likely: GoldenTicket(text: "CODE LIKELY", outline: true)
                case .noSign: tag("No sign of a code", "minus.circle")
                case .unknown: tag("Not checked yet", "clock")
                }
                Spacer()
            }
            switch v {
            case .confirmed(let d):
                VStack(alignment: .leading, spacing: 8) {
                    Text("“\(d.snippet)”").font(Theme.display(15, .regular)).italic().foregroundStyle(Theme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    if d.kind == .collector {
                        Text(model.indexVerdict(record).isConfirmed ? "Reported by a collector. It isn't in the Discogs notes yet."
                             : "Discogs didn't know. Your mark goes in your corrections (File → Export Corrections…).")
                            .font(.system(size: 11, weight: .medium)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
                    } else {
                        Link(destination: record.discogsURL) {
                            Label(d.kind == .notes ? "From the release notes · Data provided by Discogs" : "From the release formats · Data provided by Discogs",
                                  systemImage: "arrow.up.right.square").font(.system(size: 11, weight: .medium))
                        }
                    }
                }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
                .overlay(alignment: .leading) { RoundedRectangle(cornerRadius: 2).fill(Theme.ticket).frame(width: 4).padding(.vertical, 10) }
            case .likely(let reason):
                Text(reason).font(.system(size: 13)).foregroundStyle(Theme.ink).fixedSize(horizontal: false, vertical: true)
                Link("Check this pressing on Discogs ↗", destination: record.discogsURL).font(.system(size: 12, weight: .medium))
            case .noSign:
                if model.state(record).foundIt == false {
                    Text("You marked your copy as having no code.").font(.system(size: 13)).foregroundStyle(Theme.inkSoft)
                } else {
                    Text("Nothing on Discogs says this pressing came with a download. Plenty of labels slip a card in without anyone writing it down, so a quick look in the sleeve is worth it.")
                        .font(.system(size: 13)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
                    let n = model.labelHint(record)
                    if n > 0, let l = record.mainLabel {
                        Label("Discogs notes mention a code on \(n) other \(Detector.cleanLabel(l.name)) vinyl release\(n == 1 ? "" : "s").", systemImage: "lightbulb")
                            .font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.teal).fixedSize(horizontal: false, vertical: true)
                    }
                }
            case .unknown(let reason):
                let hint = model.notCheckedHint(reason: reason)
                Text(hint.text)
                    .font(.system(size: 13)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
                if hint.offerConnect {
                    Button("Connect Discogs to check it") { model.showTokenSheet = true }.buttonStyle(.bordered)
                }
            }
        }
    }

    private func tag(_ t: String, _ icon: String) -> some View {
        Label(t, systemImage: icon).font(Theme.rounded(12, .bold)).foregroundStyle(Theme.inkSoft)
            .padding(.horizontal, 10).padding(.vertical, 5).background(Theme.paperDeep, in: Capsule())
    }

    private func section(_ n: String, _ title: String) -> some View {
        HStack(spacing: 8) {
            Text(n).font(Theme.rounded(12, .black)).foregroundStyle(Theme.paper)
                .frame(width: 22, height: 22).background(Theme.ink, in: Circle())
            Text(title).font(Theme.rounded(15, .bold)).foregroundStyle(Theme.ink)
        }
    }

    @ViewBuilder private func whereBlock(_ d: Detection) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            section("1", "Find the code")
            let spots = d.spots.isEmpty ? [Spot.card, .innerSleeve] : d.spots
            ForEach(spots, id: \.self) { spot in
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: spot.symbol).font(.system(size: 16)).foregroundStyle(Theme.tomato).frame(width: 24)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(spot.title).font(.system(size: 13, weight: .semibold))
                        Text(spot.tip).font(.system(size: 12)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            if d.spots.isEmpty {
                Text("The notes don't say where, so these are the usual hiding places.").font(.system(size: 11)).foregroundStyle(Theme.inkSoft)
            }
        }
    }

    @ViewBuilder private func redeemBlock(_ d: Detection) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            section("2", "Redeem it")
            if let expiry = d.expiry {
                Label(d.isExpired() ? "The notes say it was valid until \(expiry). Try anyway, then email the label with a photo of the card."
                                    : "Valid until \(expiry), says the card.",
                      systemImage: d.isExpired() ? "exclamationmark.triangle.fill" : "calendar")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(d.isExpired() ? Theme.tomato : Theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let u = d.redeemURL, let url = WebAddress.url(u) {
                Button { NSWorkspace.shared.open(url) } label: {
                    HStack {
                        Image(systemName: "ticket.fill")
                        Text("Redeem at \(url.host?.replacingOccurrences(of: "www.", with: "") ?? u)\(url.path.count > 1 ? url.path : "")").lineLimit(1)
                        Spacer()
                        Image(systemName: "arrow.up.right")
                    }
                    .font(Theme.rounded(14, .bold)).padding(.horizontal, 16).padding(.vertical, 12)
                    .background(Theme.ticket, in: RoundedRectangle(cornerRadius: 12)).foregroundStyle(Theme.ink)
                }.buttonStyle(.plain)
                if model.indexVerdict(record).detection?.redeemURL == nil, model.state(record).address == u {
                    HStack(spacing: 6) {
                        Text("From your card.").font(.system(size: 11)).foregroundStyle(Theme.inkSoft)
                        Button("Change") { addressDraft = u; model.setRedeemAt(record, "") }.buttonStyle(.link).font(.system(size: 11))
                    }
                }
            } else {
                Text("The notes don't give an address. It's printed on the card, next to the code.")
                    .font(.system(size: 12)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
                let hosts = model.labelRedeemHosts(record)
                if let l = record.mainLabel, !hosts.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Where other \(Detector.cleanLabel(l.name)) codes were redeemed, per Discogs notes:")
                            .font(.system(size: 11, weight: .medium)).foregroundStyle(Theme.inkSoft)
                        HStack(spacing: 8) {
                            ForEach(hosts, id: \.host) { h in
                                Button { if let u = WebAddress.url(h.url) { NSWorkspace.shared.open(u) } } label: {
                                    Label("\(h.host) (\(h.releases))", systemImage: "arrow.up.right").font(.system(size: 12, weight: .semibold)).lineLimit(1)
                                }
                                .buttonStyle(.bordered)
                                .help("\(h.url) · named in \(h.releases) release note\(h.releases == 1 ? "" : "s")")
                            }
                        }
                    }
                }
                Text("The card has the final say: older addresses can be gone. Card says Bandcamp? That's bandcamp.com/yum.")
                    .font(.system(size: 11)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Got the card? Add its address").font(.system(size: 12, weight: .semibold))
                    HStack(spacing: 8) {
                        TextField("the address printed on the card", text: $addressDraft)
                            .textFieldStyle(.roundedBorder).font(.system(size: 12))
                            .onSubmit(saveAddress)
                        Button("Add", action: saveAddress).buttonStyle(.bordered)
                            .disabled(addressDraft.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                    Text("It becomes your redeem button, and you can pass it on to Discogs.")
                        .font(.system(size: 11)).foregroundStyle(Theme.inkSoft)
                }
                .padding(.top, 4)
            }
            Text("If it lets you choose, pick **FLAC** (lossless). Plenty of cards only give MP3, which still beats nothing.")
                .font(.system(size: 12)).foregroundStyle(Theme.ink.opacity(0.8)).fixedSize(horizontal: false, vertical: true)
            if model.contributionKind(record) == .address, let c = model.contribution(record) {
                ContributeCard(record: record, status: c)
            }
        }
    }

    private var likelyTips: some View {
        VStack(alignment: .leading, spacing: 10) {
            section("1", "Have a look")
            ForEach([Spot.card, .sticker, .innerSleeve], id: \.self) { spot in
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: spot.symbol).foregroundStyle(Theme.teal).frame(width: 24)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(spot.title).font(.system(size: 13, weight: .semibold))
                        Text(spot.tip).font(.system(size: 12)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }

    @ViewBuilder private func fileBlock(_ s: RecordState) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            section("3", "Into Roon")
            if let filed = s.filedTo {
                Button { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: filed)]) } label: {
                    Label("Filed in \(filed.replacingOccurrences(of: NSHomeDirectory(), with: "~"))", systemImage: "checkmark.circle.fill")
                        .font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.teal)
                }.buttonStyle(.plain)
            }
            // Downloads is only read when the collector asks, so macOS asks for access at that moment, not on open.
            if let found = downloadsFound {
                if found.isEmpty {
                    Text("Nothing in Downloads from the last 30 days looks like this album.")
                        .font(.system(size: 12)).foregroundStyle(Theme.inkSoft)
                }
                ForEach(found, id: \.self) { url in
                    Button { model.file([url], for: record) } label: {
                        Label("File “\(url.lastPathComponent)”", systemImage: "folder.badge.plus")
                            .font(.system(size: 12, weight: .semibold)).lineLimit(1).truncationMode(.middle)
                    }.buttonStyle(.borderedProminent).tint(Theme.teal)
                }
            } else {
                Button { downloadsFound = model.downloadsSuggestions(for: record) } label: {
                    Label("Look in my Downloads", systemImage: "magnifyingglass").font(.system(size: 12, weight: .semibold))
                }.buttonStyle(.bordered)
            }
            VStack(spacing: 6) {
                Image(systemName: dropping ? "tray.and.arrow.down.fill" : "tray.and.arrow.down").font(.system(size: 22))
                Text("Drop the downloaded zip here").font(.system(size: 13, weight: .semibold))
                Text("It lands in \(model.libraryFolder.path.replacingOccurrences(of: NSHomeDirectory(), with: "~"))/\(LibraryFiler.safeName(record.artist))/…")
                    .font(.system(size: 11)).foregroundStyle(Theme.inkSoft).lineLimit(1).truncationMode(.middle)
                Button("or choose a file…") { pickingOwnRip = false; picking = true }.buttonStyle(.link).font(.system(size: 11))
            }
            .frame(maxWidth: .infinity).padding(.vertical, 18)
            .background(dropping ? Theme.teal.opacity(0.12) : Theme.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(dropping ? Theme.teal : Theme.ink.opacity(0.18), style: StrokeStyle(lineWidth: 1.5, dash: [6, 4])))
            .onDrop(of: [.fileURL], isTargeted: $dropping) { providers in
                Task {
                    var urls: [URL] = []
                    for p in providers {
                        if let u = try? await p.loadItem(forTypeIdentifier: UTType.fileURL.identifier) as? Data,
                           let url = URL(dataRepresentation: u, relativeTo: nil) { urls.append(url) }
                    }
                    await MainActor.run { model.file(urls, for: record) }
                }
                return true
            }
            Button {
                model.toggleRedeemed(record)
            } label: {
                Label(s.redeemed ? "Unsleeved! Undo" : "Mark as unsleeved", systemImage: s.redeemed ? "arrow.uturn.backward" : "checkmark.seal.fill")
                    .font(Theme.rounded(14, .bold)).frame(maxWidth: .infinity).padding(.vertical, 11)
                    .background(s.redeemed ? AnyShapeStyle(Theme.paperDeep) : AnyShapeStyle(Theme.tomato), in: RoundedRectangle(cornerRadius: 12))
                    .foregroundStyle(s.redeemed ? Theme.ink : .white)
            }.buttonStyle(.plain)
        }
    }

    /// Your copy beats the index: mark it, say where the code was, and it becomes a correction you can share.
    @ViewBuilder private func crowdBlock(_ s: RecordState, _ v: Verdict) -> some View {
        let indexSaid = model.indexVerdict(record)
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text("Your copy:").font(.system(size: 12)).foregroundStyle(Theme.inkSoft)
                Button { model.mark(record, foundIt: true) } label: {
                    Label("Found a code", systemImage: s.foundIt == true ? "hand.thumbsup.fill" : "hand.thumbsup")
                }.buttonStyle(.bordered).tint(s.foundIt == true ? Theme.teal : nil)
                Button { model.mark(record, foundIt: false) } label: {
                    Label("No code in mine", systemImage: s.foundIt == false ? "hand.thumbsdown.fill" : "hand.thumbsdown")
                }.buttonStyle(.bordered).tint(s.foundIt == false ? Theme.tomato : nil)
            }
            .font(.system(size: 12))
            if model.missedByDiscogs(record) && s.sentToDiscogs == nil {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Where was it?").font(.system(size: 12, weight: .semibold))
                    Picker("Where was it?", selection: Binding(get: { s.spot }, set: { model.setSpot(record, $0) })) {
                        Text("Not sure").tag(Spot?.none)
                        ForEach(Spot.allCases, id: \.self) { Text($0.title).tag(Spot?.some($0)) }
                    }
                    .labelsHidden().fixedSize()
                    Text("Redeem address on the card (optional)").font(.system(size: 12, weight: .semibold))
                    TextField("the address printed on the card", text: $redeemDraft)
                        .textFieldStyle(.roundedBorder).font(.system(size: 12)).frame(maxWidth: 280)
                        .onSubmit { model.setRedeemAt(record, normalised(redeemDraft)) }
                        // Saved as it's typed, so the line below and "Add it to Discogs" never miss it.
                        .onChange(of: redeemDraft) { _, t in model.setRedeemAt(record, normalised(t)) }
                        .onAppear { redeemDraft = s.redeemAt ?? "" }
                }
                .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
            }
            if model.contributionKind(record) == .code, let c = model.contribution(record) {
                ContributeCard(record: record, status: c)
            } else if model.contribution(record) == nil, Correction.isNews(s, indexSaid: indexSaid) {
                Button { model.exportCorrections() } label: {
                    Label("Saved as a correction. Export it so the next index knows", systemImage: "square.and.arrow.up")
                        .font(.system(size: 11, weight: .medium))
                }.buttonStyle(.link)
            }
        }
    }

    private func normalised(_ t: String) -> String {
        let t = t.trimmingCharacters(in: .whitespaces)
        guard !t.isEmpty, !t.lowercased().hasPrefix("http") else { return t }
        return "https://" + t
    }

    /// For records without a code: the collector's own rip goes into the library too. Files move, they don't copy.
    @ViewBuilder private func ownRipBlock(_ s: RecordState) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            section("♪", "Digitised it yourself?")
            if let filed = s.filedTo {
                Button { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: filed)]) } label: {
                    Label("Filed in \(filed.replacingOccurrences(of: NSHomeDirectory(), with: "~"))", systemImage: "checkmark.circle.fill")
                        .font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.teal)
                }.buttonStyle(.plain)
            }
            DropZone(title: "Drop your rip here", icon: "waveform",
                     caption: "Moves it to \(model.libraryFolder.path.replacingOccurrences(of: NSHomeDirectory(), with: "~"))/\(LibraryFiler.safeName(record.artist))/…",
                     choose: { pickingOwnRip = true; picking = true }) { urls in model.fileOwnRip(urls, for: record) }
            Text("FLAC, ALAC, WAV, AIFF or MP3 files, a folder or a zip. An emptied folder or zip goes to the Trash.")
                .font(.system(size: 11)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// The "edit on Discogs" moment: one line to paste, one button, then where it stands.
struct ContributeCard: View {
    @EnvironmentObject var model: AppModel
    @State private var copied = false
    let record: Record
    let status: Contribution

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: icon).font(.system(size: 13, weight: .semibold)).foregroundStyle(tint)
                Text(title).font(Theme.rounded(13, .bold)).foregroundStyle(Theme.ink)
            }
            switch status {
            case .toAdd:
                Text(model.contributionKind(record) == .address
                     ? "Discogs knows about this code but not where it redeems. Add one line to the release notes and every collector gets the address with the next monthly index."
                     : "Discogs doesn't mention this code. Add one line to the release notes and every collector gets it with the next monthly index.")
                    .font(.system(size: 12)).foregroundStyle(Theme.ink.opacity(0.8)).fixedSize(horizontal: false, vertical: true)
                Text(model.discogsNote(record))
                    .font(.system(size: 12, design: .monospaced)).textSelection(.enabled)
                    .padding(10).padding(.trailing, 64).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 8))
                    .overlay(alignment: .topTrailing) {
                        Button { model.copyDiscogsNote(record); copied = true
                                 DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { copied = false } } label: {
                            Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc")
                                .font(.system(size: 11, weight: .medium))
                        }
                        .buttonStyle(.bordered).controlSize(.small).padding(6)
                    }
                Button { model.sendToDiscogs(record) } label: {
                    Label("Add it to Discogs", systemImage: "square.and.pencil").font(.system(size: 12, weight: .semibold))
                }
                .buttonStyle(.bordered).controlSize(.regular)
                Text("Copies the line and opens the release's edit page. Paste it at the end of **Notes**, add a short submission note, save. Discogs keeps the history and its voters check it.")
                    .font(.system(size: 11)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
            case .sent(let date):
                Text("Added on \(date.formatted(date: .abbreviated, time: .omitted)). It reaches everyone with the next monthly index, early next month.")
                    .font(.system(size: 12)).foregroundStyle(Theme.ink.opacity(0.8)).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 14) {
                    Button("Open the edit page again") { model.sendToDiscogs(record) }
                    Button("Didn't save it? Undo") { model.unsend(record) }
                }
                .buttonStyle(.link).font(.system(size: 11, weight: .medium))
            case .live:
                Text("The \(model.indexDumpName) index reads your note from Discogs. Every collector with this pressing sees the code now.")
                    .font(.system(size: 12)).foregroundStyle(Theme.ink.opacity(0.8)).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.ink.opacity(0.12), style: StrokeStyle(lineWidth: 1, dash: [4, 3])))
    }

    private var title: String {
        switch status { case .toAdd: return "Help the next collector"; case .sent: return "Added to Discogs"; case .live: return "Live for everyone" }
    }
    private var icon: String {
        switch status { case .toAdd: return "square.and.pencil"; case .sent: return "clock.badge.checkmark"; case .live: return "checkmark.seal.fill" }
    }
    private var tint: Color {
        switch status { case .toAdd: return Theme.inkSoft; case .sent: return Theme.ticketDeep; case .live: return Theme.teal }
    }
}

/// Every fix this collector made, and where each one stands.
struct ContributionsSheet: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let list = model.contributions
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .firstTextBaseline) {
                Text("Your contributions").font(Theme.display(26))
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
            }
            HStack(spacing: 22) {
                stat(list.filter { $0.status == .toAdd }.count, "to add", Theme.tomato)
                stat(list.filter { if case .sent = $0.status { return true }; return false }.count, "waiting", Theme.ticketDeep)
                stat(list.filter { $0.status == .live }.count, "live for everyone", Theme.teal)
            }
            if list.isEmpty {
                VStack(spacing: 10) {
                    Image(systemName: "square.and.pencil").font(.system(size: 30)).foregroundStyle(Theme.ticketDeep)
                    Text("Found a code Discogs doesn't mention? Open the record and press “Found a code”.")
                        .font(.system(size: 13)).multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 30)
            } else {
                ScrollView {
                    VStack(spacing: 8) {
                        ForEach(list, id: \.record.id) { item in row(item.record, item.status) }
                    }
                }
                .frame(maxHeight: 340)
            }
            HStack {
                if let page = model.contributionsPage {
                    Link("Your contributions on Discogs ↗", destination: page).font(.system(size: 12, weight: .medium))
                }
                Spacer()
                Button("Export Corrections…") { model.exportCorrections() }.font(.system(size: 12))
            }
        }
        .padding(28).frame(width: 560).background(Theme.paper)
    }

    private func stat(_ n: Int, _ label: String, _ c: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("\(n)").font(Theme.display(28, .black)).foregroundStyle(c)
            Text(label).font(Theme.rounded(13, .medium)).foregroundStyle(Theme.ink.opacity(0.7))
        }
    }

    private func row(_ r: Record, _ status: Contribution) -> some View {
        HStack(spacing: 12) {
            CoverArt(record: r, image: model.covers[r.id]).frame(width: 44, height: 44).clipShape(RoundedRectangle(cornerRadius: 4))
            VStack(alignment: .leading, spacing: 2) {
                Text(r.title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                Text("\(model.contributionKind(r) == .address ? "Redeem address" : "Missing code") · \(r.artist) · \(r.subtitle)")
                    .font(.system(size: 11)).foregroundStyle(Theme.inkSoft).lineLimit(1)
            }
            Spacer()
            switch status {
            case .toAdd:
                Button { model.sendToDiscogs(r) } label: {
                    Label("Add it to Discogs", systemImage: "square.and.pencil").font(.system(size: 12, weight: .semibold))
                }.buttonStyle(.bordered).controlSize(.small)
            case .sent:
                Text(status.label).font(Theme.rounded(11, .bold)).foregroundStyle(Theme.ticketDeep)
            case .live:
                Label(status.label, systemImage: "checkmark.seal.fill").font(Theme.rounded(11, .bold)).foregroundStyle(Theme.teal)
            }
        }
        .padding(10).background(Theme.card, in: RoundedRectangle(cornerRadius: 10))
    }
}

/// A dashed drop target with a "choose" link.
struct DropZone: View {
    let title: String
    let icon: String
    let caption: String
    let choose: () -> Void
    let onFiles: ([URL]) -> Void
    @State private var dropping = false

    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: icon).font(.system(size: 22)).symbolEffect(.bounce, value: dropping)
            Text(title).font(.system(size: 13, weight: .semibold))
            Text(caption).font(.system(size: 11)).foregroundStyle(Theme.inkSoft).lineLimit(1).truncationMode(.middle)
            Button("or choose files…", action: choose).buttonStyle(.link).font(.system(size: 11))
        }
        .frame(maxWidth: .infinity).padding(.vertical, 18).padding(.horizontal, 12)
        .background(dropping ? Theme.teal.opacity(0.12) : Theme.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(dropping ? Theme.teal : Theme.ink.opacity(0.18), style: StrokeStyle(lineWidth: 1.5, dash: [6, 4])))
        .onDrop(of: [.fileURL], isTargeted: $dropping) { providers in
            Task {
                var urls: [URL] = []
                for p in providers {
                    if let u = try? await p.loadItem(forTypeIdentifier: UTType.fileURL.identifier) as? Data,
                       let url = URL(dataRepresentation: u, relativeTo: nil) { urls.append(url) }
                }
                await MainActor.run { onFiles(urls) }
            }
            return true
        }
    }
}

struct RoonGuide: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var picking = false

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack {
                Image(systemName: "music.note.house.fill").font(.system(size: 26)).foregroundStyle(Theme.teal)
                Text("Point Roon at your Unsleeved folder").font(Theme.display(24))
            }
            HStack {
                Text(model.libraryFolder.path.replacingOccurrences(of: NSHomeDirectory(), with: "~"))
                    .font(.system(size: 13, design: .monospaced)).textSelection(.enabled)
                    .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.card, in: RoundedRectangle(cornerRadius: 8))
                Button("Copy") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(model.libraryFolder.path, forType: .string)
                }
                Button("Change…") { picking = true }
            }
            VStack(alignment: .leading, spacing: 10) {
                row("1", "Open Roon → Settings → Storage.")
                row("2", "Press “Add Folder” and choose the folder above. Roon watches it from then on.")
                row("3", "Every download you file here shows up in Roon within a minute, tagged and with artwork.")
                row("4", "Running Roon on a NAS or Nucleus? Make this folder a share, or move it there with “Change…”.")
            }
            Text("Everything lands as Artist/Album (Year)/. Code downloads are copied, so the zip stays in Downloads. Your own rips are moved.")
                .font(.system(size: 12)).foregroundStyle(Theme.inkSoft)
            HStack {
                Button("Show in Finder") {
                    try? FileManager.default.createDirectory(at: model.libraryFolder, withIntermediateDirectories: true)
                    NSWorkspace.shared.activateFileViewerSelecting([model.libraryFolder])
                }
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(28).frame(width: 520).background(Theme.paper)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.folder]) { r in
            if case .success(let url) = r { model.setLibrary(url) }
        }
    }

    private func row(_ n: String, _ t: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Text(n).font(Theme.rounded(12, .black)).foregroundStyle(Theme.paper)
                .frame(width: 22, height: 22).background(Theme.teal, in: Circle())
            Text(t).font(.system(size: 13)).fixedSize(horizontal: false, vertical: true)
        }
    }
}
