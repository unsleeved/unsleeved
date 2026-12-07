import SwiftUI

struct CrateView: View {
    @EnvironmentObject var model: AppModel
    var posedHover: Int? = nil
    @FocusState private var searchFocused: Bool

    private let columns = [GridItem(.adaptive(minimum: 196, maximum: 230), spacing: 44)]

    var body: some View {
        GeometryReader { geo in
            // Small windows (a 13-inch screen) get a narrower detail panel and a tighter header.
            let detailWidth: CGFloat = geo.size.width < 1100 ? 380 : 440
            let column = geo.size.width - (model.selected == nil ? 0 : detailWidth)
            crate(detailWidth: detailWidth, narrow: column < 640)
        }
        .sheet(isPresented: $model.showRoonGuide) { RoonGuide().environmentObject(model) }
        .sheet(isPresented: $model.showContributions) { ContributionsSheet().environmentObject(model) }
        .onChange(of: model.searchFocusRequest) { _, _ in searchFocused = true }
    }

    private func crate(detailWidth: CGFloat, narrow: Bool) -> some View {
        ZStack {
            PaperBackground()
            HStack(spacing: 0) {
                VStack(spacing: 0) {
                    header(narrow: narrow)
                    ScrollView {
                        if model.shown.isEmpty { empty.padding(.top, 80) }
                        LazyVGrid(columns: columns, spacing: 46) {
                            ForEach(model.shown) { r in
                                RecordCard(record: r, forcedHover: posedHover == r.id)
                                    .onTapGesture { select(r) }
                                    .accessibilityAction { select(r) }
                            }
                        }
                        .padding(.horizontal, 36).padding(.top, 30).padding(.bottom, 24)
                        .animation(.spring(response: 0.45, dampingFraction: 0.8), value: model.filter)
                        NoticeFooter()
                    }
                }
                if let r = model.selected {
                    DetailView(record: r)
                        .frame(width: detailWidth)
                        .transition(.move(edge: .trailing).combined(with: .opacity))
                        .id(r.id)
                }
            }
        }
    }

    private func select(_ r: Record) {
        withAnimation(.spring(response: 0.45, dampingFraction: 0.85)) { model.selected = r }
    }

    /// When the collection was read, and the index it was checked against. Ticks over once a minute.
    private func readLine(index: Bool) -> some View {
        TimelineView(.everyMinute) { tl in
            let read = model.collectionSummary(now: tl.date)
            let idx = model.indexUpdating ? "Downloading the code index…" : model.indexSummary
            Text(index ? [read, idx].filter { !$0.isEmpty }.joined(separator: " · ") : read)
                .font(.system(size: 11)).foregroundStyle(Theme.inkSoft).lineLimit(1).fixedSize()
        }
    }

    /// Three rows that step down gracefully: full labels, then shorter ones, then icons, so nothing wraps mid-word.
    private func header(narrow: Bool) -> some View {
        let c = model.counts
        return VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .center, spacing: 10) {
                Text("Unsleeved").font(Theme.display(narrow ? 26 : 34, .black)).foregroundStyle(Theme.ink).lineLimit(1).fixedSize()
                Spacer(minLength: 12)
                TextField("Search artist, album, label", text: $model.search)
                    .focused($searchFocused)
                    .accessibilityLabel("Search artist, album or label")
                    .textFieldStyle(.plain).font(.system(size: 13)).lineLimit(1)
                    .padding(.horizontal, 12).padding(.vertical, 7)
                    .background(Theme.card, in: Capsule()).overlay(Capsule(style: .circular).strokeBorder(Theme.ink.opacity(0.1)))
                    .frame(minWidth: narrow ? 110 : 130, maxWidth: 240)
                roonButton(label: !narrow).fixedSize()
                Button { Task { await model.refresh() } } label: { Image(systemName: "arrow.clockwise") }
                    .buttonStyle(.bordered).help("Read the collection again").disabled(model.reading)
                    .accessibilityLabel("Read the collection again")
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 22) {
                    stat("\(model.waiting)", "codes waiting", Theme.ticketDeep)
                    stat("\(c.likely)", "likely", Theme.teal)
                    stat("\(c.redeemed)", "unsleeved", Theme.tomato)
                    Text("of \(c.total) records in your crates").font(.system(size: 12)).foregroundStyle(Theme.inkSoft).lineLimit(1).fixedSize()
                    Spacer(minLength: 16)
                    contributionsButton(compact: false)
                }
                HStack(spacing: 18) {
                    stat("\(model.waiting)", "waiting", Theme.ticketDeep)
                    stat("\(c.likely)", "likely", Theme.teal)
                    stat("\(c.redeemed)", "unsleeved", Theme.tomato)
                    Spacer(minLength: 12)
                    contributionsButton(compact: false)
                }
                HStack(spacing: 14) {
                    stat("\(model.waiting)", "waiting", Theme.ticketDeep)
                    stat("\(c.likely)", "likely", Theme.teal)
                    stat("\(c.redeemed)", "done", Theme.tomato)
                    Spacer(minLength: 8)
                    contributionsButton(compact: true)
                }
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    chips(short: false)
                    Spacer(minLength: 16)
                    readLine(index: true)
                }
                HStack(spacing: 8) { chips(short: false); Spacer(minLength: 16); readLine(index: false) }
                HStack(spacing: 6) { chips(short: true); Spacer(minLength: 12); readLine(index: false) }
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 6) { chips(short: true); Spacer(minLength: 0) }
                    readLine(index: false)
                }
            }
            if model.refreshNotice != nil { RefreshBanner() }
            if model.index == nil { IndexMissingBanner() }
        }
        .padding(.horizontal, 32).padding(.top, 22).padding(.bottom, 14)
    }

    @ViewBuilder private func chips(short: Bool) -> some View {
        let c = model.counts
        Chip(title: short ? "Waiting" : "Codes waiting", count: model.waiting,
             active: model.filter == .confirmed, tint: Theme.ink) { model.filter = .confirmed }
        Chip(title: "Likely", count: c.likely, active: model.filter == .likely, tint: Theme.teal) { model.filter = .likely }
        Chip(title: short ? "Done" : "Unsleeved", count: c.redeemed, active: model.filter == .redeemed, tint: Theme.tomato) { model.filter = .redeemed }
        Chip(title: short ? "All" : "Whole crate", count: c.total, active: model.filter == .all) { model.filter = .all }
    }

    private func roonButton(label: Bool) -> some View {
        Button { model.showRoonGuide = true } label: {
            if label { Label("Roon folder", systemImage: "music.note.house").font(Theme.rounded(13)) }
            else { Image(systemName: "music.note.house") }
        }
        .buttonStyle(.bordered).tint(Theme.teal).help("Point Roon at your Unsleeved folder")
        .accessibilityLabel("Roon folder")
    }

    /// Secondary, like Discogs's own "Edit" links: a quiet button with a small count when there's something to add.
    private func contributionsButton(compact: Bool) -> some View {
        let list = model.contributions
        let toAdd = list.filter { $0.status == .toAdd }.count
        return Button { model.showContributions = true } label: {
            HStack(spacing: 6) {
                Image(systemName: "square.and.pencil")
                if !compact { Text("Contribute").lineLimit(1) }
                if toAdd > 0 {
                    Text("\(toAdd)").font(Theme.rounded(10, .bold)).foregroundStyle(.white)
                        .padding(.horizontal, 5).padding(.vertical, 1).background(Theme.tomato, in: Capsule())
                }
            }
            .font(Theme.rounded(12, .semibold)).fixedSize()
        }
        .buttonStyle(.bordered)
        .help(toAdd > 0 ? "\(toAdd) code\(toAdd == 1 ? "" : "s") you found that Discogs doesn't mention" : "Your contributions to Discogs")
        .accessibilityLabel("Contribute")
        .accessibilityValue(toAdd > 0 ? "\(toAdd) to add" : "")
    }

    private func stat(_ n: String, _ label: String, _ color: Color) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(n).font(Theme.display(30, .black)).foregroundStyle(color).contentTransition(.numericText())
            Text(label).font(Theme.rounded(13, .medium)).foregroundStyle(Theme.ink.opacity(0.7))
        }
        .lineLimit(1).fixedSize()
        .accessibilityElement(children: .combine)
    }

    /// What an empty grid says: an empty collection, no index, a search with no match, or a filter with nothing in it.
    private var empty: some View {
        let q = model.search.trimmingCharacters(in: .whitespacesAndNewlines)
        let (icon, text, button, action): (String, String, String, () -> Void) = {
            if model.records.isEmpty {
                return ("square.stack", "Your Discogs collection is empty. Add some records there, then read it again.",
                        "Read Collection Again", { Task { await model.refresh() } })
            }
            if !q.isEmpty {
                return model.filter == .all
                    ? ("magnifyingglass", "Nothing in your crates matches “\(q)”.", "Clear search", { model.search = "" })
                    : ("magnifyingglass", "Nothing here matches “\(q)”.", "Search the whole crate", { model.filter = .all })
            }
            if model.index == nil, model.filter != .redeemed, model.filter != .all {
                return ("tray.and.arrow.down", "Without the code index we can't tell which records came with a download.",
                        "Update Code Index", { Task { await model.updateIndex() } })
            }
            switch model.filter {
            case .redeemed:
                return ("ticket", "Nothing unsleeved yet. Redeem your first code and it lands here.", "Show codes waiting", { model.filter = .confirmed })
            case .confirmed:
                return ("ticket", model.counts.confirmed > 0 ? "No codes waiting. Every confirmed code is redeemed!"
                                                               : "No confirmed codes in this collection. Have a look at the likely ones.",
                        "Show the whole crate", { model.filter = .all })
            case .likely:
                return ("ticket", "No likely codes. Your crate is either very vintage or very tidy.", "Show the whole crate", { model.filter = .all })
            case .all:
                return ("magnifyingglass", "Nothing here.", "Read Collection Again", { Task { await model.refresh() } })
            }
        }()
        return VStack(spacing: 14) {
            Image(systemName: icon).font(.system(size: 40)).foregroundStyle(Theme.ticketDeep).accessibilityHidden(true)
            Text(text).font(Theme.display(18, .regular)).foregroundStyle(Theme.ink)
                .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 24)
            Button(button, action: action)
                .buttonStyle(.borderedProminent).tint(Theme.ink).controlSize(.large)
                .disabled(model.indexUpdating && button == "Update Code Index")
        }
        .frame(maxWidth: .infinity)
    }
}

/// A cover in the crate. Hover: the record slides out and spins; confirmed or likely codes show a ticket peeking out, in Whole crate only.
struct RecordCard: View {
    @EnvironmentObject var model: AppModel
    let record: Record
    var forcedHover = false
    @State private var hover = false

    /// What VoiceOver reads for a cover: "Title, Artist" and the verdict.
    static func accessibilityText(record: Record, verdict: Verdict, state: RecordState) -> (label: String, value: String) {
        let label = [record.title, record.artist].filter { !$0.isEmpty }.joined(separator: ", ")
        return (label, state.redeemed ? "\(verdict.label), unsleeved" : verdict.label)
    }

    var body: some View {
        let v = model.verdict(record)
        let s = model.state(record)
        let img = model.covers[record.id]
        let isHover = hover || forcedHover
        let selected = model.selected?.id == record.id
        let look = VinylLook.of(record)
        VStack(alignment: .leading, spacing: 10) {
            ZStack(alignment: .topLeading) {
                // The record behind the sleeve.
                VinylDisc(labelColor: CoverColor.of(img, id: record.id), spinning: isHover, look: look, picture: img)
                    .frame(width: 168, height: 168)
                    .offset(x: isHover ? 104 : (look.isColoured ? 22 : 8))
                // The ticket behind the sleeve, peeking up. Only in the whole crate: in a filtered view every
                // tile would carry the same one, which says nothing.
                if model.filter == .all, v.isConfirmed || v.isLikely, !s.redeemed {
                    GoldenTicket(text: v.isConfirmed ? "CODE INSIDE" : "MAYBE A CODE", outline: v.isLikely)
                        .rotationEffect(.degrees(isHover ? -6 : -2), anchor: .bottomLeading)
                        .offset(x: 40, y: isHover ? -30 : -21)
                }
                CoverArt(record: record, image: img)
                    .frame(width: 178, height: 178)
                    .clipShape(RoundedRectangle(cornerRadius: 5))
                    .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(selected ? Theme.tomato : .black.opacity(0.08), lineWidth: selected ? 3 : 1))
                    .shadow(color: .black.opacity(isHover ? 0.28 : 0.16), radius: isHover ? 14 : 6, y: isHover ? 10 : 4)
                    .overlay(alignment: .center) { if s.redeemed { RedeemedStamp() } }
                    .rotationEffect(.degrees(isHover ? -2.5 : 0))
            }
            .frame(width: 178, height: 178)
            .padding(.top, 14)
            VStack(alignment: .leading, spacing: 2) {
                Text(record.title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                Text(record.artist).font(.system(size: 12.5)).foregroundStyle(Theme.ink.opacity(0.75)).lineLimit(1)
                Text(record.subtitle).font(.system(size: 11)).foregroundStyle(Theme.inkSoft).lineLimit(1)
            }
            .frame(width: 178, alignment: .leading)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.accessibilityText(record: record, verdict: v, state: s).label)
        .accessibilityValue(Self.accessibilityText(record: record, verdict: v, state: s).value)
        .accessibilityHint([record.subtitle, "Opens the details"].filter { !$0.isEmpty }.joined(separator: ". "))
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
        .zIndex(isHover ? 10 : 0)
        .onHover { h in withAnimation(.spring(response: 0.42, dampingFraction: 0.68)) { hover = h } }
        .help(v.label)
    }
}
