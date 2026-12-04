// The app's main screen: Capacitor's web view plus BTC5's own native plugin (the round Live Activity).
// add_widgets.rb points Main.storyboard at this class instead of CAPBridgeViewController.
import UIKit
import Capacitor

class BTC5ViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(BTC5LiveActivityPlugin())
    }
}
