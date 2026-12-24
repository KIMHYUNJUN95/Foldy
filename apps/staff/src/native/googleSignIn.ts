// Google 계정 고르기 — 네이티브 라이브러리(react-native-nitro-google-signin)를 감싼 얇은 층.
// 순서 · nonce · 겹침 막기는 core/google.ts 에 있다. 여기서는 부르고 결과를 네 갈래로만 돌려준다.
//
// 지킬 것
// - 누를 때마다 `configure` 를 다시 부른다. 라이브러리의 nonce 는 설정 한 곳에 들어 있어(두 플랫폼 모두)
//   그대로 두면 앞의 nonce 로 토큰을 받는다.
// - `signIn()`(조용한 로그인)은 쓰지 않는다. iOS 에서 저장된 사용자의 옛 토큰(옛 nonce)을 돌려준다.
//   항상 `presentExplicitSignIn()` — 계정 고르기를 띄워 새 토큰을 받는다.
// - 오류의 글 · 사용자 정보는 밖으로 내보내지 않고 로그에도 쓰지 않는다.
// - 라이브러리는 처음 쓸 때 불러온다. 불러오는 순간 네이티브 모듈을 찾으므로, 모듈이 없는 빌드에서
//   앱이 켜지다 죽지 않게 한다(그때는 `failed`).
import { Platform } from 'react-native';

import { googleCancelHint, type GoogleConfig, type GoogleNativeResult, type GooglePort } from '../core/google';

type Library = typeof import('react-native-nitro-google-signin');

function load(): Library | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-nitro-google-signin') as Library;
  } catch {
    return null;
  }
}

export function createGooglePort(config: GoogleConfig): GooglePort {
  let library: Library | null | undefined;
  const lib = () => (library === undefined ? (library = load()) : library);

  /** 사람이 닫았다 — 다만 Android 는 서명 불일치도 이렇게 온다(구분할 단서가 없다). 개발 빌드에서만 확인할 곳을 알린다. */
  function cancelled(): GoogleNativeResult {
    const hint = googleCancelHint(Platform.OS, __DEV__);
    if (hint) console.warn(hint);
    return { kind: 'cancelled' };
  }

  async function signIn(hashedNonce: string): Promise<GoogleNativeResult> {
    const google = lib();
    if (!google) return { kind: 'failed' };
    const { GoogleOneTapSignIn, isErrorWithCode, statusCodes } = google;
    try {
      if (Platform.OS === 'android') await GoogleOneTapSignIn.checkPlayServices(true);
      GoogleOneTapSignIn.configure({
        webClientId: config.webClientId,
        iosClientId: config.iosClientId,
        nonce: hashedNonce,
      });
      const response = await GoogleOneTapSignIn.presentExplicitSignIn();
      if (response.type === 'success') {
        const idToken = response.data?.idToken;
        return typeof idToken === 'string' && idToken ? { kind: 'token', idToken } : { kind: 'failed' };
      }
      // `noSavedCredentialFound` 는 계정 고르기에서는 나오지 않는다 — 나오면 실패로.
      return response.type === 'cancelled' ? cancelled() : { kind: 'failed' };
    } catch (error) {
      if (isErrorWithCode(error)) {
        if (error.code === statusCodes.SIGN_IN_CANCELLED) return cancelled();
        if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) return { kind: 'unavailable' };
      }
      return { kind: 'failed' };
    }
  }

  async function signOut(): Promise<void> {
    await lib()?.GoogleOneTapSignIn.signOut();
  }

  return { signIn, signOut };
}
