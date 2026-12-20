import Foundation

enum SwipeRatePolicy {
    static func preferred(maximum: Int, lowPower: Bool) -> Int? {
        guard !lowPower, maximum > 60 else { return nil }
        return min(120, maximum)
    }

    static func allowed(server: URL, scheme: String, host: String, port: Int, main: Bool) -> Bool {
        let standard = scheme == "https" ? 443 : 80
        return main && (scheme == "https" || scheme == "http") &&
            scheme == server.scheme && host == server.host &&
            (port == 0 ? standard : port) == (server.port ?? standard)
    }
}

#if canImport(UIKit)
import UIKit
import WebKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        NotificationCenter.default.addObserver(self, selector: #selector(installSwipeRate(_:)),
                                               name: UIScene.didActivateNotification, object: nil)
        return true
    }

    @objc private func installSwipeRate(_ notification: Notification) {
        guard let scene = notification.object as? UIWindowScene else { return }
        for window in scene.windows {
            guard let controller = window.rootViewController as? CAPBridgeViewController,
                  let webView = controller.webView, let server = controller.bridge?.config.serverURL else { continue }
            let handlers = webView.configuration.userContentController
            handlers.removeScriptMessageHandler(forName: SwipeRateHandler.name)
            handlers.add(SwipeRateHandler(webView: webView, server: server, scene: scene), name: SwipeRateHandler.name)
        }
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

// 화면마다 WKUserContentController가 소유한다. 손가락 좌표는 네이티브와 주고받지 않는다.
@MainActor
private final class SwipeRateHandler: NSObject, WKScriptMessageHandler {
    static let name = "foldySwipeRate"
    private weak var webView: WKWebView?
    private let server: URL
    private var displayLink: CADisplayLink?
    #if DEBUG
    private var ticks = 0
    private var firstTick: CFTimeInterval = 0
    #endif
    private var deadline: Timer?

    init(webView: WKWebView, server: URL, scene: UIWindowScene) {
        self.webView = webView
        self.server = server
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(stopFromCallback(_:)),
                                               name: UIScene.willDeactivateNotification, object: scene)
        NotificationCenter.default.addObserver(self, selector: #selector(stopFromCallback(_:)),
                                               name: .NSProcessInfoPowerStateDidChange, object: nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard let view = webView, message.webView === view,
              SwipeRatePolicy.allowed(server: server, scheme: origin.protocol, host: origin.host,
                                      port: origin.port, main: message.frameInfo.isMainFrame),
              let state = message.body as? String else { return }
        #if DEBUG
        if state == "start" || state == "stop" {
            print("[SwipeRate] \(state), screen maximum \(view.window?.windowScene?.screen.maximumFramesPerSecond ?? 0)")
        }
        #endif
        if state == "stop" { stop(); return }
        guard state == "start", displayLink == nil, let scene = view.window?.windowScene,
              scene.activationState == .foregroundActive,
              let hz = SwipeRatePolicy.preferred(maximum: scene.screen.maximumFramesPerSecond,
                                                 lowPower: ProcessInfo.processInfo.isLowPowerModeEnabled) else { return }
        let range = CAFrameRateRange(minimum: 60, maximum: Float(hz), preferred: Float(hz))
        let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
        link.preferredFrameRateRange = range
        displayLink = link
        link.add(to: .main, forMode: .common)
        #if DEBUG
        ticks = 0
        print("[SwipeRate] requested \(hz) Hz")
        #endif
        // 웹 프로세스가 종료되거나 이동 이벤트가 유실돼도 계속 고주사율로 남지 않는다.
        let timer = Timer(timeInterval: 6, target: self, selector: #selector(stopFromCallback(_:)), userInfo: nil, repeats: false)
        deadline = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    @objc private func tick(_ link: CADisplayLink) {
        if webView?.window == nil { stop(); return }
        #if DEBUG
        if ticks == 0 { firstTick = link.timestamp }
        ticks += 1
        #endif
    }

    @objc private func stopFromCallback(_ sender: Any) { stop() }

    private func stop() {
        deadline?.invalidate()
        deadline = nil
        #if DEBUG
        if let link = displayLink, ticks > 1, link.timestamp > firstTick {
            let rate = Double(ticks - 1) / (link.timestamp - firstTick)
            print("[SwipeRate] display link \(Int(rate.rounded())) Hz (not rendered FPS)")
        }
        #endif
        displayLink?.invalidate()
        displayLink = nil
    }
}
#endif
