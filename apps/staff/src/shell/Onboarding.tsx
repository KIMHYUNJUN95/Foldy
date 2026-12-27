// 프로필 · 회사 참여가 남은 사람 — 웹의 온보딩 화면을 앱 안에서 이어 한다. 끝나서 `/mobile` 로 넘어가면 `/me` 를 다시 읽는다.
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSession } from '../session/SessionProvider';
import { markPageShown } from '../splash/signals';
import { Button } from '../ui/Button';
import { LoadingScreen, StateScreen } from '../ui/StateScreen';
import { ui } from '../ui/tokens';
import { HandoffView } from '../web/HandoffView';
import { WebPane } from '../web/WebPane';

export function Onboarding() {
  const { config, version, t, epoch, webStage, webEvent, retryHandoff, reload } = useSession();
  const insets = useSafeAreaInsets();

  if (webStage === 'unreachable') {
    return (
      <StateScreen title={t.networkTitle} body={t.networkBody}>
        <Button label={t.retry} onPress={retryHandoff} />
      </StateScreen>
    );
  }
  if (webStage !== 'moving' && webStage !== 'entered') {
    return (
      <>
        <LoadingScreen label={t.loading} />
        <HandoffView />
      </>
    );
  }
  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.stage}>
        <WebPane
          key={epoch}
          origin={config?.origin ?? ''}
          version={version}
          href="/onboarding"
          visible
          t={t}
          onEvent={(event) => {
            markPageShown(epoch);
            webEvent(event);
          }}
          onPath={(path) => {
            if (path === '/mobile' || path.startsWith('/mobile/')) void reload();
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  stage: { flex: 1 },
});
