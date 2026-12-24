// Google 로그인 — 순수 로직. 네이티브 Google 화면은 `port` 뒤에 있고(native/googleSignIn.ts), 여기서는
// nonce 만들기 · 겹침 막기 · 결과 가르기만 한다. 설계: docs/planning/23a-rn-r2-design.md §4-2.
//
// nonce: 누를 때마다 새 난수(32바이트) → URL-safe 글자(원본). Google 에는 원본의 SHA-256 16진수를 주고,
// 서버에는 **원본**을 보낸다 — 인증 서버가 다시 해시해 id 토큰 안의 값과 맞춰 본다. 다른 사람이 가로챈 id 토큰을
// 다시 쓰지 못하게 하는 장치라 원본은 서버에 보내는 것 말고는 어디에도 남기지 않는다(저장 · 로그 없음).
//
// 이 파일은 app.config.ts 도 읽는다(뒤집은 iOS 클라이언트 id) — 실행 시점에 다른 파일을 가져오지 않는다.
import type { LoginMessage } from './login';

export type GoogleConfig = {
  /** 웹 클라이언트 id — id 토큰의 받는 쪽(aud). 인증 서버에 등록된 값과 같아야 한다. */
  webClientId: string;
  /** iOS 클라이언트 id · 그것을 뒤집은 URL scheme. Android 에서는 쓰지 않는다. */
  iosClientId: string | null;
  iosUrlScheme: string | null;
};

export type RawGoogleConfig = { webClientId?: string; iosClientId?: string };

const CLIENT_ID_RE = /^([0-9]+-[a-z0-9]+)\.apps\.googleusercontent\.com$/;

function clientId(value: string | undefined): { id: string; reversed: string } | null {
  const id = (value ?? '').trim();
  const match = CLIENT_ID_RE.exec(id);
  return match ? { id, reversed: `com.googleusercontent.apps.${match[1]}` } : null;
}

/** iOS 클라이언트 id → Info.plist 에 넣을 URL scheme. 모양이 다르면 null. */
export function googleIosUrlScheme(iosClientId: string | undefined): string | null {
  return clientId(iosClientId)?.reversed ?? null;
}

/**
 * 빌드 설정에서 Google 클라이언트 id 읽기. 없거나 모양이 다르면 null — 화면은 Google 단추를 그리지 않는다.
 * iOS 는 두 값 모두, Android 는 웹 클라이언트 id 만 있으면 된다(Android 클라이언트는 Google Cloud 에 등록만 한다).
 */
export function readGoogleConfig(raw: RawGoogleConfig, platform: 'ios' | 'android'): GoogleConfig | null {
  const web = clientId(raw.webClientId);
  if (!web) return null;
  const ios = clientId(raw.iosClientId);
  if (platform === 'ios' && !ios) return null;
  return { webClientId: web.id, iosClientId: ios?.id ?? null, iosUrlScheme: ios?.reversed ?? null };
}

/** 네이티브 Google 화면의 결과. 오류의 원문은 여기까지 올라오지 않는다(계정 · 클라이언트 id 가 섞일 수 있다). */
export type GoogleNativeResult =
  | { kind: 'token'; idToken: string }
  | { kind: 'cancelled' }
  /** Google Play 서비스가 없거나 낡았다(Android). */
  | { kind: 'unavailable' }
  | { kind: 'failed' };

export type GooglePort = {
  /** `hashedNonce` 를 넣어 Google 계정 고르기를 띄운다. 저장된 옛 토큰을 돌려주면 안 된다. */
  signIn: (hashedNonce: string) => Promise<GoogleNativeResult>;
  /** 기기에 남은 Google 로그인 상태를 지운다. */
  signOut: () => Promise<void>;
};

export type GoogleAsk =
  | { kind: 'token'; idToken: string; nonce: string }
  /** 사람이 닫았거나 이미 진행 중이다 — 화면은 아무 안내도 하지 않는다. */
  | { kind: 'cancelled' }
  | { kind: 'message'; message: LoginMessage };

export type GoogleSignIn = {
  ask: () => Promise<GoogleAsk>;
  /** 기다리던 요청을 버린다 — 그 요청은 바로 `cancelled` 로 끝나고, 늦게 온 토큰은 쓰지 않는다. */
  abandon: () => void;
  forget: () => Promise<void>;
};

export type GoogleLimits = {
  /**
   * 계정 창을 띄운 뒤 답을 기다리는 가장 긴 시간. 사람이 계정을 고르고 2단계 인증까지 마칠 만큼 넉넉하게 —
   * 네이티브 쪽이 끝내 답하지 않아도(창이 사라졌는데 결과가 안 옴) 이 뒤에는 단추가 풀린다.
   */
  askMs: number;
  /** 기기의 Google 상태를 지우는 중이면 계정 창을 띄우기 전에 기다리는 시간. 넘기면 그냥 이어 간다. */
  forgetWaitMs: number;
};

export type GoogleDeps = {
  port: GooglePort;
  /** 암호학적으로 안전한 난수. */
  randomBytes: (count: number) => Uint8Array;
  /** SHA-256 → 소문자 16진수. */
  sha256Hex: (text: string) => Promise<string>;
  /** 시험에서만 줄인다. */
  limits?: GoogleLimits;
};

const LIMITS: GoogleLimits = { askMs: 5 * 60_000, forgetWaitMs: 3_000 };

const NONCE_BYTES = 32;
/** 서버 계약(`GOOGLE_ID_TOKEN_MAX_LENGTH`)과 같은 한도 — 넘으면 보내지 않는다. */
const ID_TOKEN_MAX = 4096;
const HEX_RE = /^[0-9a-f]{64}$/;
const URL_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** 패딩 없는 base64url. 32바이트 → 43자. */
function urlSafe(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += URL_SAFE[a >> 2] + URL_SAFE[((a & 3) << 4) | (b >> 4)];
    if (i + 1 < bytes.length) out += URL_SAFE[((b & 15) << 2) | (c >> 6)];
    if (i + 2 < bytes.length) out += URL_SAFE[c & 63];
  }
  return out;
}

const FAILED: GoogleAsk = { kind: 'message', message: { key: 'google_failed' } };

/**
 * Android 는 서명(SHA-1) · 패키지 이름이 Google Cloud 의 Android 클라이언트와 맞지 않아도 「취소」로 돌아올 수 있다 —
 * 라이브러리(Credential Manager)가 사람이 닫은 것과 구분할 단서를 주지 않는다(`GoogleSignInController.kt` `getGoogleCredential`:
 * 오류 글이 설정 오류처럼 보일 때만 `DEVELOPER_ERROR` 로 던지고, 나머지는 `cancelled`). 추측해서 오류로 바꾸지 않는다:
 * 화면은 조용히 돌아오고, 개발 빌드에서만 확인할 곳을 알린다. 토큰 · 이메일은 넣지 않는다.
 */
export function googleCancelHint(platform: string, dev: boolean): string | null {
  if (!dev || platform !== 'android') return null;
  return 'Google 로그인이 취소로 돌아왔어요. 직접 닫지 않았는데 계정을 고른 뒤 조용히 돌아온다면 Android 클라이언트의 패키지 이름 · SHA-1 이 이 빌드의 서명과 맞는지 확인하세요(apps/staff/README.md 「Google 로그인 문제 해결」).';
}

export function createGoogleSignIn(deps: GoogleDeps): GoogleSignIn {
  const limits = deps.limits ?? LIMITS;
  /**
   * 지금 기다리는 요청을 끝내는 함수. 네이티브 쪽 nonce 는 설정 한 곳에 들어간다 — 두 요청이 겹치면 뒤의 것이 앞의 것을
   * 덮으므로 한 번에 하나만. 시간 넘김 · 버리기로 끝난 요청은 여기서 빠지고, 그 뒤에 온 네이티브 답은 갈 곳이 없다.
   */
  let settle: ((result: GoogleAsk) => void) | null = null;
  /** 지우는 중 — 계정 창과 겹치지 않게 한다(지우기가 방금 고른 계정의 상태를 건드리지 않도록). */
  let forgetting: Promise<void> | null = null;
  /** 쓰지 않기로 한 로그인이 네이티브에서는 성공했다 — Android 는 그 토큰을 기기에 둔다. 계정 창이 없을 때 지운다. */
  let leftover = false;

  async function run(live: () => boolean): Promise<GoogleAsk> {
    try {
      if (forgetting) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([forgetting, new Promise<void>((resolve) => (timer = setTimeout(resolve, limits.forgetWaitMs)))]);
        clearTimeout(timer);
      }
      const bytes = deps.randomBytes(NONCE_BYTES);
      // 난수가 모자라거나 전부 0 이면(고장 난 난수) 쓰지 않는다.
      if (!(bytes instanceof Uint8Array) || bytes.length < NONCE_BYTES || bytes.every((byte) => byte === 0)) return FAILED;
      const nonce = urlSafe(bytes);
      const hashed = await deps.sha256Hex(nonce);
      if (!HEX_RE.test(hashed)) return FAILED;
      // 준비하는 사이 버려졌다(비밀번호 로그인을 시작함) — 뒤늦게 계정 창을 띄우지 않는다.
      if (!live()) return { kind: 'cancelled' };
      const result = await deps.port.signIn(hashed);
      switch (result.kind) {
        case 'token':
          if (live() && result.idToken && result.idToken.length <= ID_TOKEN_MAX) return { kind: 'token', idToken: result.idToken, nonce };
          leftover = true;
          return FAILED;
        case 'cancelled':
          return { kind: 'cancelled' };
        case 'unavailable':
          return { kind: 'message', message: { key: 'google_unavailable' } };
        default:
          return FAILED;
      }
    } catch {
      return FAILED;
    }
  }

  function ask(): Promise<GoogleAsk> {
    if (settle) return Promise.resolve({ kind: 'cancelled' });
    return new Promise<GoogleAsk>((resolve) => {
      const finish = (result: GoogleAsk) => {
        // 이미 시간 넘김 · 버리기로 끝난 요청의 늦은 답 — 버린다(토큰도 여기서 사라진다).
        if (settle !== finish) return;
        settle = null;
        clearTimeout(timer);
        resolve(result);
        sweep();
      };
      const timer = setTimeout(() => finish(FAILED), limits.askMs);
      settle = finish;
      void run(() => settle === finish).then((result) => {
        finish(result);
        sweep();
      });
    });
  }

  function sweep(): void {
    if (!leftover || settle) return;
    leftover = false;
    void forget();
  }

  function abandon(): void {
    settle?.({ kind: 'cancelled' });
  }

  function forget(): Promise<void> {
    const mine: Promise<void> = Promise.resolve()
      .then(() => deps.port.signOut())
      // 지우지 못해도 로그인 · 로그아웃은 이어진다. 다음 로그인은 어차피 계정 고르기를 새로 띄운다.
      .catch(() => undefined)
      .finally(() => {
        if (forgetting === mine) forgetting = null;
      });
    forgetting = mine;
    return mine;
  }

  return { ask, abandon, forget };
}
