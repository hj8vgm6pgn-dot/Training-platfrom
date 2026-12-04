// Shared by the app (which starts and updates the Live Activity) and the widget extension (which draws it).
// add_widgets.rb adds this file to both targets.
import Foundation
#if canImport(ActivityKit)
import ActivityKit

@available(iOS 16.1, *)
struct BTC5RoundAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var price: Double          // BTC price at the last update
        var history: [Double]      // up to 40 prices from this round, oldest first, for the small chart
        var side: String           // "up", "down" or "both": what the player holds
        var stake: Double          // dollars in play this round
        var updated: Date
        var result: String?        // "up" or "down" once the round has settled
        var net: Double?           // the player's profit or loss for the round, once settled
    }

    var start: Date                // round start
    var end: Date                  // round close
    var beat: Double               // price to beat (the round's opening price)
}
#endif
