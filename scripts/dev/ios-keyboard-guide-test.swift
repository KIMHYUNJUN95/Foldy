// swiftc ios/App/App/AppDelegate.swift scripts/dev/ios-keyboard-guide-test.swift -o /tmp/foldy-keyboard-guide
import Foundation

@main
struct KeyboardGuideTest {
    static func main() {
        func sample(_ measured: CGFloat, moving: Bool = false) -> KeyboardSample {
            KeyboardSample(measured: measured, limit: 400, safeBottom: 34, moving: moving)
        }
        precondition(sample(34).height == 0)
        precondition(sample(-5).height == 0)
        precondition(sample(123.6).height == 124)
        precondition(sample(510).height == 400)
        precondition(sample(200, moving: true) != sample(200))
        precondition(sample(200.2) == sample(200.4))
        precondition(sample(0, moving: true) != sample(0))
    }
}
