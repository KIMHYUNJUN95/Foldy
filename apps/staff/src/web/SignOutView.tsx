// 로그아웃 때 살아 있는 웹 화면이 하나도 없으면 잠깐 띄우는 보이지 않는 화면 — 우리 문서를 하나 열어 그 안에서 웹의 로그아웃 폼을
// 보낸다(까닭: core/signOut.ts. 쿠키는 앱의 웹 화면끼리 같이 쓴다). 로그인 주소로 넘어가거나 실패하면 `onDone`. 늦어도 `SIGN_OUT_WAIT_MS` 에 넘어간다.
import { StyleSheet, View } from 'react-native';

import { STAFF_APP_COMPANION_PATH } from '../core/contract';
import { SIGN_OUT_ON_LOAD } from '../core/signOut';
import { classifyNavigation } from '../core/urls';
import { userAgentTag } from '../core/version';
import { AppWebView } from './AppWebView';

export function SignOutView({ origin, version, onDone }: { origin: string; version: string; onDone: () => void }) {
  return (
    <View style={styles.hidden} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <AppWebView
        origin={origin}
        source={{ uri: `${origin}${STAFF_APP_COMPANION_PATH}` }}
        applicationNameForUserAgent={userAgentTag(version)}
        sharedCookiesEnabled
        setSupportMultipleWindows={false}
        injectedJavaScriptBeforeContentLoaded={SIGN_OUT_ON_LOAD}
        onShouldStartLoadWithRequest={(request) => {
          if (request.isTopFrame === false) return true;
          const nav = classifyNavigation(request.url, origin);
          if (nav.kind === 'app' || nav.kind === 'internal' || (nav.kind === 'login' && nav.signOut)) return true;
          onDone();
          return false;
        }}
        // 문서가 점검 중(503) 등이어도 우리 문서면 폼은 나간다 — 로그아웃 주소의 답만 끝으로 본다.
        onHttpError={(event) => {
          if (classifyNavigation(event.nativeEvent.url, origin).kind === 'login') onDone();
        }}
        onError={onDone}
        onLoadEnd={(event) => {
          if (!('code' in event.nativeEvent) && classifyNavigation(event.nativeEvent.url, origin).kind === 'login') onDone();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 1, height: 1, opacity: 0, left: -10, top: -10 },
});
