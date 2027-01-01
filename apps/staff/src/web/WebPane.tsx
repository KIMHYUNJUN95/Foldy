// 앱 안 웹 화면 하나. 우리 서버 주소만 안에서 열고, 바깥 주소는 `useOpenOutside` 로 보낸다.
// 신호는 보낸 곳이 우리 서버일 때만, `parseStaffWebMessage` 로만 읽는다. 토큰은 여기를 지나가지 않는다(넘기기는 HandoffView).
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { withoutQrToken } from '../core/attendance';
import { parseStaffWebMessage, type StaffWebMessage } from '../core/contract';
import type { HandoffEvent } from '../core/handoff';
import { navMarkerScript, tabBarMarkerScript } from '../core/layout';
import { openPageScript, scrollTopScript } from '../core/openPage';
import { pageGuardScript, parsePageGuardMessage, settledProbeScript, settledUrl } from '../core/pageGuard';
import { pagePaintedScript } from '../core/pagePainted';
import { paneAfterCrash } from '../core/pane';
import { blockedFirst } from '../core/paneState';
import { panePresence, paneVisibilityScript } from '../core/paneVisibility';
import { promptResetScript } from '../core/promptReset';
import { SIGN_OUT } from '../core/signOut';
import { appUrl, classifyNavigation, isOwnOrigin } from '../core/urls';
import { userAgentTag } from '../core/version';
import type { Copy } from '../i18n/copy';
import { useOpenOutside } from '../native/openOutside';
import { quietWebViews } from '../native/scrollTop';
import { AppText } from '../ui/AppText';
import { Button } from '../ui/Button';
import { notice } from '../ui/confirm';
import { ui } from '../ui/tokens';
import { AppWebView, OWN_PAGE_MEDIA, type AppWebViewRef } from './AppWebView';
import { useReleaseWebFocus } from '../native/webFocus';
import { useKeyboardOverlap } from './useKeyboardOverlap';

export type WebPaneHandle = {
  canGoBack: () => boolean;
  /** 한 화면 뒤로. */
  goBack: () => void;
  /** 열린 웹 시트를 닫는다 — 지금 앱의 뒤로 단추처럼 Esc 를 보낸다(native-shell-bridge.tsx). */
  closeSheet: () => void;
  /** 이 주소로 간다. 이미 그 화면이면 맨 위로 올린다. `retapId` = 하단 탭을 다시 눌렀을 때 그 탭. */
  open: (href: string, retapId?: string) => void;
  scrollToTop: () => void;
  /** 웹 세션을 닫는다(쿠키 지우기) — 웹의 로그아웃 주소를 화면 안에서 부른다. */
  signOut: () => void;
};

type Props = {
  origin: string;
  version: string;
  href: string;
  visible: boolean;
  /** 앱 메뉴 · 시트가 열려 있다 — 그동안 올라온 자판에는 웹 화면을 줄이지 않는다. */
  covered?: boolean;
  /** 앱이 레일 · 사이드바를 그리는 중 — 웹이 머리줄의 메뉴 단추들을 숨긴다. */
  rail?: boolean;
  /** 앱 탭 바가 이 웹 화면의 아래를 덮는 높이(px). 탭 바가 없으면(레일 · 사이드바 · 자판) null. */
  tabBar?: number | null;
  /** 칸을 위로 올리는 높이(px) — 상태 줄 자리까지 웹이 그린다(`core/layout.ts` 의 `webTopLift`). */
  lift?: number;
  t: Copy;
  onEvent: (event: HandoffEvent) => void;
  /** `search` 는 `?` 를 포함한 쿼리(없으면 빈 글자). */
  onPath?: (path: string, search: string) => void;
  onMessage?: (message: StaffWebMessage) => void;
  /** 새 문서가 시작됐다 — 앞 문서가 알린 잠깐 숨김은 더 이상 맞지 않는다. */
  onDocument?: () => void;
  /** 보여 줄 것이 생겼다(첫 문서가 그려짐 · 오류 화면) / 처음부터 다시 읽는다. */
  onShown?: (shown: boolean) => void;
};

export const ESCAPE = `(function(){try{window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));}catch(e){}})();true;`;

const GUARD = pageGuardScript();
const PAINTED = pagePaintedScript();
const SETTLED_PROBE = settledProbeScript();

/** 이 값은 앱 프로세스가 새로 시작될 때 한 번 정해진다. */
export const PROMPT_RESET = promptResetScript(String(Date.now()));

export const WebPane = forwardRef<WebPaneHandle, Props>(function WebPane(
  { origin, version, href, visible, covered = false, rail = false, tabBar = null, lift = 0, t, onEvent, onPath, onMessage, onDocument, onShown },
  ref,
) {
  const openOutside = useOpenOutside();
  const web = useRef<AppWebViewRef>(null);
  const root = useRef<React.ComponentRef<typeof View>>(null);
  const keyboard = useKeyboardOverlap(root, visible, covered);
  const canGoBack = useRef(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // 마지막으로 연 우리 화면 — 프로세스가 죽어 새로 읽을 때 그 자리로 돌아간다. QR 토큰은 남기지 않는다 — 토큰만 있던 촬영 주소는 근태 홈으로 다시 열린다.
  const lastUrl = useRef<string | null>(null);
  /** Android — 「읽는 중」으로만 온 주소. 문서가 다 열렸다고 답하거나 「다 열림」이 오면 비운다. */
  const waitingUrl = useRef<string | null>(null);
  /** 이번에 만든 웹 화면에 우리 문서가 한 번이라도 떴다. */
  const landed = useRef(false);
  const lastCrashAt = useRef<number | null>(null);
  const [stale, setStale] = useState(false);
  const [uri, setUri] = useState(() => appUrl(origin, href) ?? `${origin}/mobile`);

  // 회전 · 화면 나누기로 바뀌면 열려 있는 문서에도 바로 달고 뗀다. 새 문서는 아래 injectedJavaScriptBeforeContentLoaded 가 맡는다.
  const marker = navMarkerScript(rail) + tabBarMarkerScript(tabBar);
  useEffect(() => {
    web.current?.injectJavaScript(marker);
  }, [marker]);

  // 숨은 화면은 떼지 않고 그 자리에 둔다. 웹에도 숨었다고 알려 주기 조회 · 실시간 다시 읽기를 쉬게 한다.
  const presence = panePresence(visible);
  // 웹 문서의 `blur()` 는 `paneVisibilityScript` 가 한다.
  useReleaseWebFocus(visible);
  const visibility = paneVisibilityScript(visible);
  useEffect(() => {
    web.current?.injectJavaScript(visibility);
  }, [visibility]);

  useImperativeHandle(
    ref,
    () => ({
      canGoBack: () => canGoBack.current,
      goBack: () => web.current?.goBack(),
      closeSheet: () => web.current?.injectJavaScript(ESCAPE),
      open: (next, retapId) => {
        if (appUrl(origin, next)) web.current?.injectJavaScript(openPageScript(next, retapId));
      },
      scrollToTop: () => web.current?.injectJavaScript(scrollTopScript()),
      signOut: () => web.current?.injectJavaScript(SIGN_OUT),
    }),
    [origin],
  );

  // 문서를 새로 읽거나 불러오지 못하면 웹 시트도 사라진다 — 앱 틀이 어두운 채 갇히지 않게 닫힘으로 되돌린다.
  const modalClosed = useCallback(() => {
    onMessage?.({ v: 1, type: 'modal', open: false });
    onDocument?.();
  }, [onDocument, onMessage]);

  /** 앱에서 아직 못 여는 창 · 파일 안내. 숨은 화면이 뒤늦게 보낸 것은 띄우지 않는다. */
  const notInApp = () => {
    if (visible) notice(t.notInAppTitle, t.notInAppBody, t.ok);
  };

  /** 웹 화면을 새로 만든다(마지막 자리에서). */
  const restart = useCallback(() => {
    canGoBack.current = false;
    landed.current = false;
    modalClosed();
    onShown?.(false);
    if (lastUrl.current) setUri(lastUrl.current);
    setFailed(false);
    setStale(false);
    setAttempt((n) => n + 1);
  }, [modalClosed, onShown]);

  // 숨은 동안 프로세스가 죽었던 화면은 다시 볼 때 새로 읽는다.
  useEffect(() => {
    if (visible && stale) restart();
  }, [restart, stale, visible]);

  const fail = () => {
    setFailed(true);
    onShown?.(true);
  };

  const crashed = () => {
    const now = Date.now();
    const next = paneAfterCrash({ visible, lastCrashAt: lastCrashAt.current, now });
    lastCrashAt.current = now;
    if (next === 'reload') restart();
    else {
      modalClosed();
      if (next === 'failed') fail();
      else setStale(true);
    }
  };

  const seen = useCallback(
    (url: string) => {
      waitingUrl.current = null;
      // 뒤로 가기로 되살아난 문서는 떠날 때의 표시를 그대로 갖고 있다 — 지금 값을 다시 단다(같은 값이면 아무 일도 없다).
      web.current?.injectJavaScript(marker + visibility);
      const nav = classifyNavigation(url, origin);
      if (nav.kind === 'app') {
        lastUrl.current = withoutQrToken(url);
        onPath?.(nav.path, nav.search);
      }
      // 웹 안에서 주소만 바꿔 PC 화면으로 간 경우 — 이 자리의 첫 화면으로 되돌린다.
      if (nav.kind === 'desktop') web.current?.injectJavaScript(`location.replace(${JSON.stringify(withoutQrToken(href))});true;`);
      // 로그아웃 주소 자체는 지나가는 길이다 — 그 뒤의 로그인 주소에서 판단한다.
      if (nav.kind === 'login' && nav.signOut) return;
      if (nav.kind === 'app' || nav.kind === 'login') onEvent({ type: 'loaded', url });
    },
    [href, marker, onEvent, onPath, origin, visibility],
  );

  return (
    <View
      ref={root}
      {...presence}
      style={[styles.root, presence.style, lift > 0 && { top: -lift }, keyboard > 0 && { paddingBottom: keyboard }]}>
      {failed ? (
        <View style={[styles.failed, { marginTop: lift }]}>
          <AppText accessibilityRole="header" style={styles.failedTitle}>
            {t.networkTitle}
          </AppText>
          <AppText style={styles.failedBody}>{t.networkBody}</AppText>
          <Button
            label={t.retry}
            onPress={restart}
          />
        </View>
      ) : stale ? null : (
        <AppWebView
          key={attempt}
          ref={web}
          origin={origin}
          source={{ uri }}
          applicationNameForUserAgent={userAgentTag(version)}
          style={styles.web}
          // 밀어서 뒤로는 웹 셸의 엔진이 화면 끝까지 맡는다(기존 앱과 같다). iOS 손짓까지 켜면 끝에서 밀 때 둘이 겹친다.
          allowsBackForwardNavigationGestures={false}
          hideKeyboardAccessoryView
          automaticallyAdjustContentInsets={false}
          contentInsetAdjustmentBehavior="never"
          // iOS 전용 — Android 는 이 이름을 숫자로만 받아 글자를 주면 앱이 죽는다.
          decelerationRate={Platform.OS === 'ios' ? 'normal' : undefined}
          domStorageEnabled
          {...OWN_PAGE_MEDIA}
          geolocationEnabled
          injectedJavaScriptBeforeContentLoaded={GUARD + PAINTED + PROMPT_RESET + marker + visibility}
          injectedJavaScript={GUARD + PAINTED + marker + visibility}
          javaScriptEnabled
          // 새 창은 지금 화면을 덮지 않게 따로 받는다(아래 onOpenWindow). 빈 창은 GUARD 가 먼저 막는다.
          setSupportMultipleWindows
          onOpenWindow={(event) => {
            const url = event.nativeEvent.targetUrl;
            const nav = classifyNavigation(url, origin);
            if (nav.kind === 'app') web.current?.injectJavaScript(`location.assign(${JSON.stringify(url)});true;`);
            else if (nav.kind === 'external') openOutside(nav.url, 'web');
            else if (nav.kind === 'desktop') openOutside(url, 'device');
            else if (nav.kind === 'file' || nav.kind === 'internal') notInApp();
          }}
          onFileDownload={notInApp}
          sharedCookiesEnabled
          webviewDebuggingEnabled={__DEV__}
          onShouldStartLoadWithRequest={(request) => {
            if (request.isTopFrame === false) return true;
            const nav = classifyNavigation(request.url, origin);
            // 첫 주소를 서버가 앱에서 못 여는 곳으로 넘겼다 — 자리 표시가 끝없이 남지 않게 실패로 끝낸다.
            if (blockedFirst(nav.kind, landed.current)) fail();
            switch (nav.kind) {
              case 'app':
              case 'internal':
                return true;
              case 'login':
                // 로그아웃 주소는 열려야 쿠키가 지워진다. 로그인 화면은 앱이 그린다 — 열지 않고 앱에 알린다.
                if (nav.signOut) return true;
                onEvent({ type: 'loaded', url: request.url });
                return false;
              case 'external':
                openOutside(nav.url, 'web');
                return false;
              case 'desktop':
                // PC 화면은 기기 브라우저로 — 거기에 해 둔 로그인을 쓰고, 직원 앱 위에 겹치지 않는다.
                openOutside(request.url, 'device');
                return false;
              case 'file':
                notInApp();
                return false;
              default:
                return false;
            }
          }}
          onNavigationStateChange={(state) => {
            canGoBack.current = state.canGoBack;
            if (!state.loading) return seen(state.url);
            if (Platform.OS !== 'android') return;
            // 폼을 보낸 뒤 서버가 바깥으로 넘긴 주소는 위 물음을 거치지 않는다 — Android 테두리가 되돌리고, 여기서 앱 안 브라우저로 연다.
            const nav = classifyNavigation(state.url, origin);
            if (nav.kind === 'external') return openOutside(nav.url, 'web');
            waitingUrl.current = state.url;
            web.current?.injectJavaScript(SETTLED_PROBE);
          }}
          onLoadStart={quietWebViews}
          onLoadEnd={(event) => {
            if ('code' in event.nativeEvent) return;
            if (isOwnOrigin(event.nativeEvent.url, origin)) landed.current = true;
            seen(event.nativeEvent.url);
          }}
          onHttpError={(event) =>
            onEvent({ type: 'http-error', url: event.nativeEvent.url, status: event.nativeEvent.statusCode })
          }
          onError={(event) => {
            modalClosed();
            fail();
            onEvent({ type: 'load-error', url: event.nativeEvent.url });
          }}
          onContentProcessDidTerminate={crashed}
          onRenderProcessGone={crashed}
          onMessage={(event) => {
            if (!isOwnOrigin(event.nativeEvent.url, origin)) return;
            const settled = settledUrl(event.nativeEvent.data, waitingUrl.current);
            if (settled) return seen(settled);
            const guard = parsePageGuardMessage(event.nativeEvent.data);
            if (guard === 'document') landed.current = true;
            if (guard === 'painted') return onShown?.(true);
            if (guard) return guard === 'document' ? modalClosed() : notInApp();
            const message = parseStaffWebMessage(event.nativeEvent.data);
            if (message && message.type !== 'captcha' && message.type !== 'captcha-error') onMessage?.(message);
          }}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  root: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: ui.background },
  web: { flex: 1, backgroundColor: ui.background },
  failed: { flex: 1, justifyContent: 'center', padding: 24, gap: 12, maxWidth: 448, width: '100%', alignSelf: 'center' },
  failedTitle: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: ui.ink },
  failedBody: { fontSize: 15, lineHeight: 23, color: ui.muted, marginBottom: 8 },
});
