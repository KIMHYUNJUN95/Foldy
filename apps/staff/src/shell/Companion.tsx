// 네이티브 홈과 함께 사는 투명한 웹 화면 — 배지 · 이름/카드 안내 · 직원 통화 · 웹 로그인 끝맺음을 맡는다. 규칙은 core/companion.ts.
// 늘 맨 앞 자리에 투명하게 놓여 있고 순서는 바꾸지 않는다(바꾸면 네이티브 뷰를 떼었다 붙여 웹 화면이 다시 열린다) — 보임과 터치만 켜고 끈다.
import { useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type Ref } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';

import { companionStep, createCompanionKeeper, type CompanionPlace, type LossCause } from '../core/companion';
import { STAFF_APP_COMPANION_PATH, parseStaffWebMessage, type StaffWebMessage } from '../core/contract';
import type { HandoffEvent, HandoffStage } from '../core/handoff';
import { pageGuardScript, parsePageGuardMessage, settledProbeScript, settledUrl } from '../core/pageGuard';
import { WEB_BLUR, paneVisibilityScript } from '../core/paneVisibility';
import { SIGN_OUT } from '../core/signOut';
import { appUrl, classifyNavigation, isOwnOrigin } from '../core/urls';
import { yuraOpenScript, yuraShowScript } from '../core/yura';
import { userAgentTag } from '../core/version';
import type { HomeStore } from '../home/store';
import { useOpenOutside } from '../native/openOutside';
import { quietWebViews } from '../native/scrollTop';
import { useReleaseWebFocus } from '../native/webFocus';
import { AppWebView, OWN_PAGE_MEDIA, type AppWebViewRef } from '../web/AppWebView';
import { HandoffView } from '../web/HandoffView';
import { useKeyboardOverlap } from '../web/useKeyboardOverlap';
import { ESCAPE, PROMPT_RESET } from '../web/WebPane';
import { Dim } from './Dim';

export type CompanionHandle = {
  /** 열린 안내 시트를 닫는다(Esc). 통화 화면은 Esc 를 받지 않는다 — 통화는 화면의 단추로만 끝난다. */
  closeSheet: () => void;
  signOut: () => void;
  /** 유라 창을 연다 — 웹과 같은 창이 이 화면에서 열리고, 열리면 화면이 앞으로 나온다. */
  openYura: (spot: { moved: boolean; left: boolean }) => void;
  /** 오늘 숨긴 유라를 다시 보이게 한다. */
  showYura: () => void;
  /** 끊겨서 다시 띄우기를 기다리는 중이면 지금 바로 다시 띄운다(유라를 눌렀다). 떠 있거나 여는 중이면 그대로 둔다. */
  reattach: () => void;
};
type PaneHandle = Omit<CompanionHandle, 'reattach'>;

type PaneProps = {
  origin: string;
  version: string;
  insets: EdgeInsets;
  /** 웹 문서가 스스로를 보이는 것으로 아는가 — 웹 탭을 보는 동안은 그 탭이 같은 일을 하므로 쉰다. */
  awake: boolean;
  /** 안내 시트 · 통화가 열려 앞에 나와 있다. */
  raised: boolean;
  onEvent: (event: HandoffEvent) => void;
  onMessage: (message: StaffWebMessage) => void;
  onOpenHref: (href: string) => void;
  /** 서버가 이 사람을 다른 곳으로 보냈다 — `/me` 를 다시 읽을 일이다. */
  onAstray: () => void;
  /** 웹 문서가 내려갔다(끊김 · 다시 만들기) · 새로 읽히기 시작했다 — 다음 유라 신호가 올 때까지 유라 창을 열 수 없다. */
  onDown: () => void;
};

type Props = PaneProps & {
  ref: Ref<CompanionHandle>;
  webStage: HandoffStage;
  /** 로그아웃 · 회사 바꾸는 중 — 다시 띄우지 않는다. */
  held: boolean;
  /** 값이 바뀌지 않는 함수여야 한다(세션이 준 것). */
  retryHandoff: () => void;
  /** 홈 자료 — 읽기가 되면 연결이 돌아온 것이라 쉬던 동반 화면을 깨운다. */
  home: HomeStore | null;
};

export function Companion({ ref, webStage, held, retryHandoff, home, ...pane }: Props) {
  const paneRef = useRef<PaneHandle>(null);
  const [keeper] = useState(() =>
    createCompanionKeeper({
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      mayRetry: () => AppState.currentState === 'active',
      retryHandoff,
    }),
  );
  const run = useSyncExternalStore(keeper.subscribe, keeper.getState);

  useEffect(() => keeper.stage(webStage), [keeper, webStage]);
  const { awake } = pane;
  useEffect(() => {
    if (awake) keeper.wake();
  }, [awake, keeper]);
  useEffect(() => {
    if (!home) return;
    let last = home.getState().data;
    return home.subscribe(() => {
      const { data } = home.getState();
      if (data && data !== last) keeper.online();
      last = data;
    });
  }, [home, keeper]);
  useEffect(() => {
    keeper.hold(held);
  }, [held, keeper]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') keeper.wake();
    });
    return () => {
      subscription.remove();
      keeper.stop();
    };
  }, [keeper]);

  // 웹 화면이 없을 때(끊김 · 로그인 넘기는 중)도 셸이 부를 수 있게 바깥에서 받는다.
  useImperativeHandle(
    ref,
    () => ({
      closeSheet: () => paneRef.current?.closeSheet(),
      signOut: () => paneRef.current?.signOut(),
      openYura: (spot) => paneRef.current?.openYura(spot),
      showYura: () => paneRef.current?.showYura(),
      reattach: () => keeper.wake(),
    }),
    [keeper],
  );

  if (webStage === 'checking') return <HandoffView />;
  if ((webStage !== 'moving' && webStage !== 'entered') || run.state !== 'on') return null;
  return <CompanionPane key={run.key} ref={paneRef} {...pane} onUp={keeper.up} onLost={keeper.failed} />;
}

const GUARD = pageGuardScript();
const SETTLED_PROBE = settledProbeScript();
const URI_PATH = STAFF_APP_COMPANION_PATH;

function CompanionPane({
  ref,
  origin,
  version,
  insets,
  awake,
  raised,
  onEvent,
  onMessage,
  onOpenHref,
  onAstray,
  onDown,
  onUp,
  onLost,
}: PaneProps & { ref: Ref<PaneHandle>; onUp: () => void; onLost: (cause: LossCause) => void }) {
  const openOutside = useOpenOutside();
  const web = useRef<AppWebViewRef>(null);
  const root = useRef<React.ComponentRef<typeof View>>(null);
  const keyboard = useKeyboardOverlap(root, raised);
  const place = useRef<CompanionPlace>('opening');
  const waitingUrl = useRef<string | null>(null);

  const visibility = paneVisibilityScript(awake);
  useEffect(() => {
    web.current?.injectJavaScript(visibility);
  }, [visibility]);

  // 시트가 닫혀 물러나도 네이티브 홈을 보는 동안은 깨어 있어 위 스크립트가 바뀌지 않는다 — 초점은 여기서 놓는다.
  useReleaseWebFocus(raised, useCallback(() => web.current?.injectJavaScript(WEB_BLUR), []));

  useImperativeHandle(
    ref,
    () => ({
      closeSheet: () => web.current?.injectJavaScript(ESCAPE),
      signOut: () => web.current?.injectJavaScript(SIGN_OUT),
      openYura: (spot) => web.current?.injectJavaScript(yuraOpenScript(spot)),
      showYura: () => web.current?.injectJavaScript(yuraShowScript()),
    }),
    [],
  );

  const closed = useCallback(() => onMessage({ v: 1, type: 'modal', open: false }), [onMessage]);
  // 사라질 때(다시 만들기 · 연결 끊김 · 홈이 웹으로 바뀜) 열린 시트도 사라진다 — 투명한 화면이 앱을 막지 않게.
  const closedRef = useRef(closed);
  const downRef = useRef(onDown);
  useEffect(() => {
    closedRef.current = closed;
    downRef.current = onDown;
  }, [closed, onDown]);
  useEffect(
    () => () => {
      closedRef.current();
      downRef.current();
    },
    [],
  );

  const seen = (url: string) => {
    waitingUrl.current = null;
    web.current?.injectJavaScript(visibility);
    const nav = classifyNavigation(url, origin);
    if (nav.kind === 'login' && nav.signOut) return;
    if (nav.kind === 'app' || nav.kind === 'login') onEvent({ type: 'loaded', url });
    if (nav.kind !== 'app') return;
    const step = companionStep(nav.path, place.current);
    if (step === 'home') {
      place.current = 'home';
      onUp();
    } else if (step === 'astray') {
      onAstray();
      onLost('crash');
    } else if (step === 'leave') {
      place.current = 'returning';
      closed();
      web.current?.injectJavaScript(`location.replace(${JSON.stringify(URI_PATH)});true;`);
      onOpenHref(nav.path + nav.search);
    }
  };

  // Android 웹 화면은 안전 영역(env)을 못 받는 판이 있다 — 상태 줄 · 아래 막대만큼 안쪽에 두고 그 띠는 앱이 어둡게 한다(웹 화면 자리와 같은 규칙).
  const pad = Platform.OS === 'android' ? { top: insets.top, bottom: insets.bottom } : { top: 0, bottom: 0 };

  return (
    <View
      ref={root}
      collapsable={false}
      pointerEvents={raised ? 'auto' : 'none'}
      accessibilityElementsHidden={!raised}
      accessibilityViewIsModal={raised}
      importantForAccessibility={raised ? 'yes' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, { opacity: raised ? 1 : 0, paddingTop: pad.top, paddingBottom: Math.max(pad.bottom, keyboard) }]}
    >
      <AppWebView
        ref={web}
        origin={origin}
        source={{ uri: appUrl(origin, URI_PATH) ?? `${origin}${URI_PATH}` }}
        applicationNameForUserAgent={userAgentTag(version)}
        style={styles.web}
        containerStyle={styles.web}
        renderError={() => <View />}
        {...OWN_PAGE_MEDIA}
        hideKeyboardAccessoryView
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        bounces={false}
        overScrollMode="never"
        domStorageEnabled
        javaScriptEnabled
        injectedJavaScriptBeforeContentLoaded={GUARD + PROMPT_RESET + visibility}
        injectedJavaScript={GUARD + visibility}
        setSupportMultipleWindows={false}
        sharedCookiesEnabled
        webviewDebuggingEnabled={__DEV__}
        onShouldStartLoadWithRequest={(request) => {
          if (request.isTopFrame === false) return true;
          const nav = classifyNavigation(request.url, origin);
          if (nav.kind === 'app' || nav.kind === 'internal' || (nav.kind === 'login' && nav.signOut)) return true;
          // 로그인 화면은 앱이 그린다 — 열지 않고 앱에 알린다.
          if (nav.kind === 'login') onEvent({ type: 'loaded', url: request.url });
          else if (nav.kind === 'external') openOutside(nav.url, 'web');
          else if (nav.kind === 'desktop') openOutside(request.url, 'device');
          return false;
        }}
        onNavigationStateChange={(state) => {
          if (!state.loading) return seen(state.url);
          // Android 는 주소만 바뀐 이동을 「읽는 중」으로만 알릴 때가 있다(WebPane 과 같은 처리).
          if (Platform.OS !== 'android') return;
          // 폼을 보낸 뒤 바깥으로 넘어간 주소도 WebPane 과 같다.
          const nav = classifyNavigation(state.url, origin);
          if (nav.kind === 'external') return openOutside(nav.url, 'web');
          waitingUrl.current = state.url;
          web.current?.injectJavaScript(SETTLED_PROBE);
        }}
        onLoadStart={quietWebViews}
        onLoadEnd={(event) => {
          if (!('code' in event.nativeEvent)) seen(event.nativeEvent.url);
        }}
        onHttpError={(event) => {
          onEvent({ type: 'http-error', url: event.nativeEvent.url, status: event.nativeEvent.statusCode });
          onLost(event.nativeEvent.statusCode >= 500 ? 'offline' : 'crash');
        }}
        onError={(event) => {
          onEvent({ type: 'load-error', url: event.nativeEvent.url });
          onLost('offline');
        }}
        onContentProcessDidTerminate={() => onLost('crash')}
        onRenderProcessGone={() => onLost('crash')}
        onMessage={(event) => {
          if (!isOwnOrigin(event.nativeEvent.url, origin)) return;
          const raw = event.nativeEvent.data;
          const settled = settledUrl(raw, waitingUrl.current);
          if (settled) return seen(settled);
          const guard = parsePageGuardMessage(raw);
          if (guard === 'document') {
            // 문서를 새로 읽는다 — 열린 시트도, 유라 창을 열 준비도 사라졌다.
            onDown();
            return closed();
          }
          if (guard) return;
          const message = parseStaffWebMessage(raw);
          if (message) onMessage(message);
        }}
      />
      {pad.top > 0 ? (
        <View style={[styles.strip, { top: 0, height: pad.top }]} pointerEvents="none">
          <Dim on={raised} />
        </View>
      ) : null}
      {pad.bottom > 0 && keyboard <= pad.bottom ? (
        <View style={[styles.strip, { bottom: 0, height: pad.bottom }]} pointerEvents="none">
          <Dim on={raised} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  web: { flex: 1, backgroundColor: 'transparent' },
  strip: { position: 'absolute', left: 0, right: 0 },
});
