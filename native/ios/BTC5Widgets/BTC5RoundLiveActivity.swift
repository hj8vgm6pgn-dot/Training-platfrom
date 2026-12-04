// The lock-screen Live Activity and Dynamic Island shown while the player has money in the current round.
// The app starts it on the first trade of a round, updates it every few seconds while open, and ends it with
// the result. The countdown ticks by itself even when the app is closed.
import ActivityKit
import SwiftUI
import WidgetKit

struct BTC5RoundLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: BTC5RoundAttributes.self) { context in
            RoundLockView(attrs: context.attributes, state: context.state, stale: context.isStale)
                .activityBackgroundTint(Color.btcBg)
                .activitySystemActionForegroundColor(Color.btcText)
        } dynamicIsland: { context in
            let leading = context.state.price >= context.attributes.beat ? "up" : "down"
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("BTC5").font(.caption2).foregroundColor(.btcMuted)
                        Text(RoundText.holding(context.state))
                            .font(.caption.bold())
                            .foregroundColor(.btcSide(context.state.side))
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    RoundTimer(attrs: context.attributes, state: context.state, stale: context.isStale)
                        .font(.title3.monospacedDigit().bold())
                        .foregroundColor(.btcText)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(alignment: .center, spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("BTC \(BTCFormat.money(context.state.price))").font(.subheadline.bold()).foregroundColor(.btcText)
                            Text("Beat \(BTCFormat.money(context.attributes.beat))").font(.caption2).foregroundColor(.btcMuted)
                        }
                        BTCSparkline(points: context.state.history, beat: context.attributes.beat, color: .btcSide(leading))
                            .frame(height: 30)
                    }
                }
            } compactLeading: {
                Text(BTCFormat.arrow(context.state.side))
                    .foregroundColor(.btcSide(context.state.side))
            } compactTrailing: {
                RoundTimer(attrs: context.attributes, state: context.state, stale: context.isStale)
                    .monospacedDigit()
                    .frame(maxWidth: 46)
                    .foregroundColor(.btcText)
            } minimal: {
                Text(BTCFormat.arrow(context.state.side))
                    .foregroundColor(.btcSide(context.state.side))
            }
        }
    }
}

enum RoundText {
    static func holding(_ s: BTC5RoundAttributes.ContentState) -> String {
        if s.side == "both" { return "UP + DOWN \(BTCFormat.money(s.stake))" }
        return "\(BTCFormat.arrow(s.side)) \(BTCFormat.name(s.side)) \(BTCFormat.money(s.stake))"
    }

    static func footer(_ s: BTC5RoundAttributes.ContentState, beat: Double, stale: Bool) -> String {
        if let net = s.net, s.result != nil {
            if net > 0.005 { return "You won \(BTCFormat.money(net, decimals: 2))" }
            if net < -0.005 { return "You lost \(BTCFormat.money(-net, decimals: 2))" }
            return "You broke even"
        }
        if stale { return "Round closed · open BTC5 for your result" }
        let leading = s.price >= beat ? "up" : "down"
        return "\(BTCFormat.name(leading)) is ahead · updated \(BTCFormat.time(s.updated))"
    }
}

/// Live countdown to the close, or the result once the round is over.
struct RoundTimer: View {
    let attrs: BTC5RoundAttributes
    let state: BTC5RoundAttributes.ContentState
    let stale: Bool

    var body: some View {
        if let result = state.result {
            Text("\(BTCFormat.name(result)) won").foregroundColor(.btcSide(result))
        } else if stale {
            Text("Closed")
        } else {
            Text(timerInterval: attrs.start...attrs.end, countsDown: true)
                .multilineTextAlignment(.trailing)
        }
    }
}

struct RoundLockView: View {
    let attrs: BTC5RoundAttributes
    let state: BTC5RoundAttributes.ContentState
    let stale: Bool

    var body: some View {
        let leading = state.price >= attrs.beat ? "up" : "down"
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("BTC5").font(.caption.bold()).foregroundColor(.btcMuted)
                Text(RoundText.holding(state)).font(.subheadline.bold()).foregroundColor(.btcSide(state.side))
                Spacer()
                RoundTimer(attrs: attrs, state: state, stale: stale)
                    .font(.title2.monospacedDigit().bold())
                    .foregroundColor(.btcText)
                    .frame(maxWidth: 110, alignment: .trailing)
            }
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("BTC \(BTCFormat.money(state.price))").font(.headline).foregroundColor(.btcText)
                    Text("Beat \(BTCFormat.money(attrs.beat))").font(.caption).foregroundColor(.btcMuted)
                }
                BTCSparkline(points: state.history, beat: attrs.beat, color: .btcSide(leading))
                    .frame(height: 40)
            }
            Text(RoundText.footer(state, beat: attrs.beat, stale: stale))
                .font(.caption2)
                .foregroundColor(state.result == nil ? .btcMuted : .btcSide((state.net ?? 0) >= 0 ? "up" : "down"))
        }
        .padding(14)
    }
}
