import ExpoModulesCore
import WebKit

/// 앱 안 웹 화면의 쿠키 · 저장소 지우기와 「깐 뒤 첫 실행」 표시. 값은 읽어서 내보내지 않는다.
public class FoldyWebDataModule: Module {
  private let installedKey = "foldy.installed"

  public func definition() -> ModuleDefinition {
    Name("FoldyWebData")

    // 쿠키 · localStorage · IndexedDB · 캐시 · 서비스 워커 — 모두.
    AsyncFunction("clearAll") { (promise: Promise) in
      // 웹 화면은 sharedCookiesEnabled 라 이 보관함의 쿠키도 웹으로 복사된다.
      HTTPCookieStorage.shared.cookies?.forEach { HTTPCookieStorage.shared.deleteCookie($0) }
      URLCache.shared.removeAllCachedResponses()
      Self.remove(WKWebsiteDataStore.allWebsiteDataTypes(), promise)
    }.runOnQueue(.main)

    // 쿠키만 남기고 모두. 여기는 쿠키를 종류로 뺄 수 있어 주소를 쓰지 않는다(Android 만 쓴다).
    AsyncFunction("clearStorage") { (_: String, promise: Promise) in
      URLCache.shared.removeAllCachedResponses()
      Self.remove(WKWebsiteDataStore.allWebsiteDataTypes().subtracting([WKWebsiteDataTypeCookies]), promise)
    }.runOnQueue(.main)

    // UserDefaults 는 앱을 지우면 같이 사라진다(키체인은 남는다).
    AsyncFunction("isFirstRun") { () -> Bool in
      return !UserDefaults.standard.bool(forKey: self.installedKey)
    }

    AsyncFunction("setFirstRunDone") { (done: Bool) in
      if done {
        UserDefaults.standard.set(true, forKey: self.installedKey)
      } else {
        UserDefaults.standard.removeObject(forKey: self.installedKey)
      }
    }
  }

  private static func remove(_ types: Set<String>, _ promise: Promise) {
    WKWebsiteDataStore.default().removeData(ofTypes: types, modifiedSince: .distantPast) {
      promise.resolve(nil)
    }
  }
}
