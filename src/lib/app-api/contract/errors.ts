// 앱 API(`/api/app/v1`) 오류 약속 — 서버와 앱이 같이 읽는다. 이 폴더는 타입과 작은 순수 함수만 둔다:
// 서버 모듈 · 경로 별칭(`@/`) · 바깥 패키지를 가져오지 않는다(앱 번들이 이 폴더만 읽는다, docs/planning/23a §5).

/** 오류 키 → HTTP 상태. 문구는 앱 사전(ko · ja · en)이 갖는다 — 서버는 키만 준다. */
export const APP_API_ERROR_STATUS = {
  /** 요청 모양이 틀림. */
  invalid_request: 400,
  /** 토큰 없음 · 만료 · 위조 — 앱은 한 번 갱신해 보고 안 되면 로그인 화면으로. */
  unauthorized: 401,
  /** 이메일 · 비밀번호가 맞지 않음. Google 로그인에서는 id 토큰이 거절됨(위조 · 만료 · nonce 가 다름) — Google 로그인을 다시 한다. */
  invalid: 401,
  email_not_confirmed: 403,
  captcha_required: 403,
  captcha_failed: 403,
  /** 계정 잠금 — 비밀번호 재설정 메일로만 풀린다. */
  locked: 403,
  /** 계정 정지. 비밀번호 로그인은 비밀번호가 맞은 뒤에만, Google 로그인은 늘 이 키로 알린다. */
  disabled: 403,
  /** 소속 정지 · 탈퇴. */
  suspended: 403,
  removed: 403,
  /** 회사 소속이 없는 운영자 — 앱에 화면이 없다(PC 안내). */
  operator_only: 403,
  /** 로그인은 됐지만 가입(프로필 · 회사)이 안 끝남 — 앱 안의 웹 가입 화면으로. */
  needs_profile: 403,
  needs_membership: 403,
  /** 권한 없음 · 내 회사가 아님. */
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  ip_limited: 429,
  rate_limited: 429,
  failed: 500,
  /** 잠깐 뒤 다시 — 확인(잠금 표 · 인증 서버)을 못 해 닫힌 쪽으로 거절했다. */
  unavailable: 503,
} as const;

export type AppApiErrorKey = keyof typeof APP_API_ERROR_STATUS;

export type AppApiError = {
  ok: false;
  errorKey: AppApiErrorKey;
  /** `ip_limited` · `rate_limited` 일 때 남은 초. */
  retryAfterSeconds?: number;
};

export function isAppApiErrorKey(value: unknown): value is AppApiErrorKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(APP_API_ERROR_STATUS, value);
}
