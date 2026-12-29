// 웹 화면 로그인 넘기기(설계 §4-4) — 보이지 않는 웹 화면이 **첫 요청에만** 전용 헤더를 싣고 `/auth/app-session` 을 연다.
// 200 이 확인되면(쿠키가 심기면) 단계가 넘어가고 이 화면은 사라진다. 헤더 값은 이 컴포넌트 밖으로 나가지 않는다.
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { APP_WEB_SESSION_HEADER } from '../core/contract';
import { HANDOFF_PATH } from '../core/urls';
import { userAgentTag } from '../core/version';
import { useSession } from '../session/SessionProvider';
import { AppWebView } from './AppWebView';

export function HandoffView() {
  const { config, version, prepareHandoff, webEvent, handoffAttempt } = useSession();
  const [header, setHeader] = useState<{ attempt: number; value: string } | null>(null);
  const origin = config?.origin ?? '';
  const url = `${origin}${HANDOFF_PATH}`;

  useEffect(() => {
    let alive = true;
    void prepareHandoff().then((ticket) => {
      if (!alive) return;
      if (ticket.kind === 'ok') setHeader({ attempt: handoffAttempt, value: ticket.header });
      else if (ticket.kind === 'rejected') webEvent({ type: 'http-error', url, status: 401 });
      else webEvent({ type: 'load-error', url });
    });
    return () => {
      alive = false;
    };
  }, [handoffAttempt, prepareHandoff, url, webEvent]);

  if (!origin || !header || header.attempt !== handoffAttempt) return null;

  return (
    <View style={styles.hidden} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <AppWebView
        key={header.attempt}
        origin={origin}
        source={{ uri: url, headers: { [APP_WEB_SESSION_HEADER]: header.value } }}
        applicationNameForUserAgent={userAgentTag(version)}
        sharedCookiesEnabled
        setSupportMultipleWindows={false}
        javaScriptEnabled={false}
        // 이 화면은 넘기기 주소 하나만 연다 — 다른 곳으로는 가지 않는다(헤더가 다른 주소에 실리지 않게).
        onShouldStartLoadWithRequest={(request) => request.isTopFrame === false || request.url === url}
        onHttpError={(event) => webEvent({ type: 'http-error', url: event.nativeEvent.url, status: event.nativeEvent.statusCode })}
        onError={() => webEvent({ type: 'load-error', url })}
        onLoadEnd={(event) => {
          if ('code' in event.nativeEvent) return;
          webEvent({ type: 'loaded', url: event.nativeEvent.url });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, left: -10, top: -10 },
});
