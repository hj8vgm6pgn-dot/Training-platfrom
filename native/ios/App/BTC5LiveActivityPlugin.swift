// Lets the web app start, update and end the round Live Activity (lock screen and Dynamic Island).
// JavaScript: Capacitor.registerPlugin('BTC5LiveActivity').show({...}) / .end({...}). See liveActivity in src/app.js.
import Foundation
import Capacitor
#if canImport(ActivityKit)
import ActivityKit
#endif

@objc(BTC5LiveActivityPlugin)
public class BTC5LiveActivityPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BTC5LiveActivityPlugin"
    public let jsName = "BTC5LiveActivity"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "show", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise)
    ]

    /// Start the activity for this round, or update it if it is already showing. Ends activities of older rounds.
    @objc func show(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { call.resolve(["shown": false]); return }
        guard ActivityAuthorizationInfo().areActivitiesEnabled,
              let start = call.getDouble("start"), let end = call.getDouble("end"),
              let beat = call.getDouble("beat"), let price = call.getDouble("price") else {
            call.resolve(["shown": false]); return
        }
        let history = (call.getArray("history") ?? []).compactMap { ($0 as? NSNumber)?.doubleValue }
        let state = BTC5RoundAttributes.ContentState(
            price: price, history: Array(history.suffix(40)), side: call.getString("side") ?? "up",
            stake: call.getDouble("stake") ?? 0, updated: Date(), result: nil, net: nil)
        let startDate = Date(timeIntervalSince1970: start)
        let endDate = Date(timeIntervalSince1970: end)
        let content = ActivityContent(state: state, staleDate: endDate.addingTimeInterval(20))
        Task {
            var current: Activity<BTC5RoundAttributes>? = nil
            for a in Activity<BTC5RoundAttributes>.activities {
                if current == nil && a.attributes.start == startDate && a.activityState == .active {
                    current = a
                } else {
                    await a.end(nil, dismissalPolicy: .immediate)
                }
            }
            if let a = current {
                await a.update(content)
                call.resolve(["shown": true])
                return
            }
            do {
                _ = try Activity.request(attributes: BTC5RoundAttributes(start: startDate, end: endDate, beat: beat),
                                         content: content, pushType: nil)
                call.resolve(["shown": true])
            } catch {
                call.resolve(["shown": false, "error": error.localizedDescription])
            }
        }
        #else
        call.resolve(["shown": false])
        #endif
    }

    /// End the activity. With a result it shows the outcome for 15 minutes; without one it disappears now.
    @objc func end(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.2, *) else { call.resolve(); return }
        let result = call.getString("result")
        let net = call.getDouble("net")
        let close = call.getDouble("close")
        Task {
            for a in Activity<BTC5RoundAttributes>.activities {
                if let result = result {
                    var s = a.content.state
                    s.result = result
                    s.net = net
                    s.updated = Date()
                    if let close = close { s.price = close }
                    await a.end(ActivityContent(state: s, staleDate: nil),
                                dismissalPolicy: .after(Date().addingTimeInterval(15 * 60)))
                } else {
                    await a.end(nil, dismissalPolicy: .immediate)
                }
            }
            call.resolve()
        }
        #else
        call.resolve()
        #endif
    }
}
