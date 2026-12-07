import AppKit
import SwiftUI
import XCTest
@testable import Unsleeved

/// Grey text stays readable: WCAG AA (4.5:1) on every paper colour.
final class QualityTests: XCTestCase {
    private func rgba(_ c: Color) -> (r: Double, g: Double, b: Double, a: Double) {
        let n = NSColor(c).usingColorSpace(.sRGB)!
        return (Double(n.redComponent), Double(n.greenComponent), Double(n.blueComponent), Double(n.alphaComponent))
    }

    private func luminance(_ r: Double, _ g: Double, _ b: Double) -> Double {
        func lin(_ v: Double) -> Double { v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    }

    /// WCAG contrast of a (possibly translucent) text colour drawn on an opaque background.
    private func contrast(_ text: Color, on background: Color) -> Double {
        let t = rgba(text), bg = rgba(background)
        let r = t.r * t.a + bg.r * (1 - t.a), g = t.g * t.a + bg.g * (1 - t.a), b = t.b * t.a + bg.b * (1 - t.a)
        let l1 = luminance(bg.r, bg.g, bg.b), l2 = luminance(r, g, b)
        return (max(l1, l2) + 0.05) / (min(l1, l2) + 0.05)
    }

    func testSoftInkMeetsAAOnEveryPaper() {
        for (name, bg) in [("paper", Theme.paper), ("paperDeep", Theme.paperDeep), ("card", Theme.card)] {
            XCTAssertGreaterThanOrEqual(contrast(Theme.inkSoft, on: bg), 4.5, "inkSoft on \(name)")
        }
    }
}
