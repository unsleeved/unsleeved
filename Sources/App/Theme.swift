import AppKit
import SwiftUI

enum Theme {
    static let paper = Color(hex: 0xF5EEE2)
    static let paperDeep = Color(hex: 0xEADFCC)
    static let card = Color(hex: 0xFBF7F0)
    static let ink = Color(hex: 0x231C18)
    /// Secondary text. 0.68 keeps WCAG AA (4.5:1) on paper, paperDeep and card; QualityTests checks it.
    static let inkSoft = Color(hex: 0x231C18).opacity(0.68)
    static let ticket = Color(hex: 0xF2BE2E)
    static let ticketDeep = Color(hex: 0xD99A12)
    static let tomato = Color(hex: 0xE4563B)
    static let teal = Color(hex: 0x2E7C77)
    static let vinyl = Color(hex: 0x17130F)

    static func display(_ size: CGFloat, _ weight: Font.Weight = .bold) -> Font { .system(size: size, weight: weight, design: .serif) }
    static func rounded(_ size: CGFloat, _ weight: Font.Weight = .semibold) -> Font { .system(size: size, weight: weight, design: .rounded) }
}

extension Color {
    init(hex: UInt32, alpha: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255, opacity: alpha)
    }
}

/// Paper grain: a few hundred faint dots, drawn once.
struct PaperBackground: View {
    var body: some View {
        Theme.paper
            .overlay(
                Canvas { ctx, size in
                    var rng = SeededRandom(seed: 7)
                    for _ in 0..<Int(size.width * size.height / 900) {
                        let p = CGPoint(x: rng.next() * size.width, y: rng.next() * size.height)
                        ctx.fill(Path(ellipseIn: CGRect(origin: p, size: CGSize(width: 1.4, height: 1.4))),
                                 with: .color(Theme.ink.opacity(0.035)))
                    }
                }
            )
            .ignoresSafeArea()
    }
}

struct SeededRandom {
    var state: UInt64
    init(seed: UInt64) { state = seed &* 6364136223846793005 &+ 1442695040888963407 }
    mutating func next() -> CGFloat {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        return CGFloat((state >> 33) & 0xFFFFFF) / CGFloat(0xFFFFFF)
    }
}

/// The average colour of a cover, used to tint the record label and the detail page.
enum CoverColor {
    private static var cache: [Int: NSColor] = [:]

    static func of(_ image: NSImage?, id: Int) -> Color {
        if let c = cache[id] { return Color(nsColor: c) }
        guard let image, let tiff = image.tiffRepresentation, let ci = CIImage(data: tiff) else { return fallback(id) }
        let filter = CIFilter(name: "CIAreaAverage", parameters: [kCIInputImageKey: ci, kCIInputExtentKey: CIVector(cgRect: ci.extent)])!
        var px = [UInt8](repeating: 0, count: 4)
        CIContext().render(filter.outputImage!, toBitmap: &px, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1),
                           format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
        let c = NSColor(srgbRed: CGFloat(px[0]) / 255, green: CGFloat(px[1]) / 255, blue: CGFloat(px[2]) / 255, alpha: 1)
        cache[id] = c
        return Color(nsColor: c)
    }

    static func fallback(_ id: Int) -> Color {
        let palette: [UInt32] = [0xE4563B, 0x2E7C77, 0xF2BE2E, 0x6B4E9B, 0x3A6EA5, 0xC0507A, 0x5E8C4A]
        return Color(hex: palette[abs(id) % palette.count])
    }
}
