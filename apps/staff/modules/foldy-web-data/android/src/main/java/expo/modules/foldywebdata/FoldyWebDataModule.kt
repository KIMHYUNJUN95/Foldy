package expo.modules.foldywebdata

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import androidx.webkit.CookieManagerCompat
import androidx.webkit.WebStorageCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

private class SupersededException : CodedException("A newer web data clear has started")

private class CookieRestoreException : CodedException("Web cookies could not be restored")

/** 앱 안 웹 화면의 쿠키 · 저장소 지우기와 「깐 뒤 첫 실행」 표시. 값은 읽어서 내보내지 않는다. */
class FoldyWebDataModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  /** 백업에 실리지 않고 앱을 지우면 사라지는 자리. */
  private val installed: File
    get() = File(context.noBackupFilesDir, "foldy-installed")

  /**
   * 지우기 차례 번호(메인 스레드에서만 만진다). 여러 단계로 이어지는 지우기가 늦어진 사이 새 지우기가 시작되면 앞의 것은 거기서
   * 멈춘다 — 늦게 이어진 옛 지우기가 새 사람의 쿠키를 지우거나, 들고 있던 앞 사람의 쿠키를 되살리지 않게.
   */
  private var turn = 0

  override fun definition() = ModuleDefinition {
    Name("FoldyWebData")

    // 쿠키 · localStorage · IndexedDB · 캐시 · 서비스 워커 — 모두. 단, DELETE_BROWSING_DATA 가 없는 옛 WebView 에서는 서비스 워커와
    // 그 캐시가 남는다(지우는 공개 API 가 없다 — README 「아직 안 되는 것」).
    AsyncFunction("clearAll") { promise: Promise ->
      val mine = ++turn
      CookieManager.getInstance().removeAllCookies {
        CookieManager.getInstance().flush()
        if (mine != turn) {
          promise.reject(SupersededException())
        } else if (WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) {
          WebStorageCompat.deleteBrowsingData(WebStorage.getInstance()) { promise.resolve(null) }
        } else {
          clearSiteStorage()
          promise.resolve(null)
        }
      }
    }.runOnQueue(Queues.MAIN)

    // [url] 사이트의 쿠키만 남기고 저장소 · 캐시 · 서비스 워커를. `WebStorage.deleteAllData()` 는 서비스 워커와 그 캐시를 남기고
    // `deleteBrowsingData` 는 쿠키까지 지우므로, 쿠키를 속성째 들고 있다가 모두 지운 뒤 되돌린다.
    AsyncFunction("clearStorage") { url: String, promise: Promise ->
      val mine = ++turn
      if (WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA) &&
        WebViewFeature.isFeatureSupported(WebViewFeature.GET_COOKIE_INFO)
      ) {
        val cookies = CookieManagerCompat.getCookieInfo(CookieManager.getInstance(), url)
        WebStorageCompat.deleteBrowsingData(WebStorage.getInstance()) {
          if (mine == turn) restoreCookies(url, cookies, promise) else promise.reject(SupersededException())
        }
      } else {
        clearSiteStorage()
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("isFirstRun") { ->
      !installed.exists()
    }

    AsyncFunction("setFirstRunDone") { done: Boolean ->
      if (done) installed.createNewFile() else installed.delete()
      Unit
    }
  }

  private fun restoreCookies(url: String, cookies: List<String>, promise: Promise) {
    val manager = CookieManager.getInstance()
    var left = cookies.size
    var failed = false
    fun finish() {
      manager.flush()
      if (failed) promise.reject(CookieRestoreException()) else promise.resolve(null)
    }
    if (left == 0) return finish()
    cookies.forEach { cookie ->
      manager.setCookie(url, hostOnly(cookie)) { ok ->
        if (!ok) failed = true
        left -= 1
        if (left == 0) finish()
      }
    }
  }

  /** 점 없는 domain 은 「이 호스트만」이라는 뜻이다. 그대로 되돌리면 하위 도메인용 쿠키가 되어 웹이 새로 심는 것과 둘이 된다. */
  private fun hostOnly(cookie: String): String =
    cookie.split(";").filterIndexed { index, part ->
      val attribute = part.trim()
      index == 0 || !attribute.startsWith("domain=", ignoreCase = true) || attribute.substringAfter("=").startsWith(".")
    }.joinToString(";")

  private fun clearSiteStorage() {
    WebStorage.getInstance().deleteAllData()
    WebView(context).apply {
      clearCache(true)
      destroy()
    }
  }
}
