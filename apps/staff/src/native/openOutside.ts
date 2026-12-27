// 앱 밖 주소를 여는 단 한 곳. 무엇으로 열지는 core/outsideLink.ts 가 정하고, 다른 파일이 직접 열면 시험이 실패한다.
// 앱 안 브라우저의 쿠키는 앱 안 웹 화면(WKWebView · WebView)과 따로다 — 우리 로그인 · 토큰은 실리지 않고, 머리말도 넣지 않는다.
import * as WebBrowser from 'expo-web-browser';
import { useCallback } from 'react';
import { Linking, Platform } from 'react-native';

import { createOpenGate, outsideWay, type OutsideFrom } from '../core/outsideLink';
import { useSession } from '../session/SessionProvider';
import { markBrowsing, takeBrowsing } from '../splash/signals';
import { notice } from '../ui/confirm';
import { ui } from '../ui/tokens';

const gate = createOpenGate();

/** iOS 26 부터 애플은 막대 · 단추에 색을 주지 말라고 한다(SFSafariViewController.h — 유리 바탕을 해친다). 그 전 iOS 와 Android 만 우리 색. */
const TINT = Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26 ? {} : { controlsColor: ui.primary, toolbarColor: ui.background };

const openInApp = (url: string) =>
  WebBrowser.openBrowserAsync(url, {
    ...TINT,
    dismissButtonStyle: 'close',
    // 뒤의 화면을 창에 그대로 둔다 — `fullScreen` 은 떼어 내서 웹 화면이 쉬거나 다시 읽힐 수 있다.
    presentationStyle: WebBrowser.WebBrowserPresentationStyle.OVER_FULL_SCREEN,
    showTitle: true,
    // 우리 앱 위에 겹쳐 뒤로 한 번에 돌아온다. 따로 뜨면 최근 앱 목록에 하나 더 생긴다.
    createTask: false,
  });

async function open(url: string, from: OutsideFrom): Promise<void> {
  const way = outsideWay(url, from);
  if (!way || !gate(Date.now())) return;
  const address = url.trim();
  // 앱 안 브라우저를 못 띄우면(브라우저 없음 등) OS 에 맡긴다.
  if (way === 'browser') {
    // iOS 는 앱이 앞에 그대로 있다.
    if (Platform.OS === 'android') markBrowsing();
    try {
      await openInApp(address);
      return;
    } catch {
      // 아래에서 OS 로 연다. 앱 안 브라우저는 뜨지 않았으니 표시를 지운다 — 다음에 돌아올 때 로고를 건너뛰지 않게.
      takeBrowsing();
    }
  }
  await Linking.openURL(address);
}

/** 바깥 주소를 연다. 못 열면 안내 한 번. */
export function useOpenOutside(): (url: string, from: OutsideFrom) => void {
  const { t } = useSession();
  return useCallback((url, from) => void open(url, from).catch(() => notice(t.openFailed, undefined, t.ok)), [t]);
}
