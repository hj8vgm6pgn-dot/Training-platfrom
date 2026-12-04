// Colours and number formats shared by the BTC5 widgets. Colours match the app (src/template.html).
import SwiftUI
import WidgetKit

extension Color {
    static let btcBg = Color(red: 16 / 255, green: 16 / 255, blue: 16 / 255)
    static let btcText = Color(red: 245 / 255, green: 245 / 255, blue: 242 / 255)
    static let btcMuted = Color(red: 141 / 255, green: 141 / 255, blue: 136 / 255)
    static let btcUp = Color(red: 55 / 255, green: 211 / 255, blue: 154 / 255)
    static let btcDown = Color(red: 1, green: 92 / 255, blue: 77 / 255)
    static func btcSide(_ side: String) -> Color { side == "down" ? .btcDown : .btcUp }
}

enum BTCFormat {
    static func money(_ v: Double, decimals: Int = 0) -> String {
        let f = NumberFormatter()
        f.numberStyle = .currency
        f.currencyCode = "USD"
        f.locale = Locale(identifier: "en_US")
        f.minimumFractionDigits = decimals
        f.maximumFractionDigits = decimals
        return f.string(from: NSNumber(value: v)) ?? "$\(Int(v))"
    }

    static func time(_ d: Date) -> String {
        let f = DateFormatter()
        f.timeStyle = .short
        f.dateStyle = .none
        return f.string(from: d)
    }

    static func arrow(_ side: String) -> String { side == "down" ? "▼" : "▲" }
    static func name(_ side: String) -> String { side == "down" ? "DOWN" : "UP" }
}

/// A small price line with a dashed line at the price to beat.
struct BTCSparkline: View {
    let points: [Double]
    let beat: Double
    let color: Color

    private func y(_ v: Double, _ height: CGFloat, _ lo: Double, _ span: Double) -> CGFloat {
        height * CGFloat(1 - (v - lo) / span)
    }

    var body: some View {
        GeometryReader { g in
            let lo = min(points.min() ?? beat, beat)
            let hi = max(points.max() ?? beat, beat)
            let span = max(hi - lo, 0.01)
            ZStack {
                Path { p in
                    let yb = y(beat, g.size.height, lo, span)
                    p.move(to: CGPoint(x: 0, y: yb))
                    p.addLine(to: CGPoint(x: g.size.width, y: yb))
                }
                .stroke(Color.btcMuted.opacity(0.7), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                if points.count > 1 {
                    Path { p in
                        for (i, v) in points.enumerated() {
                            let pt = CGPoint(x: g.size.width * CGFloat(i) / CGFloat(points.count - 1),
                                             y: y(v, g.size.height, lo, span))
                            if i == 0 { p.move(to: pt) } else { p.addLine(to: pt) }
                        }
                    }
                    .stroke(color, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                }
            }
        }
    }
}

extension View {
    /// iOS 17 needs widgets to declare their background this way; older versions just get a filled background.
    @ViewBuilder
    func btcWidgetBackground(_ color: Color) -> some View {
        if #available(iOS 17.0, *) {
            self.containerBackground(for: .widget) { color }
        } else {
            self.background(color)
        }
    }
}
