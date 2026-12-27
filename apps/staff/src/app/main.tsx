// 로그인한 뒤의 화면 — 상태에 따라 틀 · 온보딩 · 막힘 · 점검 · 연결 끊김 · 업데이트 안내 중 하나를 그린다.
import { Redirect } from 'expo-router';
import { Platform } from 'react-native';

import { readStoreUrl } from '../core/config';
import { isBelowMinimum } from '../core/version';
import { blockCopy } from '../i18n/messages';
import { useOpenOutside } from '../native/openOutside';
import { useSession } from '../session/SessionProvider';
import { Onboarding } from '../shell/Onboarding';
import { Shell } from '../shell/Shell';
import { Button } from '../ui/Button';
import { LoadingScreen, StateScreen } from '../ui/StateScreen';

// 스토어 주소는 빌드 설정으로만 받는다(코드에 박지 않는다). 없거나 https 가 아니면 안내만 보인다.
const STORE_URL = readStoreUrl(process.env.EXPO_PUBLIC_FOLDY_STORE_URL);

export default function Main() {
  const { phase, t, version, reload, logout } = useSession();
  const openOutside = useOpenOutside();

  switch (phase.kind) {
    case 'booting':
    case 'loading':
      return <LoadingScreen label={t.loading} />;
    case 'signed-out':
      return <Redirect href="/login" />;
    case 'config-error':
      return <StateScreen title={t.configTitle} body={t.configBody} note={__DEV__ ? phase.issues.join(' · ') : undefined} />;
    case 'storage-error':
      return (
        <StateScreen title={t.storageTitle} body={t.storageBody}>
          <Button label={t.retry} onPress={() => void reload()} />
          <Button kind="quiet" label={t.signInAgain} onPress={() => void logout()} />
        </StateScreen>
      );
    case 'onboarding':
      return <Onboarding />;
    case 'blocked': {
      const copy = blockCopy(t, phase.reason);
      return (
        <StateScreen eyebrow={copy.eyebrow} title={copy.title} body={copy.body} note={copy.note}>
          <Button kind="quiet" label={t.logout} onPress={() => void logout()} />
        </StateScreen>
      );
    }
    case 'maintenance':
      return (
        <StateScreen title={t.pauseTitle} body={t.pauseBody}>
          <Button label={t.retry} onPress={() => void reload()} />
        </StateScreen>
      );
    case 'unreachable':
      return (
        <StateScreen title={t.networkTitle} body={t.networkBody}>
          <Button label={t.retry} onPress={() => void reload()} />
          <Button kind="quiet" label={t.logout} onPress={() => void logout()} />
        </StateScreen>
      );
    case 'ready': {
      const minimum = phase.me.minimumClientVersion?.[Platform.OS === 'ios' ? 'ios' : 'android'];
      if (isBelowMinimum(version, minimum)) {
        return (
          <StateScreen title={t.updateTitle} body={t.updateBody}>
            {STORE_URL ? (
              <Button label={t.updateAction} onPress={() => openOutside(STORE_URL, 'device')} />
            ) : null}
          </StateScreen>
        );
      }
      return <Shell me={phase.me} />;
    }
  }
}
