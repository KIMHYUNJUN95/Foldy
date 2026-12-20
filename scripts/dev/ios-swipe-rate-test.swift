// swiftc ios/App/App/AppDelegate.swift scripts/dev/ios-swipe-rate-test.swift -o /tmp/foldy-swipe-rate
import Foundation

@main
struct SwipeRateTest {
    static func main() {
        precondition(SwipeRatePolicy.preferred(maximum: 120, lowPower: false) == 120)
        precondition(SwipeRatePolicy.preferred(maximum: 144, lowPower: false) == 120)
        precondition(SwipeRatePolicy.preferred(maximum: 90, lowPower: false) == 90)
        precondition(SwipeRatePolicy.preferred(maximum: 60, lowPower: false) == nil)
        precondition(SwipeRatePolicy.preferred(maximum: 120, lowPower: true) == nil)
        let server = URL(string: "https://example.test")!
        func allowed(_ host: String, _ port: Int, _ main: Bool = true) -> Bool {
            SwipeRatePolicy.allowed(server: server, scheme: "https", host: host, port: port, main: main)
        }
        precondition(allowed("example.test", 0))
        precondition(allowed("example.test", 443))
        precondition(!allowed("example.test", 443, false))
        precondition(!allowed("example.test", 8443))
        precondition(!allowed("other.test", 443))
        precondition(!SwipeRatePolicy.allowed(server: server, scheme: "http", host: "example.test", port: 0, main: true))
        print("SwipeRatePolicy passed")
    }
}
