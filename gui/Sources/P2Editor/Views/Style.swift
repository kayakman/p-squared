import SwiftUI

import AppKit

/// A colour with one value for light and one for dark appearance.
func adaptive(light: NSColor, dark: NSColor) -> Color {
    Color(nsColor: NSColor(name: nil) { a in
        a.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
    })
}

private func rgb(_ r: Double, _ g: Double, _ b: Double) -> NSColor {
    NSColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: 1)
}

enum Palette {
    /// Orange accent, a little deeper on light backgrounds so text and controls keep contrast.
    static let accent = adaptive(light: rgb(222, 108, 0), dark: rgb(255, 149, 0))
    static let highlight = adaptive(light: rgb(255, 149, 0).withAlphaComponent(0.16), dark: rgb(255, 149, 0).withAlphaComponent(0.20))
}

/// Colour and symbol per module type key (as in `p2 catalog`). Light variants are darker:
/// yellow or cyan on a white card would be hard to read.
enum ModuleStyle {
    static func color(_ key: String) -> Color {
        switch key {
        case "drive": return adaptive(light: rgb(196, 150, 0), dark: rgb(255, 214, 10))
        case "amp": return adaptive(light: rgb(222, 108, 0), dark: rgb(255, 149, 0))
        case "cab": return adaptive(light: rgb(132, 96, 64), dark: rgb(176, 136, 100))
        case "dyna": return adaptive(light: rgb(36, 150, 64), dark: rgb(48, 209, 88))
        case "filter": return adaptive(light: rgb(150, 70, 200), dark: rgb(191, 90, 242))
        case "mod": return adaptive(light: rgb(0, 140, 190), dark: rgb(100, 210, 255))
        case "delay": return adaptive(light: rgb(0, 140, 140), dark: rgb(64, 200, 224))
        case "reverb": return adaptive(light: rgb(88, 86, 214), dark: rgb(125, 122, 255))
        case "eq": return adaptive(light: rgb(215, 40, 90), dark: rgb(255, 55, 95))
        case "entire": return adaptive(light: rgb(200, 40, 40), dark: rgb(255, 69, 58))
        default: return .gray
        }
    }

    static func symbol(_ key: String) -> String {
        switch key {
        case "drive": return "flame.fill"
        case "amp": return "dial.high.fill"
        case "cab": return "hifispeaker.fill"
        case "dyna": return "waveform.path.ecg"
        case "filter": return "line.3.horizontal.decrease"
        case "mod": return "waveform"
        case "delay": return "repeat"
        case "reverb": return "sparkles"
        case "eq": return "slider.vertical.3"
        case "entire": return "speaker.wave.3.fill"
        default: return "square"
        }
    }
}

extension Scale {
    /// Text sent to `p2 set` for a value shown on screen.
    func text(_ v: Double) -> String {
        if step >= 1 { return String(Int(v.rounded())) }
        let decimals = Swift.max(0, Int((-log10(step)).rounded(.up)))
        return String(format: "%.\(decimals)f", v)
    }

    func label(_ v: Double) -> String {
        let s = step >= 1 ? String(Int(v.rounded())) : text(v)
        return unit.map { "\(s) \($0)" } ?? s
    }
}
