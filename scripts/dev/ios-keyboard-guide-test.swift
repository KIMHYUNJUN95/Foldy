// swiftc ios/App/App/AppDelegate.swift scripts/dev/ios-keyboard-guide-test.swift -o /tmp/foldy-keyboard-guide
import Foundation

@main
struct KeyboardGuideTest {
    static func main() {
        func sample(_ measured: CGFloat, moving: Bool = false) -> KeyboardSample {
            KeyboardSample(measured: measured, limit: 400, safeBottom: 34, moving: moving)
        }
        func target(y: CGFloat, width: CGFloat = 430, seconds: Double = 0.25) -> KeyboardMotion? {
            KeyboardMotion(frame: CGRect(x: 0, y: y, width: width, height: 328),
                           viewport: CGRect(x: 0, y: 0, width: 430, height: 932), seconds: seconds)
        }
        precondition(target(y: 604)?.height == 328)
        precondition(target(y: 604)?.duration == 250)
        precondition(target(y: 932)?.height == 0)
        precondition(target(y: 500) == nil)
        precondition(target(y: 604, width: 180) == nil)
        precondition(target(y: 604, seconds: 0) == nil)
        precondition(target(y: 604, seconds: .nan) == nil)
        precondition(sample(34).height == 0)
        precondition(sample(-5).height == 0)
        precondition(sample(123.6).height == 124)
        precondition(sample(510).height == 400)
        precondition(sample(200, moving: true) != sample(200))
        precondition(sample(200.2) == sample(200.4))
        precondition(sample(0, moving: true) != sample(0))
    }
}
