// 보안 문자 화면 — 웹의 `/auth/app-captcha` 하나만 띄운다. 통과 신호(토큰)는 그 주소에서 온 것만 받는다.
// 토큰은 로그인 요청에 한 번 쓰고 버린다(저장 · 기록하지 않는다).
import { useRef, useState } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { STAFF_APP_CAPTCHA_PATH, parseStaffWebMessage } from '../core/contract';
import { userAgentTag } from '../core/version';
import { captchaSignalAllowed, classifyNavigation, isOwnPath, withQuery } from '../core/urls';
import type { Copy, Locale } from '../i18n/copy';
import { useScrollTopLayer } from '../shell/scrollTopLayers';
import { AppText } from '../ui/AppText';
import { Button } from '../ui/Button';
import { ui } from '../ui/tokens';
import { AppWebView } from '../web/AppWebView';

type Props = {
  open: boolean;
  origin: string;
  version: string;
  locale: Locale;
  t: Copy;
  onToken: (token: string) => void;
  onCancel: () => void;
};

export function CaptchaModal({ open, origin, version, locale, t, onToken, onCancel }: Props) {
  // 뒤의 로그인 화면이 멈춘다 — 이 안에서는 웹뷰가 스스로 받는다.
  useScrollTopLayer(open);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const done = useRef(false);
  /** 지금 열려 있는 맨 위 문서 — 신호가 보안 문자 화면에서 왔는지 이 값으로 본다(Android 신호에는 경로가 없다). */
  const page = useRef<string | null>(null);
  const uri = withQuery(`${origin}${STAFF_APP_CAPTCHA_PATH}`, { lang: locale });

  return (
    <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel} onShow={() => {
        done.current = false;
        setFailed(false);
      }}>
      <SafeAreaView style={styles.root}>
        <View style={styles.head}>
          <AppText accessibilityRole="header" style={styles.title}>
            {t.captchaPrompt}
          </AppText>
        </View>
        <View style={styles.body}>
          {failed ? (
            <View style={styles.failed}>
              <AppText style={styles.failedText}>{t.captchaUnavailable}</AppText>
              <Button
                label={t.retry}
                onPress={() => {
                  setFailed(false);
                  setAttempt((n) => n + 1);
                }}
              />
            </View>
          ) : open ? (
            <AppWebView
              key={attempt}
              origin={origin}
              source={{ uri }}
              applicationNameForUserAgent={userAgentTag(version)}
              style={styles.web}
              incognito={false}
              setSupportMultipleWindows={false}
              onShouldStartLoadWithRequest={(request) => {
                if (request.isTopFrame === false) return true;
                const nav = classifyNavigation(request.url, origin);
                return nav.kind === 'internal' || isOwnPath(request.url, origin, STAFF_APP_CAPTCHA_PATH);
              }}
              onLoadStart={(event) => {
                page.current = event.nativeEvent.url;
              }}
              onNavigationStateChange={(state) => {
                page.current = state.url;
              }}
              onMessage={(event) => {
                if (!captchaSignalAllowed(event.nativeEvent.url, page.current, origin)) return;
                const message = parseStaffWebMessage(event.nativeEvent.data);
                // 첫 토큰만 쓴다. 토큰을 받은 뒤의 신호(다시 온 토큰 · 만료 오류)는 버린다.
                if (done.current) return;
                if (message?.type === 'captcha') {
                  done.current = true;
                  onToken(message.token);
                } else if (message?.type === 'captcha-error') setFailed(true);
              }}
              onError={() => setFailed(true)}
              onHttpError={() => setFailed(true)}
            />
          ) : null}
        </View>
        <View style={styles.foot}>
          <Button kind="quiet" label={t.back} onPress={onCancel} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  head: { paddingHorizontal: 24, paddingTop: 20, paddingBottom: 8 },
  title: { fontSize: 17, lineHeight: 24, fontWeight: '700', color: ui.ink },
  body: { flex: 1 },
  web: { flex: 1, backgroundColor: ui.background },
  failed: { flex: 1, justifyContent: 'center', padding: 24, gap: 16 },
  failedText: { fontSize: 15, lineHeight: 23, color: ui.muted },
  foot: { paddingHorizontal: 24, paddingBottom: 16, paddingTop: 8 },
});
