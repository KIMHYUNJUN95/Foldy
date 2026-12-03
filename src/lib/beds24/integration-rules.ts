/**
 * Beds24 회사별 연결(0-C-1) — 순수 규칙 · 상수. 서버 · 클라이언트 어디서 읽어도 된다(비밀값 · 서버 코드 없음).
 * 설계: docs/engineering/17-appendix/17b-0C.md 「0-C-1 구현(202612020012)」 · docs/engineering/01-beds24-integration.md.
 */

export const BEDS24_INTEGRATION_PURPOSES = ["reservations", "guest_messages"] as const;
export type Beds24IntegrationPurpose = (typeof BEDS24_INTEGRATION_PURPOSES)[number];

export function isBeds24IntegrationPurpose(value: unknown): value is Beds24IntegrationPurpose {
  return typeof value === "string" && (BEDS24_INTEGRATION_PURPOSES as readonly string[]).includes(value);
}

/** 회사 비밀 이름(organization_secret_refs.purpose) — 값은 Vault 에만. */
export const BEDS24_SECRET_PURPOSES = {
  reservations: "beds24.reservations.refresh_token",
  guest_messages: "beds24.guest_messages.refresh_token",
  webhook: "beds24.webhook_secret",
} as const;

/** beds24_credit_usage.credential_key check(202612020012)와 글자까지 같게 — SQL 테스트가 대조한다. */
export const BEDS24_CREDENTIAL_KEY_PATTERN =
  /^integration:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function beds24IntegrationCredentialKey(integrationId: string): string {
  return `integration:${integrationId}`;
}

/** Beds24 기기 이름 — 회사 · 사람 이름을 Beds24 에 보내지 않는다. 연결 id 앞 8자만. */
export function beds24DeviceName(integrationId: string): string {
  return `foldy-${integrationId.replace(/-/g, "").slice(0, 8).toLowerCase()}`;
}

/**
 * 용도마다 필요한 범위. 근거: apiV2.yaml 각 엔드포인트의 security scope.
 *   예약용 — 예약 읽기 · 쓰기(수기 예약), 손님 개인 · 금액 정보, 요금 · 재고 읽기 · 쓰기, 숙소, 계정(전체 숙소 수).
 *   손님 메시지 — 메시지 읽기 · 보내기(bookings 범위), 손님 이름, 숙소.
 * 「all:X」 = read:X + write:X 로 본다 — **가정 — 시험 계정 확인 대기**(17b-0C 「확인 대기」 목록).
 * 모르는 모양(콜론 없음 · `*` · `read:*` · `all` · 숫자 등)은 아무 범위도 채우지 않는다 → missing_scopes 로 닫힌 쪽 실패.
 */
export const BEDS24_REQUIRED_SCOPES: Record<Beds24IntegrationPurpose, readonly string[]> = {
  reservations: [
    "read:bookings",
    "write:bookings",
    "read:bookings-personal",
    "read:bookings-financial",
    "read:inventory",
    "write:inventory",
    "read:properties",
    "read:accounts",
  ],
  guest_messages: ["read:bookings", "write:bookings", "read:bookings-personal", "read:properties"],
};

function scopeSatisfied(required: string, granted: ReadonlySet<string>): boolean {
  if (granted.has(required)) return true;
  const colon = required.indexOf(":");
  if (colon < 0) return false;
  const level = required.slice(0, colon);
  const area = required.slice(colon + 1);
  return (level === "read" || level === "write") && granted.has(`all:${area}`);
}

/** 빠진 범위(필요 목록 순서). write 는 read 를 채우지 않는다. */
export function findMissingBeds24Scopes(purpose: Beds24IntegrationPurpose, granted: readonly string[]): string[] {
  const set = new Set(granted.map((s) => s.trim().toLowerCase()));
  return BEDS24_REQUIRED_SCOPES[purpose].filter((s) => !scopeSatisfied(s, set));
}

/**
 * 손님 메시지 연결 더하기 막음 스위치 — 정확히 "1" 일 때만 열림(기본 막힘).
 * **임시 — 시험 계정 확인 뒤 지움, 조직 설정으로 옮기지 않음**(17b-0C · 07-environment-setup).
 */
export function isBeds24GuestMessagesConnectEnabled(value: string | undefined | null): boolean {
  return (value ?? "").trim() === "1";
}

export const BEDS24_DEFAULT_API_BASE_URL = "https://api.beds24.com/v2";

/** 기존 Beds24 클라이언트와 같은 규칙: env 값이 있으면 그것, 끝 `/` 는 뗀다. */
export function beds24ApiBaseUrl(value: string | undefined | null): string {
  return (value?.trim() || BEDS24_DEFAULT_API_BASE_URL).replace(/\/+$/, "");
}

/** 초대 코드 모양 — 비어 있지 않고 512자 이하, 공백 · 줄바꿈 없음(앞뒤 공백은 떼고 본다). */
export const BEDS24_INVITE_CODE_MAX_LENGTH = 512;

export function normalizeBeds24InviteCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim();
  if (!code || code.length > BEDS24_INVITE_CODE_MAX_LENGTH || /\s/.test(code)) return null;
  return code;
}

/** refresh 거절 응답에서 보는 문자열 칸 — 그 밖의 칸 · 원문 전체는 보지 않는다. */
const REFRESH_REJECTION_FIELDS = ["error", "message", "error_description"] as const;
/**
 * 「token」 과 바로 붙은 expired · invalid · revoked 만(사이에 is · has been · refresh 정도). 쉼표 · 다른 낱말이 끼면 아니다.
 * 예: "Invalid refresh token" · "Refresh token expired" · "token has been revoked" · "token is invalid".
 */
const TOKEN_DEAD_PATTERNS: readonly RegExp[] = [
  /\b(?:expired|invalid|revoked)\s+(?:refresh\s+)?token\b/i,
  /\btoken\s+(?:is\s+|has\s+been\s+|was\s+)?(?:expired|invalid|revoked)\b/i,
];

/**
 * refresh(GET /authentication/token) 거절 본문이 「refresh token 이 죽었다」는 뜻이 **분명한지**(2026-12-02 재검토 2번).
 * **실제 응답 확인 대기**(17b-0C) — JSON 으로 읽히면 error · message · error_description 문자열 칸만 본다.
 * JSON 이 아니거나 판단이 안 되면 false → 부르는 쪽은 상태를 바꾸지 않는다(연결을 멈추는 것보다 계속 시도가 안전).
 */
export function isBeds24RefreshTokenDeadResponse(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const body = parsed as Record<string, unknown>;
  return REFRESH_REJECTION_FIELDS.some((field) => {
    const value = body[field];
    return typeof value === "string" && TOKEN_DEAD_PATTERNS.some((pattern) => pattern.test(value));
  });
}

/**
 * Beds24 호출 하나의 시간 제한 — 기존 Beds24 클라이언트(calendar-client)에는 공용 기본값이 없어(호출마다 timeoutMs) 10초로 둔다.
 * 넘으면 일시 오류(refresh: 상태 그대로 · timeout 코드만).
 */
export const BEDS24_INTEGRATION_TIMEOUT_MS = 10_000;

/** 숙소 목록 쪽 상한(쪽당 수십~100개 — 20쪽이면 충분). 넘으면 거기까지 센다. */
export const BEDS24_MAX_PROPERTY_PAGES = 20;

/**
 * 다시 연결 잠금 TTL(PMS 0-C-2b-2 수정) — 최악의 실행보다 길어야 한다: 초대 교환 · 확인(2~3번) + 숙소 20쪽 + 옛 · 새 토큰 폐기,
 * 모두 시간 제한까지 걸린 경우. 잠금이 먼저 풀리면 두 번째 다시 연결이 끼어든다.
 */
export const BEDS24_RECONNECT_LOCK_TTL_MS = (BEDS24_MAX_PROPERTY_PAGES + 6) * BEDS24_INTEGRATION_TIMEOUT_MS;

/** refresh 잠금 TTL(프로세스 사이, 수정 F) — 토큰 요청 하나 + Vault 읽기 · 쓰기. 죽은 프로세스가 들고 있어도 이만큼 뒤 풀린다. */
export const BEDS24_REFRESH_LOCK_TTL_MS = 3 * BEDS24_INTEGRATION_TIMEOUT_MS;
