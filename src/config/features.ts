// 회사별 기능 스위치(D11 · entitlements 첫 조각) — 순수 등록부 · 판정. 클라이언트에서도 import 해도 된다(DB · 서버 코드 없음).
//
// 설계: docs/engineering/17-multi-tenant-foundation.md 「회사별 기능 스위치」 · docs/product/50-pms-productization.md §4-7.
//
//   * 저장: `organization_features(organization_id, feature_key, enabled)` — 마이그레이션 202612070006.
//   * **행이 없으면 아래 등록부의 기본값.** 지금 네 기능은 모두 기본 꺼짐 — 새 회사는 처음부터 안 보인다.
//     마이그레이션을 적용할 때 이미 있던 회사는 네 기능 모두 켠 행을 받았다(지금 동작 그대로).
//   * `requires` — 그 기능이 켜져 있어도 앞선 기능이 꺼져 있으면 꺼진 것으로 본다(업무일지 = 할 일 위에 얹힌 기능).
//   * 읽기 실패: 이 스위치는 보안 경계가 아니라 이용 권한이다. 표가 아직 없으면(42P01 · PGRST205) 「지금 동작 그대로」,
//     그 밖의 오류는 한 번 더 읽고, 그래도 실패하면 세션은 네 기능 모두 켬(`FEATURES_ON_READ_ERROR`). cron · 받기 API 는
//     「꺼짐」이 확인됐을 때만 닫고, 읽기 오류면 이번 실행을 건너뛴다. 규칙 · 로그는 `src/lib/features.ts`.
//   * 회사 이름 · id 는 여기 적지 않는다(CLAUDE.md 규칙 11) — 회사마다 다른 값은 표의 행이다.

export const FEATURE_KEYS = ["recruit", "tasks", "work_report", "suggestions"] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

export type FeatureDefinition = {
  /** 행이 없는 회사(새 회사)의 값. */
  defaultEnabled: boolean;
  /** 이 기능이 기대는 기능 — 그쪽이 꺼지면 이 기능도 꺼진 것으로 본다. */
  requires?: readonly FeatureKey[];
};

export const FEATURE_REGISTRY: Readonly<Record<FeatureKey, FeatureDefinition>> = {
  // 채용 지원서(/admin/recruit · 지원서 받기 API · Firestore 동기화 cron). docs/product/30-recruit-workflow.md
  recruit: { defaultEnabled: false },
  // 할 일 · 프로젝트 · PC Todoist 콘솔(/admin/tasks = 반복 업무) · 할 일 알림 cron. docs/product/18 · 23 · 28 · 12
  tasks: { defaultEnabled: false },
  // 업무일지(할 일에서 만드는 일지 · Slack 보내기 · 예약 보내기 cron). 할 일이 꺼지면 같이 꺼진다.
  work_report: { defaultEnabled: false, requires: ["tasks"] },
  // 제안함(/mobile/suggestions). docs/product/22-staff-suggestions-workflow.md
  suggestions: { defaultEnabled: false },
};

export function isFeatureKey(value: unknown): value is FeatureKey {
  return typeof value === "string" && (FEATURE_KEYS as readonly string[]).includes(value);
}

export type FeatureRow = { feature_key: string; enabled: boolean | null };

/** `requires` 를 적용한 최종 목록(등록부 순서). */
function applyRequires(on: ReadonlySet<FeatureKey>): FeatureKey[] {
  return FEATURE_KEYS.filter(
    (key) => on.has(key) && (FEATURE_REGISTRY[key].requires ?? []).every((dep) => on.has(dep)),
  );
}

/**
 * 한 회사의 행 → 켜진 기능 목록. 행이 없는 키는 등록부 기본값, 모르는 키는 무시한다.
 * `enabled` 가 null 이면 꺼짐으로 본다(열려 있는 쪽으로 읽지 않는다).
 */
export function resolveEnabledFeatures(rows: readonly FeatureRow[]): FeatureKey[] {
  const explicit = new Map<FeatureKey, boolean>();
  for (const row of rows) {
    if (isFeatureKey(row.feature_key)) explicit.set(row.feature_key, row.enabled === true);
  }
  const on = new Set<FeatureKey>(
    FEATURE_KEYS.filter((key) => explicit.get(key) ?? FEATURE_REGISTRY[key].defaultEnabled),
  );
  return applyRequires(on);
}

/** 등록부 기본값만 — 새 회사 · 회사 없는 세션 · 닫힌 쪽 실패. */
export const DEFAULT_ENABLED_FEATURES: readonly FeatureKey[] = resolveEnabledFeatures([]);

/** 표가 아직 없을 때(마이그레이션 전) — 지금 동작 그대로. */
export const LEGACY_ENABLED_FEATURES: readonly FeatureKey[] = [...FEATURE_KEYS];

/** 표 없음(마이그레이션 전) 오류 코드인가 — Postgres 42P01 · PostgREST 스키마 캐시 PGRST205. */
export function isMissingFeatureTableError(code: string | null | undefined): boolean {
  return code === "42P01" || code === "PGRST205";
}

/** 세션이 읽기 오류(한 번 더 읽어도 실패)일 때 쓸 목록 — 네 기능 모두 켬(이용 권한 · 잠깐의 오류로 기능을 숨기지 않는다). */
export const FEATURES_ON_READ_ERROR: readonly FeatureKey[] = LEGACY_ENABLED_FEATURES;

/**
 * 세션(서버가 계산해 실어 보낸 목록)에 그 기능이 켜져 있는가. 서버 문 · 클라이언트 메뉴가 같은 함수를 쓴다.
 * 목록이 없는 세션(옛 시험 · 플랫폼)은 등록부 기본값으로 본다 — 확인된 것만 연다.
 */
export function sessionHasFeature(
  session: { enabledFeatures?: readonly FeatureKey[] } | null | undefined,
  key: FeatureKey,
): boolean {
  const list = session?.enabledFeatures ?? DEFAULT_ENABLED_FEATURES;
  return list.includes(key);
}

/** 기능별 알림 출처(`notifications.source_type`) — 꺼진 기능의 옛 알림은 목록 · 안 읽은 수에서 뺀다(행은 그대로 둔다). */
const FEATURE_NOTIFICATION_SOURCE_TYPES: Readonly<Partial<Record<FeatureKey, readonly string[]>>> = {
  tasks: ["task", "project"],
  suggestions: ["staff_suggestion"],
};

/** 이 세션에서 숨길 알림 출처 목록(꺼진 기능의 것). 빈 목록이면 거르지 않는다. */
export function hiddenNotificationSourceTypes(
  session: { enabledFeatures?: readonly FeatureKey[] } | null | undefined,
): string[] {
  return FEATURE_KEYS.flatMap((key) =>
    sessionHasFeature(session, key) ? [] : [...(FEATURE_NOTIFICATION_SOURCE_TYPES[key] ?? [])],
  );
}
