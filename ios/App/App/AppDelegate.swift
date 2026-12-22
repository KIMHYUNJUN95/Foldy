import Foundation
import CoreGraphics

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

struct KeyboardSample: Equatable {
    let height: Int
    let moving: Bool

    init(measured: CGFloat, limit: CGFloat, safeBottom: CGFloat, moving: Bool) {
        let bounded = min(max(0, measured), max(0, limit))
        // iOS 16은 키보드를 닫아도 가이드가 홈 표시줄만큼 남는다.
        height = bounded.isFinite && bounded > safeBottom ? Int(bounded.rounded()) : 0
        self.moving = moving
    }
}

struct KeyboardMotion: Equatable {
    let height: Int
    let duration: Int

    init?(frame: CGRect, viewport: CGRect, seconds: Double) {
        guard seconds.isFinite, seconds >= 0.001, seconds <= 1.5,
              !viewport.isEmpty, !frame.isNull,
              [frame.minX, frame.minY, frame.maxX, frame.maxY, viewport.height].allSatisfy({ $0.isFinite }),
              frame.minX <= viewport.minX + 1, frame.maxX >= viewport.maxX - 1,
              frame.maxY >= viewport.maxY - 1, frame.minY > viewport.minY else { return nil }
        height = Int(max(0, viewport.maxY - frame.minY).rounded())
        duration = Int((seconds * 1000).rounded())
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
            NativeReplyPlugin.install(controller, web: webView)
            KeyboardProbe.install(webView, server: server, scene: scene)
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

// 웹뷰 자체의 크기는 바꾸지 않는다. 투명한 뷰의 높이만 키보드 가이드에 묶는다.
@MainActor
private final class KeyboardProbe: UIView, WKScriptMessageHandler {
    static let name = "foldyKeyboard"
    private weak var web: WKWebView?
    private let server: URL
    private var enabled = false
    private var link: CADisplayLink?
    private var deadline: CFTimeInterval = 0
    private var sending = false
    private var sampleScheduled = false
    private var completionRequested = false
    private var pending: KeyboardSample?
    private var last: KeyboardSample?
    private var motion: KeyboardMotion?

    static func install(_ web: WKWebView, server: URL, scene: UIWindowScene) {
        if let probe = web.subviews.compactMap({ $0 as? KeyboardProbe }).first {
            probe.resume()
            return
        }
        let probe = KeyboardProbe(web, server: server, scene: scene)
        web.configuration.userContentController.add(probe, name: name)
        probe.resume()
    }

    private init(_ web: WKWebView, server: URL, scene: UIWindowScene) {
        self.server = server
        self.web = web
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        isAccessibilityElement = false
        backgroundColor = .clear
        translatesAutoresizingMaskIntoConstraints = false
        web.addSubview(self)
        let guide = web.keyboardLayoutGuide
        if #available(iOS 17.0, *) { guide.usesBottomSafeArea = false }
        NSLayoutConstraint.activate([
            leadingAnchor.constraint(equalTo: web.leadingAnchor),
            widthAnchor.constraint(equalToConstant: 1),
            bottomAnchor.constraint(equalTo: web.bottomAnchor),
            topAnchor.constraint(equalTo: guide.topAnchor)
        ])
        let center = NotificationCenter.default
        for event in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification] {
            center.addObserver(self, selector: #selector(begin), name: event, object: nil)
        }
        for event in [UIResponder.keyboardDidChangeFrameNotification, UIResponder.keyboardDidHideNotification] {
            center.addObserver(self, selector: #selector(requestCompletion), name: event, object: nil)
        }
        for event in [UIAccessibility.reduceMotionStatusDidChangeNotification, .NSProcessInfoPowerStateDidChange] {
            center.addObserver(self, selector: #selector(settle), name: event, object: nil)
        }
        center.addObserver(self, selector: #selector(pause), name: UIScene.willDeactivateNotification, object: scene)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) unavailable") }

    private var trusted: Bool {
        guard let web, let url = web.url, let scheme = url.scheme, let host = url.host,
              web.window?.windowScene?.activationState == .foregroundActive else { return false }
        return SwipeRatePolicy.allowed(server: server, scheme: scheme, host: host, port: url.port ?? 0, main: true)
    }

    private func resume() {
        guard trusted else { return }
        web?.evaluateJavaScript("window.dispatchEvent(new Event('foldy:keyboard-ready'));void 0")
        scheduleSample()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.webView === web, message.body as? String == "sync", trusted,
              SwipeRatePolicy.allowed(server: server, scheme: origin.protocol, host: origin.host,
                                      port: origin.port, main: message.frameInfo.isMainFrame) else { return }
        enabled = true
        last = nil
        scheduleSample()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // 회전·분할 화면 등 키보드 알림 없이 가이드가 바뀌는 경우.
        if link == nil { scheduleSample() }
    }

    // 가이드의 최종 크기가 WillHide보다 먼저 도착해도 닫힌 높이를 먼저 보내지 않는다.
    private func scheduleSample() {
        guard enabled, !sampleScheduled else { return }
        sampleScheduled = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.sampleScheduled = false
            self.publish(moving: self.link != nil)
        }
    }

    private func keyboardScene(_ note: Notification) -> UIWindowScene? {
        guard enabled, trusted, let window = web?.window, window.isKeyWindow,
              let scene = window.windowScene else { return nil }
        if let screen = note.object as? UIScreen, screen !== scene.screen { return nil }
        if let source = note.object as? UIWindowScene, source !== scene { return nil }
        if let source = note.object as? UIWindow, source.windowScene !== scene { return nil }
        if let local = note.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? Bool, !local { return nil }
        return scene
    }

    @objc private func begin(_ note: Notification) {
        guard let scene = keyboardScene(note), !UIAccessibility.isReduceMotionEnabled else { return }
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0.25
        // 화면 끝에 붙은 iPhone 키보드만 시작 시 목표와 시간을 한 번 알린다.
        // 기존 위치 전송의 응답을 기다리면 전환 첫 프레임을 놓칠 수 있다.
        if scene.traitCollection.userInterfaceIdiom == .phone, let web,
           let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect,
           let seconds = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber,
           let next = KeyboardMotion(frame: web.convert(frame, from: scene.screen.coordinateSpace),
                                     viewport: web.bounds, seconds: seconds.doubleValue),
           motion?.height != next.height {
            motion = next
            let timestamp = Int(Date().timeIntervalSince1970 * 1000)
            let script = "window.dispatchEvent(new CustomEvent('foldy:keyboard-motion',{detail:{height:\(next.height),duration:\(next.duration),timestamp:\(timestamp)}}));void 0"
            web.evaluateJavaScript(script, completionHandler: nil)
        }
        completionRequested = false
        deadline = CACurrentMediaTime() + min(1.5, max(0.15, duration + 0.1))
        if link == nil {
            let clock = CADisplayLink(target: self, selector: #selector(tick))
            if let hz = SwipeRatePolicy.preferred(maximum: scene.screen.maximumFramesPerSecond,
                                                  lowPower: ProcessInfo.processInfo.isLowPowerModeEnabled) {
                clock.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: Float(hz), preferred: Float(hz))
            }
            link = clock
            clock.add(to: .main, forMode: .common)
        }
        publish(moving: true)
    }

    // 방향 반전 시 같은 루프에 이전 완료와 다음 시작이 올 수 있다.
    // 다음 시작이 완료 요청을 지울 수 있게 다음 화면 갱신에서만 종료한다.
    @objc private func requestCompletion(_ note: Notification) {
        guard keyboardScene(note) != nil else { return }
        if link == nil { scheduleSample() }
        else { completionRequested = true }
    }

    @objc private func tick() {
        guard trusted else { pause(); return }
        if CACurrentMediaTime() >= deadline { settle(); return }
        if completionRequested, let current = layer.presentation()?.bounds.height,
           abs(current - bounds.height) < 0.5 {
            settle()
            return
        }
        publish(moving: true)
    }

    @objc private func pause() {
        link?.invalidate()
        link = nil
        motion = nil
        pending = nil
        last = nil
    }

    @objc private func settle() {
        link?.invalidate()
        link = nil
        motion = nil
        publish(moving: false)
    }

    private func publish(moving: Bool) {
        guard enabled, trusted, let web else { return }
        let measured: CGFloat
        if moving {
            guard let current = layer.presentation()?.bounds.height else { return }
            measured = current
        } else {
            measured = bounds.height
        }
        let safeBottom: CGFloat
        if #available(iOS 17.0, *) { safeBottom = 0 }
        else { safeBottom = web.safeAreaInsets.bottom }
        let sample = KeyboardSample(measured: measured, limit: web.bounds.height,
                                    safeBottom: safeBottom, moving: moving)
        guard sample != last else { return }
        last = sample
        pending = sample
        flush()
    }

    // WebKit이 바쁠 때 오래된 프레임을 쌓지 않고 가장 최근 값 하나만 보낸다.
    private func flush() {
        guard !sending, let sample = pending, trusted, let web else { return }
        pending = nil
        sending = true
        let script = "window.dispatchEvent(new CustomEvent('foldy:keyboard-frame',{detail:{height:\(sample.height),moving:\(sample.moving)}}));void 0"
        web.evaluateJavaScript(script) { [weak self] _, _ in
            self?.sending = false
            self?.flush()
        }
    }
}
#endif
