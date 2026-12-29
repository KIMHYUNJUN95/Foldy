import ExpoModulesCore
import UIKit
import WebKit

/// 상태 줄을 누르면 iOS 는 켜진(`scrollsToTop`) 스크롤 하나를 맨 위로 올린다. 앱 안 웹 화면은 문서가 아니라 안쪽 상자가 굴러서
/// 웹뷰의 바깥 스크롤을 올려도 아무 일이 없다. 그래서 웹뷰는 모두 끄고, 뒤에 깔린 감시용 스크롤이 신호만 받아 JS 에 알린다.
public class FoldyScrollTopModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FoldyScrollTop")

    // 열려 있는 모든 웹뷰의 스크롤을 끈다. 웹뷰는 늦게 만들어지므로(RNCWebViewImpl `didMoveToWindow`) 문서를 읽기 시작할 때마다 부른다.
    AsyncFunction("quietWebViews") {
      for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
        scene.windows.forEach { Self.quiet($0, inWebView: false) }
      }
    }.runOnQueue(.main)

    // 웹뷰가 쥔 first responder 를 놓는다 — 물러난 웹 화면이 쥐고 있으면 OS 메뉴가 뜰 때 자판이 되살아난다(src/native/webFocus.ts).
    AsyncFunction("releaseWebFocus") {
      for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
        scene.windows.forEach { Self.release($0, inWebView: false) }
      }
    }.runOnQueue(.main)

    View(FoldyScrollTopView.self) {
      Events("onScrollToTop")

      Prop("enabled") { (view: FoldyScrollTopView, enabled: Bool) in
        view.scroll.scrollsToTop = enabled
      }
    }
  }

  private static func release(_ view: UIView, inWebView: Bool) {
    let inside = inWebView || view is WKWebView
    if inside, view.isFirstResponder {
      view.resignFirstResponder()
      return
    }
    view.subviews.forEach { release($0, inWebView: inside) }
  }

  private static func quiet(_ view: UIView, inWebView: Bool) {
    let inside = inWebView || view is WKWebView
    if inside, let scroll = view as? UIScrollView, scroll.scrollsToTop {
      scroll.scrollsToTop = false
    }
    view.subviews.forEach { quiet($0, inWebView: inside) }
  }
}

/// 화면 뒤에 깔리는 빈 스크롤. 늘 한 화면만큼 내려가 있어야 iOS 가 「올릴 것이 있다」고 묻는다. 묻기만 받고 실제로 움직이지는 않는다.
final class FoldyScrollTopView: ExpoView, UIScrollViewDelegate {
  let onScrollToTop = EventDispatcher()
  let scroll = UIScrollView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    accessibilityElementsHidden = true
    scroll.scrollsToTop = false
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.showsVerticalScrollIndicator = false
    scroll.showsHorizontalScrollIndicator = false
    scroll.delegate = self
    addSubview(scroll)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    scroll.frame = bounds
    scroll.contentSize = CGSize(width: bounds.width, height: bounds.height * 2)
    scroll.contentOffset = CGPoint(x: 0, y: bounds.height)
  }

  /// 터치는 받지 않는다.
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    return nil
  }

  func scrollViewShouldScrollToTop(_ scrollView: UIScrollView) -> Bool {
    onScrollToTop()
    return false
  }
}
