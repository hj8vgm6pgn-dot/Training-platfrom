// The BTC5 home-screen and lock-screen widget: a live countdown to the end of the 5-minute round, plus the BTC
// price and the price to beat as of the last refresh (iPhone refreshes widgets roughly every 15 minutes).
// Reads public Binance prices only; nothing about the player. Same design as the Android widget.
import SwiftUI
import WidgetKit

struct BTC5Candle {
    let start: Date
    let open: Double
    let price: Double
    let fetched: Date
}

enum BTC5Prices {
    static let urls = [
        "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=5m&limit=1",
        "https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=5m&limit=1"
    ]

    static func fetch(_ i: Int = 0, _ done: @escaping (BTC5Candle?) -> Void) {
        guard i < urls.count, let url = URL(string: urls[i]) else { done(nil); return }
        var req = URLRequest(url: url)
        req.timeoutInterval = 8
        URLSession.shared.dataTask(with: req) { data, _, _ in
            if let data = data,
               let rows = (try? JSONSerialization.jsonObject(with: data)) as? [[Any]],
               let k = rows.first, k.count > 4,
               let t = k[0] as? NSNumber,
               let o = (k[1] as? String).flatMap(Double.init),
               let c = (k[4] as? String).flatMap(Double.init) {
                done(BTC5Candle(start: Date(timeIntervalSince1970: t.doubleValue / 1000), open: o, price: c, fetched: Date()))
            } else {
                fetch(i + 1, done)
            }
        }.resume()
    }
}

struct RoundEntry: TimelineEntry {
    let date: Date
    let start: Date
    let end: Date
    let candle: BTC5Candle?
}

struct RoundProvider: TimelineProvider {
    static func roundStart(_ d: Date) -> Date {
        Date(timeIntervalSince1970: (d.timeIntervalSince1970 / 300).rounded(.down) * 300)
    }

    func placeholder(in context: Context) -> RoundEntry {
        let s = RoundProvider.roundStart(Date())
        return RoundEntry(date: Date(), start: s, end: s.addingTimeInterval(300),
                          candle: BTC5Candle(start: s, open: 97380, price: 97412, fetched: Date()))
    }

    func getSnapshot(in context: Context, completion: @escaping (RoundEntry) -> Void) {
        if context.isPreview { completion(placeholder(in: context)); return }
        BTC5Prices.fetch { candle in
            let s = RoundProvider.roundStart(Date())
            completion(RoundEntry(date: Date(), start: s, end: s.addingTimeInterval(300), candle: candle))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<RoundEntry>) -> Void) {
        BTC5Prices.fetch { candle in
            let now = Date()
            let first = RoundProvider.roundStart(now)
            // One entry per round for the next hour, so the countdown always points at the right round.
            var entries: [RoundEntry] = []
            for i in 0..<12 {
                let s = first.addingTimeInterval(Double(i) * 300)
                entries.append(RoundEntry(date: i == 0 ? now : s, start: s, end: s.addingTimeInterval(300), candle: candle))
            }
            completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(15 * 60))))
        }
    }
}

struct RoundWidgetView: View {
    @Environment(\.widgetFamily) var family
    let entry: RoundEntry

    private var current: Bool {
        guard let c = entry.candle else { return false }
        return abs(c.start.timeIntervalSince(entry.start)) < 1
    }

    var body: some View {
        switch family {
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                HStack {
                    Text("BTC5").font(.caption2.bold())
                    Text(timerInterval: entry.start...entry.end, countsDown: true).font(.caption2.monospacedDigit())
                }
                if let c = entry.candle {
                    Text("BTC \(BTCFormat.money(c.price))").font(.headline)
                    if current {
                        Text("Beat \(BTCFormat.money(c.open)) \(BTCFormat.arrow(c.price >= c.open ? "up" : "down"))").font(.caption2)
                    }
                } else {
                    Text("Open BTC5").font(.caption)
                }
            }
            .btcWidgetBackground(Color.clear)
        default:
            VStack(alignment: .leading, spacing: 3) {
                Text("BTC5 · round ends in").font(.caption).foregroundColor(.btcMuted)
                Text(timerInterval: entry.start...entry.end, countsDown: true)
                    .font(.system(size: 34, weight: .semibold).monospacedDigit())
                    .foregroundColor(.btcText)
                if let c = entry.candle {
                    Text("BTC \(BTCFormat.money(c.price))").font(.subheadline).foregroundColor(.btcText)
                    if current {
                        let side = c.price >= c.open ? "up" : "down"
                        HStack {
                            Text("Beat \(BTCFormat.money(c.open))").font(.caption).foregroundColor(.btcMuted)
                            Spacer()
                            Text("\(BTCFormat.arrow(side)) \(BTCFormat.name(side))").font(.caption.bold()).foregroundColor(.btcSide(side))
                        }
                    } else {
                        Text("New round started").font(.caption).foregroundColor(.btcMuted)
                    }
                    Text("Updated \(BTCFormat.time(c.fetched))").font(.caption2).foregroundColor(.btcMuted)
                } else {
                    Text("Offline · tap to open BTC5").font(.caption2).foregroundColor(.btcMuted)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .btcWidgetBackground(Color.btcBg)
        }
    }
}

struct BTC5RoundWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "BTC5Round", provider: RoundProvider()) { entry in
            RoundWidgetView(entry: entry)
        }
        .configurationDisplayName("BTC5 round")
        .description("Countdown to the end of the 5-minute round, with the BTC price and the price to beat.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}
