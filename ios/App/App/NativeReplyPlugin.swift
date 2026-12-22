import UIKit
import WebKit
import Capacitor

// Undo belongs to one editing session, never to the hosting window.
private final class ReplyTextView: UITextView {
    private let history = UndoManager()
    override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
        let height = heightAnchor.constraint(equalToConstant: 94)
        height.priority = .defaultHigh
        height.isActive = true
    }

    required init?(coder: NSCoder) { super.init(coder: coder) }
    override var undoManager: UndoManager? { history }
}

@objc(NativeReplyPlugin)
final class NativeReplyPlugin: CAPPlugin, CAPBridgedPlugin, UITextViewDelegate {
    let identifier = "NativeReplyPlugin"
    let jsName = "NativeReply"
    let pluginMethods = ["edit", "dismiss"].compactMap { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    static func install(_ controller: CAPBridgeViewController, web: WKWebView) {
        guard let bridge = controller.bridge, bridge.plugin(withName: "NativeReply") == nil else { return }
        let scripts = web.configuration.userContentController
        let count = scripts.userScripts.count
        let plugin = NativeReplyPlugin()
        bridge.registerPluginInstance(plugin)
        // The initial navigation may have started before scene activation. Replay only
        // Capacitor's generated plugin stub for that document, never a second listener.
        let stub = scripts.userScripts.dropFirst(count).map(\.source).joined(separator: "\n")
        func installStub(_ view: WKWebView, _ plugin: NativeReplyPlugin) {
            guard !view.isLoading, plugin.trustedURL != nil else { return }
            view.evaluateJavaScript("if(window.Capacitor && !window.Capacitor.Plugins?.NativeReply){\n" + stub + "\n} window.dispatchEvent(new Event('foldy:native-reply-ready'))")
            plugin.loading = nil
        }
        plugin.loading = web.observe(\.isLoading, options: [.new]) { [weak plugin] view, _ in if let plugin { installStub(view, plugin) } }
        installStub(web, plugin)
    }

    private var loading: NSKeyValueObservation?
    private var reload: NSKeyValueObservation?
    private var navigation: NSKeyValueObservation?
    private var call: CAPPluginCall?
    private var source: URL?
    private var overlay: UIView?
    private var reusableInput: ReplyTextView?
    private weak var input: ReplyTextView?
    private var selectionPending = false
    private weak var submit: UIButton?
    private var closing = false
    private var pendingSend = false
    private var lastText = ""
    private var trustedURL: URL? {
        guard let url = webView?.url, let server = bridge?.config.serverURL,
              let scheme = url.scheme, let host = url.host,
              SwipeRatePolicy.allowed(server: server, scheme: scheme, host: host, port: url.port ?? 0, main: true)
        else { return nil }
        return url
    }

    @objc func edit(_ request: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.overlay == nil, let url = self.trustedURL,
                  url.path.range(of: #"^/mobile/messages/(?!candidates/?$)[^/]+/?$"#, options: .regularExpression) != nil,
                  let window = self.webView?.window, window.isKeyWindow,
                  window.windowScene?.activationState == .foregroundActive,
                  let id = request.getString("id"), !id.isEmpty,
                  let text = request.getString("text"),
                  let send = request.getString("sendLabel"), let done = request.getString("doneLabel")
            else { request.reject("Unavailable"); return }
            self.source = url
            self.call = request
            self.lastText = text
            self.present(in: window, done: done, send: send, request: request)
        }
    }

    @objc func dismiss(_ request: CAPPluginCall) {
        DispatchQueue.main.async {
            if let id = request.getString("id"), id == self.call?.getString("id") {
                self.pendingSend = false
                self.complete(send: false)
            }
            request.resolve()
        }
    }

    private func present(in window: UIWindow, done: String, send: String, request: CAPPluginCall) {
        let panel = UIView()
        overlay = panel
        panel.accessibilityViewIsModal = true
        panel.overrideUserInterfaceStyle = .light
        let backdrop = UIControl()
        backdrop.backgroundColor = .clear
        backdrop.addTarget(self, action: #selector(finish), for: .touchUpInside)
        let bar = UIStackView()
        bar.axis = .vertical
        bar.backgroundColor = .white
        bar.isLayoutMarginsRelativeArrangement = true
        bar.directionalLayoutMargins = .init(top: 0, leading: 16, bottom: 8, trailing: 16)
        let title = UILabel()
        title.text = request.getString("label") ?? request.getString("placeholder")
        title.font = .preferredFont(forTextStyle: .subheadline)
        title.textAlignment = .center
        title.setContentHuggingPriority(.defaultLow, for: .horizontal)
        title.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        func button(_ name: String, _ action: Selector) -> UIButton {
            let btn = UIButton(type: .system)
            btn.setTitle(name, for: .normal)
            btn.setContentHuggingPriority(.defaultHigh, for: .horizontal)
            btn.tintColor = UIColor(red: 0.478, green: 0.322, blue: 0.902, alpha: 1)
            btn.widthAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
            btn.addTarget(self, action: action, for: .touchUpInside)
            return btn
        }
        let sendButton = button(send, #selector(sendTapped))
        submit = sendButton
        let tools = UIStackView(arrangedSubviews: [button(done, #selector(finish)), title, sendButton])
        let field = reusableInput ?? ReplyTextView(frame: .zero, textContainer: nil)
        reusableInput = nil
        input = field
        field.backgroundColor = .secondarySystemBackground
        field.layer.cornerRadius = 14
        field.font = .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.textContainerInset = .init(top: 10, left: 8, bottom: 10, right: 8)
        field.accessibilityLabel = request.getString("placeholder")
        field.text = lastText
        field.undoManager?.removeAllActions()
        field.delegate = self
        bar.addArrangedSubview(tools)
        bar.addArrangedSubview(field)
        window.addSubview(panel)
        panel.addSubview(backdrop)
        panel.addSubview(bar)
        for item in [panel, backdrop, bar] { item.translatesAutoresizingMaskIntoConstraints = false }
        NSLayoutConstraint.activate([
            panel.topAnchor.constraint(equalTo: window.topAnchor),
            panel.bottomAnchor.constraint(equalTo: window.bottomAnchor),
            panel.leadingAnchor.constraint(equalTo: window.leadingAnchor),
            panel.trailingAnchor.constraint(equalTo: window.trailingAnchor),
            backdrop.topAnchor.constraint(equalTo: panel.topAnchor),
            backdrop.bottomAnchor.constraint(equalTo: panel.bottomAnchor),
            backdrop.leadingAnchor.constraint(equalTo: panel.leadingAnchor),
            backdrop.trailingAnchor.constraint(equalTo: panel.trailingAnchor),
            bar.topAnchor.constraint(greaterThanOrEqualTo: panel.safeAreaLayoutGuide.topAnchor),
            bar.leadingAnchor.constraint(equalTo: panel.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: panel.trailingAnchor),
            bar.bottomAnchor.constraint(equalTo: panel.keyboardLayoutGuide.topAnchor),
            tools.heightAnchor.constraint(equalToConstant: 44)
        ])
        window.layoutIfNeeded()
        navigation = webView?.observe(\.url, options: [.new]) { [weak self] _, _ in
            guard let self, self.trustedURL != self.source else { return }
            self.remove()
        }
        reload = webView?.observe(\.isLoading, options: [.new]) { [weak self] view, _ in
            if view.isLoading { self?.remove() }
        }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(hidden), name: UIResponder.keyboardDidHideNotification, object: nil)
        center.addObserver(self, selector: #selector(background), name: UIScene.didEnterBackgroundNotification, object: window.windowScene)
        guard field.becomeFirstResponder() else { remove(); return }
        field.selectedRange = NSRange(location: lastText.utf16.count, length: 0)
        textViewDidChange(field)
    }

    private var valid: Bool {
        guard let call, let field = input, field.markedTextRange == nil else { return false }
        return call.getBool("canSend") == true && field.text.unicodeScalars.count <= (call.getInt("maxLength") ?? 0)
            && !field.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    func textViewDidChangeSelection(_ textView: UITextView) {
        // IMEs can remove the marked range after the final text change.
        guard !closing, !selectionPending, let panel = overlay, input === textView else { return }
        selectionPending = true
        DispatchQueue.main.async { [weak self, weak panel] in
            guard let self, let panel, self.overlay === panel, self.selectionPending,
                  let field = self.input else { return }
            self.textViewDidChange(field)
        }
    }

    func textViewDidChange(_ textView: UITextView) {
        guard !closing, input === textView else { return }
        selectionPending = false
        submit?.isEnabled = valid
        guard let id = call?.getString("id"), textView.markedTextRange == nil,
              trustedURL == source, lastText != textView.text else { return }
        lastText = textView.text
        notifyListeners("change", data: ["id": id, "text": lastText])
    }

    @objc private func finish() { complete(send: false) }
    @objc private func sendTapped() { if valid { complete(send: true) } }
    @objc private func hidden() {
        if closing { remove(finished: true) } else if input?.isFirstResponder == false { complete(send: false) }
    }
    @objc private func background() {
        pendingSend = false
        complete(send: false)
        remove(finished: true)
    }

    private func complete(send: Bool) {
        guard !closing, call != nil, let field = input, let panel = overlay else { return }
        closing = true
        pendingSend = send
        // Keep the panel itself hit-testable until the keyboard has finished hiding.
        // A second tap must never reach the web composer underneath it.
        panel.subviews.forEach { $0.isUserInteractionEnabled = false }
        field.unmarkText()
        guard trustedURL == source else { remove(); return }
        let wait = (overlay?.keyboardLayoutGuide.layoutFrame.height ?? 0) > 80
        field.resignFirstResponder()
        if !wait { remove(finished: true); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.75) { [weak self, weak panel] in
            guard let panel, self?.overlay === panel else { return }
            self?.remove(finished: true)
        }
    }

    private func remove(finished: Bool = false) {
        let request = call
        let deliver = finished && closing && source != nil && trustedURL == source
        let text = input?.text ?? lastText
        let send = pendingSend && valid
        pendingSend = false
        call = nil
        navigation = nil
        reload = nil
        NotificationCenter.default.removeObserver(self, name: UIResponder.keyboardDidHideNotification, object: nil)
        NotificationCenter.default.removeObserver(self, name: UIScene.didEnterBackgroundNotification, object: nil)
        selectionPending = false
        if let field = input {
            field.delegate = nil
            input = nil
            field.unmarkText()
            field.removeFromSuperview()
            field.text = ""
            field.selectedRange = NSRange(location: 0, length: 0)
            field.setContentOffset(.zero, animated: false)
            field.accessibilityLabel = nil
            field.undoManager?.removeAllActions()
            // Never recycle an interrupted IME or a responder still relinquishing focus.
            if deliver && !field.isFirstResponder && field.markedTextRange == nil {
                reusableInput = field
            }
        }
        overlay?.removeFromSuperview()
        overlay = nil
        lastText = ""
        source = nil
        closing = false
        guard let request else { return }
        guard deliver else { request.reject("Cancelled"); return }
        request.resolve(["id": request.getString("id") ?? "", "text": text, "send": send])
    }
}
