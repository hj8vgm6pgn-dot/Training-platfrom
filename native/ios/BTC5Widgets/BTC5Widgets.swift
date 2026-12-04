// Entry point of the BTC5 widget extension: the home/lock-screen round widget and the round Live Activity.
import SwiftUI
import WidgetKit

@main
struct BTC5Widgets: WidgetBundle {
    var body: some Widget {
        BTC5RoundWidget()
        BTC5RoundLiveActivity()
    }
}
