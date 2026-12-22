import UIKit

// Simulator-only. The field is empty and has no send action or network bridge.
final class Lab: UIViewController {
    let input = UITextView()
    let bar = UIView()
    let probe = UIView()
    var samples: [(Double, CGFloat, CGFloat)] = []
    var link: CADisplayLink?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white
        input.backgroundColor = UIColor(white: 0.96, alpha: 1)
        input.textColor = .black
        input.font = .preferredFont(forTextStyle: .body)
        input.layer.cornerRadius = 14
        bar.backgroundColor = .white
        view.addSubview(probe)
        view.addSubview(bar)
        bar.addSubview(input)
        for item in [probe, bar, input] { item.translatesAutoresizingMaskIntoConstraints = false }
        let guide = view.keyboardLayoutGuide
        // Compare using a second, transparent keyboard-height layer.
        NSLayoutConstraint.activate([
            probe.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            probe.widthAnchor.constraint(equalToConstant: 1),
            probe.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            probe.topAnchor.constraint(equalTo: guide.topAnchor),
            bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            bar.bottomAnchor.constraint(equalTo: guide.topAnchor),
            input.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 16),
            input.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -16),
            input.topAnchor.constraint(equalTo: bar.topAnchor, constant: 8),
            input.bottomAnchor.constraint(equalTo: bar.bottomAnchor, constant: -8),
            input.heightAnchor.constraint(equalToConstant: 48)
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            self.input.becomeFirstResponder()
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                self.link = CADisplayLink(target: self, selector: #selector(self.tick))
                self.link?.add(to: .main, forMode: .common)
                self.input.resignFirstResponder()
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.finish() }
            }
        }
    }

    @objc func tick() {
        guard let a = bar.layer.presentation(), let b = probe.layer.presentation() else { return }
        samples.append((CACurrentMediaTime(), view.bounds.height - a.frame.maxY, abs(a.frame.maxY - b.frame.minY)))
    }

    func finish() {
        link?.invalidate()
        let gap = samples.map { $0.2 }.max() ?? .infinity
        let start = samples.first?.1 ?? 0
        let end = samples.last?.1 ?? 0
        let middle = samples.filter { $0.1 > end + 1 && $0.1 < start - 1 }.count
        let passed = start > 120 && abs(end - view.safeAreaInsets.bottom) < 1 && middle >= 3 && gap < 1
        let status = passed ? "PASS" : "FAIL"
        let report = "\(status) startPt=\(start) endPt=\(end) intermediateSamples=\(middle) maxGuideProxyGapPt=\(gap)\n"
        try? report.write(to: FileManager.default.temporaryDirectory.appendingPathComponent("report"),
                          atomically: true, encoding: .utf8)
    }
}

final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        window = UIWindow(windowScene: scene)
        window?.rootViewController = Lab()
        window?.makeKeyAndVisible()
    }
}

final class Delegate: UIResponder, UIApplicationDelegate {
    func application(_ app: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = Scene.self
        return configuration
    }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(Delegate.self))
