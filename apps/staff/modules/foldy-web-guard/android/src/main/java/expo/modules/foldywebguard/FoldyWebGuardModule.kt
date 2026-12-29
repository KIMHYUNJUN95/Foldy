package expo.modules.foldywebguard

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.WebResourceRequest
import android.webkit.WebView
import com.reactnativecommunity.webview.RNCWebChromeClient
import com.reactnativecommunity.webview.RNCWebView
import com.reactnativecommunity.webview.RNCWebViewClient
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import java.util.WeakHashMap

/**
 * 안에 든 react-native-webview 의 맨 위 문서를 우리 서버([origin])로 묶는다. 라이브러리에 없는 두 가지를 더한다.
 * - 라이브러리는 JS 가 250ms 안에 답하지 않으면 주소를 그냥 연다 → 우리 주소가 아니면 답과 상관없이 막는다.
 * - 마이크 · 카메라 · 위치를 누가 묻는지 보지 않는다 → 묻는 곳과 맨 위 문서가 모두 우리 서버일 때만 라이브러리에 넘긴다.
 */
class FoldyWebGuardModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("FoldyWebGuard")

    View(FoldyWebGuardView::class) {
      Prop("origin") { view: FoldyWebGuardView, origin: String -> view.origin = origin }
    }
  }
}

/** 크로미움이 다듬은 주소만 들어온다(소문자 호스트 · 기본 포트 없음). `origin` 도 앱이 같은 모양으로 준다(core/urls.ts `originOf`). */
internal fun isOwnUrl(url: String?, origin: String): Boolean {
  if (url == null || origin.isEmpty() || !url.startsWith(origin)) return false
  return url.length == origin.length || url[origin.length] in "/?#"
}

private fun mayOpen(url: String?, origin: String) = url == "about:blank" || url == "about:srcdoc" || isOwnUrl(url, origin)

class FoldyWebGuardView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var origin = ""

  private val guarded = WeakHashMap<WebView, Boolean>()
  // 라이브러리는 속성이 바뀔 때 chrome client 를 새로 끼운다 — 그릴 때마다 우리 것인지 본다(안에 든 뷰는 두세 개다).
  private val beforeDraw = ViewTreeObserver.OnPreDrawListener {
    guard(this)
    true
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    guard(this)
    viewTreeObserver.addOnPreDrawListener(beforeDraw)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnPreDrawListener(beforeDraw)
    super.onDetachedFromWindow()
  }

  // 자리는 React Native 가 정한다 — LinearLayout 이 다시 놓지 않게 한다.
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit

  private fun guard(view: View) {
    if (view is RNCWebView) {
      if (guarded.put(view, true) == null) view.webViewClient = GuardedClient { origin }
      val chrome = view.webChromeClient
      if (chrome != null && chrome !is GuardedChromeClient) {
        view.webChromeClient = GuardedChromeClient(view) { origin }
      }
    } else if (view is ViewGroup) {
      for (index in 0 until view.childCount) guard(view.getChildAt(index))
    }
  }
}

/** 뒤로 되돌린 것이 끝났다고 볼 시간. */
private const val BACK_WAIT_MS = 1500L

private class GuardedClient(private val origin: () -> String) : RNCWebViewClient() {
  private var wentBackAt = -BACK_WAIT_MS

  /** 라이브러리가 먼저 JS 에 알린다(바깥 주소를 앱 안 브라우저로 여는 것은 JS 의 일). 그 답이 늦어도 바깥은 열지 않는다. */
  override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
    val handled = super.shouldOverrideUrlLoading(view, request)
    return handled || (request.isForMainFrame && !mayOpen(request.url.toString(), origin()))
  }

  /**
   * 위 물음을 거치지 않는 길(폼 보내기 뒤의 넘기기)로 바깥이 열렸다 — 바로 멈추고 앞의 우리 화면으로 뒤로 간다(새로 열면 바깥 주소가
   * 방문 기록에 남아 뒤로가 거기 갇힌다). 뒤로 가도 또 바깥이거나, 폼을 다시 보내야 해서 뒤로 가기가 취소되면 우리 첫 화면을 연다.
   */
  override fun onPageStarted(webView: WebView, url: String?, favicon: Bitmap?) {
    if (mayOpen(url, origin())) {
      super.onPageStarted(webView, url, favicon)
      return
    }
    webView.stopLoading()
    val home = "${origin()}/mobile"
    val now = SystemClock.elapsedRealtime()
    if (webView.canGoBack() && now - wentBackAt > BACK_WAIT_MS) {
      wentBackAt = now
      webView.goBack()
      checkBack(webView, home, mayWait = true)
    } else {
      webView.loadUrl(home)
    }
  }

  /** 뒤로 갔는데도 바깥이면 우리 첫 화면을 연다. 느린 망에서 아직 읽는 중이면 그 뒤로 가기를 끊지 않게 한 번만 더 기다린다. */
  private fun checkBack(webView: WebView, home: String, mayWait: Boolean) {
    webView.postDelayed({
      val at = webView.url
      if (at != null && !mayOpen(at, origin())) {
        if (mayWait && webView.progress < 100) checkBack(webView, home, mayWait = false) else webView.loadUrl(home)
      }
    }, BACK_WAIT_MS)
  }
}

private class GuardedChromeClient(webView: RNCWebView, private val origin: () -> String) : RNCWebChromeClient(webView) {
  init {
    // 새 창은 늘 JS 로 넘긴다(여러 창을 켠 화면만 이 길에 온다). 보호된 미디어는 쓰지 않는다.
    setHasOnOpenWindowEvent(true)
  }

  // 라이브러리가 끼우던 것과 같다 — 기본 그림을 찾다 죽는 기기가 있다.
  override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(50, 50, Bitmap.Config.ARGB_8888)

  private fun allowed(asking: String?) = isOwnUrl(asking, origin()) && isOwnUrl(mWebView.url, origin())

  override fun onPermissionRequest(request: PermissionRequest) {
    if (allowed(request.origin?.toString())) super.onPermissionRequest(request) else request.deny()
  }

  override fun onGeolocationPermissionsShowPrompt(asking: String?, callback: GeolocationPermissions.Callback) {
    if (allowed(asking)) super.onGeolocationPermissionsShowPrompt(asking, callback) else callback.invoke(asking, false, false)
  }
}
