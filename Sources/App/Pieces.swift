import SwiftUI

/// A vinyl record: grooves, a label in the cover's colour, a spindle hole. Spins when asked.
/// The disc itself is drawn as the pressing really is (colour, translucent, marbled, splatter, picture disc).
struct VinylDisc: View {
    var labelColor: Color
    var spinning: Bool
    var speed: Double = 1.8   // seconds per turn
    var look: VinylLook = .black
    var picture: NSImage? = nil
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(paused: !spinning || reduceMotion)) { tl in
            let angle = spinning && !reduceMotion ? tl.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: speed) / speed * 360 : 0
            disc.rotationEffect(.degrees(angle))
        }
    }

    private var disc: some View {
        GeometryReader { geo in
            let s = min(geo.size.width, geo.size.height)
            let light = look.isLight
            ZStack {
                VinylBody(look: look, picture: picture, size: s)
                ForEach(0..<14) { i in
                    Circle().stroke((light ? Color.black : Color.white).opacity(i % 3 == 0 ? 0.08 : 0.04), lineWidth: 0.8)
                        .padding(s * (0.04 + CGFloat(i) * 0.022))
                }
                // A highlight sweep, so the spin reads as a spin. Satin pressings get less shine.
                Circle().fill(AngularGradient(colors: [.clear, .white.opacity(look.satin ? 0.05 : 0.16), .clear, .clear,
                                                       .white.opacity(look.satin ? 0.03 : 0.1), .clear], center: .center))
                if look.kind != .picture {
                    Circle().fill(labelColor).frame(width: s * 0.36)
                        .overlay(Circle().strokeBorder(Color.black.opacity(0.15), lineWidth: 1))
                        .overlay(
                            Text("UNSLEEVED").font(.system(size: max(5, s * 0.032), weight: .heavy, design: .rounded))
                                .foregroundStyle(.white.opacity(0.75)).offset(y: -s * 0.09)
                        )
                }
                Circle().fill(Theme.paper).frame(width: s * 0.035)
            }
            .frame(width: s, height: s)
        }
        .aspectRatio(1, contentMode: .fit)
    }
}

/// The body of the disc for one look.
private struct VinylBody: View {
    let look: VinylLook
    let picture: NSImage?
    let size: CGFloat

    var body: some View {
        let base = look.colors.first ?? Theme.vinyl
        let second = look.colors.dropFirst().first ?? (look.kind == .marble ? Color.white.opacity(0.55) : .white)
        ZStack {
            switch look.kind {
            case .picture:
                if let picture { Image(nsImage: picture).resizable().aspectRatio(contentMode: .fill).clipShape(Circle()) }
                else { Circle().fill(base) }
            case .split:
                Circle().fill(AngularGradient(stops: [.init(color: base, location: 0), .init(color: base, location: 0.5),
                                                      .init(color: second, location: 0.5), .init(color: second, location: 1)], center: .center))
            case .marble:
                Circle().fill(base)
                Canvas { ctx, sz in
                    var rng = SeededRandom(seed: look.seed)
                    for _ in 0..<9 {
                        let r = sz.width * (0.18 + rng.next() * 0.3)
                        let c = CGPoint(x: rng.next() * sz.width, y: rng.next() * sz.height)
                        ctx.addFilter(.blur(radius: sz.width * 0.05))
                        ctx.fill(Path(ellipseIn: CGRect(x: c.x - r, y: c.y - r * 0.6, width: r * 2, height: r * 1.2)), with: .color(second.opacity(0.75)))
                    }
                }
                .clipShape(Circle())
            case .splatter:
                Circle().fill(base)
                Canvas { ctx, sz in
                    var rng = SeededRandom(seed: look.seed)
                    let colors = look.colors.count > 1 ? Array(look.colors.dropFirst()) : [Color.white, Theme.ink]
                    for i in 0..<70 {
                        let d = sz.width * (0.012 + rng.next() * 0.05)
                        let p = CGPoint(x: rng.next() * sz.width, y: rng.next() * sz.height)
                        ctx.fill(Path(ellipseIn: CGRect(x: p.x, y: p.y, width: d, height: d * (0.6 + rng.next() * 0.6))),
                                 with: .color(colors[i % colors.count].opacity(0.9)))
                    }
                }
                .clipShape(Circle())
            case .solid:
                Circle().fill(RadialGradient(colors: [base, base.opacity(0.92)], center: .center, startRadius: 0, endRadius: size / 2))
            }
            if look.translucent {
                // Light passing through: a soft bright rim and a see-through middle band.
                Circle().fill(RadialGradient(colors: [.white.opacity(0.0), .white.opacity(0.18), .white.opacity(0.35)],
                                             center: .center, startRadius: size * 0.2, endRadius: size / 2))
            }
            if look.neon { Circle().strokeBorder(base.opacity(0.9), lineWidth: 2).blur(radius: 3) }
        }
        .opacity(look.translucent ? 0.78 : 1)
    }
}

/// How a pressing looks, read from the free text Discogs keeps per format ("Red Translucent", "Black/White Splatter").
struct VinylLook: Equatable {
    enum Kind: Equatable { case solid, marble, splatter, split, picture }
    var kind: Kind = .solid
    var colors: [Color] = []
    var translucent = false
    var satin = false
    var neon = false
    var seed: UInt64 = 1

    static let black = VinylLook(colors: [Theme.vinyl])

    var isLight: Bool { colors.first.map { $0 != Theme.vinyl } ?? false }
    var isColoured: Bool { kind != .solid || translucent || isLight }

    static let palette: [(String, UInt32)] = [
        ("salmon", 0xF4A08A), ("bone", 0xEFE6D2), ("cream", 0xF3E7C9), ("white", 0xF7F5F0), ("milky", 0xF2EFE8),
        ("clear", 0xE9EEF0), ("coke bottle", 0x8FB8A2), ("grey", 0x8E9196), ("gray", 0x8E9196), ("silver", 0xC5C9CE),
        ("gold", 0xD9A93A), ("yellow", 0xF3C83A), ("mustard", 0xD2A232), ("orange", 0xEE7D2F), ("tangerine", 0xF2873A),
        ("red", 0xD1362F), ("burgundy", 0x7A1E2C), ("maroon", 0x6E1F28), ("oxblood", 0x5E1A1F), ("pink", 0xF08DB0),
        ("magenta", 0xC2307F), ("plum", 0x7B3F73), ("purple", 0x7A4BB0), ("violet", 0x7F55C4), ("lilac", 0xBFA3DA),
        ("lavender", 0xB9A8E0), ("blue", 0x2F6FD0), ("navy", 0x1F2F5E), ("aqua", 0x5ED1D0), ("turquoise", 0x2FB6B0),
        ("teal", 0x2E8C86), ("cyan", 0x41BCE0), ("mint", 0x9FE0C0), ("green", 0x3D9A52), ("olive", 0x7D8238),
        ("brown", 0x7A4E2E), ("tan", 0xC79C6E), ("beige", 0xD8C6A2), ("black", 0x17130F),
    ]

    /// Reads one format's free text. Words about labels or sleeves ("Red Labels") are ignored.
    static func parse(_ text: String?, descriptions: [String] = [], seed: Int = 1) -> VinylLook {
        var look = VinylLook()
        look.seed = UInt64(abs(seed) + 1)
        if descriptions.contains(where: { $0.localizedCaseInsensitiveContains("Picture Disc") }) { look.kind = .picture; return look }
        guard var t = text?.lowercased(), !t.isEmpty else { return .black }
        t = t.replacingOccurrences(of: #"\b[a-z]+\s+(spaceship\s+)?labels?\b|sunburst\s+labels?"#, with: " ", options: .regularExpression)
        // Colours in the order they appear.
        var found: [(Int, Color)] = []
        for (name, hex) in palette {
            var search = t.startIndex..<t.endIndex
            while let r = t.range(of: "\\b\(name)", options: .regularExpression, range: search) {
                if !found.contains(where: { $0.0 == t.distance(from: t.startIndex, to: r.lowerBound) }) {
                    found.append((t.distance(from: t.startIndex, to: r.lowerBound), Color(hex: hex)))
                }
                search = r.upperBound..<t.endIndex
            }
        }
        // "Clear Salmonpink" → salmon wins over pink at the same spot; keep the first per position.
        look.colors = found.sorted { $0.0 < $1.0 }.map(\.1)
        look.translucent = t.range(of: #"clear|transparent|translucent|see.through|crystal|coke bottle"#, options: .regularExpression) != nil
        look.satin = t.contains("satin") || t.contains("matte")
        look.neon = t.contains("neon")
        if t.range(of: #"splatter|splattered|speckle|confetti"#, options: .regularExpression) != nil { look.kind = .splatter }
        else if t.range(of: #"marble|swirl|mixed|cloudy|smoke|galaxy|haze|mist|vortex|tie.?dye|ripple"#, options: .regularExpression) != nil { look.kind = .marble }
        else if t.range(of: #"half|split|side a/|a.side"#, options: .regularExpression) != nil, look.colors.count > 1 { look.kind = .split }
        if look.colors.isEmpty {
            if look.translucent { look.colors = [Color(hex: 0xE9EEF0)] } else if look.kind == .solid { return .black } else { look.colors = [Theme.vinyl] }
        }
        // "Clear" alone is a colour of its own; "Clear Salmonpink" is salmon, see-through.
        if look.colors.count > 1, look.colors.first == Color(hex: 0xE9EEF0) { look.colors.removeFirst() }
        return look
    }

    /// The look of a record: its vinyl format's text and descriptions.
    static func of(_ r: Record) -> VinylLook {
        let vinyl = r.formats.first { $0.name == "Vinyl" }
        return parse(vinyl?.text, descriptions: vinyl?.descriptions ?? [], seed: r.id)
    }
}

/// The golden ticket that peeks out of sleeves with a confirmed code.
struct GoldenTicket: View {
    var text = "CODE INSIDE"
    var outline = false

    var body: some View {
        ZStack {
            TicketShape()
                .fill(outline ? AnyShapeStyle(Theme.card) : AnyShapeStyle(LinearGradient(colors: [Theme.ticket, Theme.ticketDeep], startPoint: .topLeading, endPoint: .bottomTrailing)))
            TicketShape()
                .stroke(outline ? Theme.ticketDeep : Theme.ink.opacity(0.25), style: StrokeStyle(lineWidth: 1.2, dash: outline ? [4, 3] : []))
            HStack(spacing: 4) {
                if outline { Image(systemName: "questionmark").font(.system(size: 9, weight: .black)) }
                Text(text).font(.system(size: 9.5, weight: .heavy, design: .rounded)).kerning(0.6).fixedSize()
            }
            .foregroundStyle(outline ? Theme.ink.opacity(0.75) : Theme.ink)
            .padding(.horizontal, 14)
        }
        .fixedSize(horizontal: true, vertical: false)
        .frame(minWidth: 104)
        .frame(height: 26)
        .shadow(color: .black.opacity(outline ? 0 : 0.18), radius: 2, y: 1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.spoken(text))
    }

    /// "CODE INSIDE" reads as "Code inside", not letter by letter.
    static func spoken(_ text: String) -> String {
        let t = text.lowercased()
        return t.prefix(1).uppercased() + t.dropFirst()
    }
}

struct TicketShape: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        let notch: CGFloat = 5
        p.move(to: CGPoint(x: r.minX + 4, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX - 4, y: r.minY))
        p.addQuadCurve(to: CGPoint(x: r.maxX, y: r.minY + 4), control: CGPoint(x: r.maxX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.midY - notch))
        p.addArc(center: CGPoint(x: r.maxX, y: r.midY), radius: notch, startAngle: .degrees(-90), endAngle: .degrees(90), clockwise: true)
        p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - 4))
        p.addQuadCurve(to: CGPoint(x: r.maxX - 4, y: r.maxY), control: CGPoint(x: r.maxX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX + 4, y: r.maxY))
        p.addQuadCurve(to: CGPoint(x: r.minX, y: r.maxY - 4), control: CGPoint(x: r.minX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX, y: r.midY + notch))
        p.addArc(center: CGPoint(x: r.minX, y: r.midY), radius: notch, startAngle: .degrees(90), endAngle: .degrees(-90), clockwise: true)
        p.addLine(to: CGPoint(x: r.minX, y: r.minY + 4))
        p.addQuadCurve(to: CGPoint(x: r.minX + 4, y: r.minY), control: CGPoint(x: r.minX, y: r.minY))
        return p
    }
}

/// Album art, or a printed-sleeve stand-in when there's no cover (CSV imports).
struct CoverArt: View {
    let record: Record
    let image: NSImage?

    var body: some View {
        ZStack {
            if let image {
                Image(nsImage: image).resizable().aspectRatio(contentMode: .fill)
            } else {
                let c = CoverColor.fallback(record.id)
                GeometryReader { geo in
                    if geo.size.width < Self.smallestWithText {
                        // A thumbnail: the printed title wouldn't fit, so the artist's initials stand in.
                        ZStack {
                            c
                            Text(Self.initials(record.artist)).font(Theme.rounded(geo.size.width * 0.36, .heavy))
                                .foregroundStyle(.white.opacity(0.9)).minimumScaleFactor(0.5).lineLimit(1)
                        }
                    } else {
                        ZStack(alignment: .bottomLeading) {
                            LinearGradient(colors: [c, c.opacity(0.75)], startPoint: .topLeading, endPoint: .bottomTrailing)
                            Circle().stroke(.white.opacity(0.25), lineWidth: 18).scaleEffect(1.3).offset(x: 50, y: -40)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(record.artist).font(Theme.rounded(12, .heavy)).foregroundStyle(.white.opacity(0.85)).lineLimit(2)
                                Text(record.title).font(Theme.display(16)).foregroundStyle(.white).lineLimit(3)
                            }
                            .padding(12)
                        }
                    }
                }
            }
        }
        .clipped()
    }

    /// Below this width the printed sleeve's title and artist would only show as "A…".
    static let smallestWithText: CGFloat = 100

    /// First and last word: "Boards of Canada" → "BC", "Björk" → "B", "The Testers (2)" → "TT".
    static func initials(_ artist: String) -> String {
        let words = artist.split(whereSeparator: { !$0.isLetter })
        guard let first = words.first?.first else { return "♪" }
        let last = words.count > 1 ? words.last?.first.map(String.init) ?? "" : ""
        return (String(first) + last).uppercased()
    }
}

/// The redeemed stamp.
struct RedeemedStamp: View {
    var body: some View {
        Text("UNSLEEVED ✓")
            .font(.system(size: 13, weight: .black, design: .rounded))
            .kerning(1)
            .foregroundStyle(Theme.tomato)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.tomato, lineWidth: 2.5))
            .background(Theme.card.opacity(0.85), in: RoundedRectangle(cornerRadius: 6))
            .rotationEffect(.degrees(-12))
    }
}

/// Confetti in the cover's colours plus ticket gold.
struct ConfettiBurst: View {
    var colors: [Color]
    var start: Date
    var duration: Double = 2.4

    var body: some View {
        TimelineView(.animation) { tl in
            let t = tl.date.timeIntervalSince(start)
            Canvas { ctx, size in
                guard t < duration else { return }
                var rng = SeededRandom(seed: 42)
                for i in 0..<120 {
                    let angle = Double(rng.next()) * .pi * 2
                    let speed = 260 + Double(rng.next()) * 420
                    let x0 = size.width / 2, y0 = size.height * 0.42
                    let x = x0 + cos(angle) * speed * t
                    let y = y0 + sin(angle) * speed * t * 0.8 + 520 * t * t
                    let rot = Angle.degrees(Double(rng.next()) * 360 + t * 540)
                    let w = 5 + rng.next() * 6, h = 3 + rng.next() * 5
                    var c = ctx
                    c.translateBy(x: x, y: y)
                    c.rotate(by: rot)
                    c.opacity = max(0, 1 - t / duration)
                    c.fill(Path(roundedRect: CGRect(x: -w / 2, y: -h / 2, width: w, height: h), cornerRadius: 1.5),
                           with: .color(colors[i % colors.count]))
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Shown while this Mac has no code index: without it nothing can be matched, so it says so and offers the download.
struct IndexMissingBanner: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "tray.and.arrow.down").font(.system(size: 16, weight: .semibold)).foregroundStyle(Theme.tomato)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("No code index on this Mac yet").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.ink)
                Text("It lists every vinyl release that came with a download. Get it once, then update it monthly.")
                    .font(.system(size: 12)).foregroundStyle(Theme.inkSoft).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            Button { Task { await model.updateIndex() } } label: {
                if model.indexUpdating {
                    HStack(spacing: 6) { ProgressView().controlSize(.small); Text("Downloading…") }
                } else {
                    Text("Update Code Index")
                }
            }
            .buttonStyle(.borderedProminent).tint(Theme.ink).disabled(model.indexUpdating)
        }
        .padding(12)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.tomato.opacity(0.35)))
        .accessibilityElement(children: .contain)
    }
}

/// An old crate that couldn't be refreshed on open: shown as last read, with a quiet way to try again.
struct RefreshBanner: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: model.refreshNotice == .needsToken ? "key" : "wifi.exclamationmark")
                .font(.system(size: 15, weight: .semibold)).foregroundStyle(Theme.inkSoft).accessibilityHidden(true)
            TimelineView(.everyMinute) { tl in
                Text(model.refreshNoticeText(now: tl.date)).font(.system(size: 12)).foregroundStyle(Theme.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if model.refreshNotice == .needsToken {
                Button("Connect Discogs") { model.showTokenSheet = true }.buttonStyle(.bordered)
            } else {
                Button("Try again") { Task { await model.refresh() } }.buttonStyle(.bordered).disabled(model.reading)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.ink.opacity(0.12)))
        .accessibilityElement(children: .contain)
    }
}

/// A pill-shaped filter chip.
struct Chip: View {
    let title: String
    let count: Int?
    let active: Bool
    var tint: Color = Theme.ink
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(title).font(Theme.rounded(13, .semibold))
                if let count {
                    Text("\(count)").font(Theme.rounded(11, .bold))
                        .padding(.horizontal, 6).padding(.vertical, 1)
                        .background(active ? Color.white.opacity(0.22) : tint.opacity(0.12), in: Capsule())
                }
            }
            .lineLimit(1).fixedSize()
            .padding(.horizontal, 14).padding(.vertical, 7)
            .foregroundStyle(active ? Theme.paper : Theme.ink)
            .background(active ? AnyShapeStyle(tint) : AnyShapeStyle(Theme.card), in: Capsule())
            .overlay(Capsule(style: .circular).strokeBorder(Theme.ink.opacity(active ? 0 : 0.12)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(count.map { "\($0)" } ?? "")
        .accessibilityAddTraits(active ? .isSelected : [])
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: active)
    }
}

/// The app icon: a teal sleeve, the record half out, a golden ticket. Rendered to PNG by `--snapshot <dir> --icon`.
struct AppIconArt: View {
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 230, style: .continuous).fill(Theme.paper)
                .padding(100)
                .shadow(color: .black.opacity(0.25), radius: 20, y: 12)
            VinylDisc(labelColor: Theme.tomato, spinning: false).frame(width: 520).offset(x: 130, y: 30)
            GoldenTicket(text: "CODE INSIDE").scaleEffect(3.2).rotationEffect(.degrees(-16)).offset(x: -40, y: -250)
            ZStack {
                RoundedRectangle(cornerRadius: 22).fill(Theme.teal)
                Circle().fill(Theme.ticket).frame(width: 300).offset(y: -30)
                Circle().fill(Theme.tomato).frame(width: 150).offset(y: -30)
            }
            .frame(width: 480, height: 480).offset(x: -90, y: 30)
            .shadow(color: .black.opacity(0.25), radius: 14, y: 8)
        }
        .frame(width: 1024, height: 1024)
    }
}
