import SwiftUI

/// Colour and symbol per module type key (as in `p2 catalog`).
enum ModuleStyle {
    static func color(_ key: String) -> Color {
        switch key {
        case "drive": return .yellow
        case "amp": return .orange
        case "cab": return Color(red: 0.62, green: 0.48, blue: 0.36)
        case "dyna": return .green
        case "filter": return .purple
        case "mod": return .cyan
        case "delay": return .teal
        case "reverb": return .indigo
        case "eq": return .pink
        case "entire": return .red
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
