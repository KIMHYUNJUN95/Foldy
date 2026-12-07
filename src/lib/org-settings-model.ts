// 회사별 설정(organization_settings) — 순수 판정만(DB · env 읽기 없음). 서버 읽기는 src/lib/org-settings.ts.
// 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-A ③ ④ ⑤」 · docs/engineering/04-data-model.md.

export type OrgSettings = {
  guestAiMonthlyCapMicroUsd: number | null;
  translationMonthlyCharCap: number | null;
  recruitIngestEnabled: boolean;
  guestMessagesSendEnabled: boolean;
  beds24WebhookCaptureMessages: boolean;
  checkinKioskRequireMrz: boolean;
  aiBusinessDescription: string | null;
};

export type OrgSettingsRow = {
  guest_ai_monthly_cap_micro_usd: number | null;
  translation_monthly_char_cap: number | null;
  recruit_ingest_enabled: boolean;
  guest_messages_send_enabled: boolean;
  beds24_webhook_capture_messages: boolean;
  checkin_kiosk_require_mrz: boolean;
  ai_business_description: string | null;
};

/** 행이 없을 때 = 새 회사 기본값(칸 기본과 같다): 발송 꺼짐 · 원문 기록 꺼짐 · MRZ 필수. */
export const NEW_ORG_SETTINGS: OrgSettings = Object.freeze({
  guestAiMonthlyCapMicroUsd: null,
  translationMonthlyCharCap: null,
  recruitIngestEnabled: false,
  guestMessagesSendEnabled: false,
  beds24WebhookCaptureMessages: false,
  checkinKioskRequireMrz: true,
  aiBusinessDescription: null,
});

/**
 * 표가 아직 없을 때(마이그레이션 202612020007 전 — 오류 코드 42P01 · PGRST205)만 = 「env 를 따른다」 — 지금 동작 그대로.
 * 코드가 마이그레이션보다 먼저 나가도 운영 회사의 발송 · 원문 기록이 멈추지 않게.
 * 그 밖의 읽기 오류(권한 · 연결 · 시간 초과 …)는 닫힌 쪽 = NEW_ORG_SETTINGS(2026-12-02 검토 M1).
 */
export const ENV_FOLLOW_ORG_SETTINGS: OrgSettings = Object.freeze({
  ...NEW_ORG_SETTINGS,
  guestMessagesSendEnabled: true,
  beds24WebhookCaptureMessages: true,
  checkinKioskRequireMrz: false,
});

/** 「표가 없다」 오류인가 — Postgres 42P01(undefined_table) · PostgREST PGRST205(스키마 캐시에 표 없음). */
export function isMissingSettingsTableError(code: string | null | undefined): boolean {
  return code === "42P01" || code === "PGRST205";
}

/** 읽기 오류 → 쓸 설정: 표가 없을 때만 env 따르기, 나머지는 새 회사 기본값(닫힘). */
export function orgSettingsOnReadError(code: string | null | undefined): OrgSettings {
  return isMissingSettingsTableError(code) ? ENV_FOLLOW_ORG_SETTINGS : NEW_ORG_SETTINGS;
}

export function orgSettingsFromRow(row: OrgSettingsRow | null | undefined): OrgSettings {
  if (!row) return NEW_ORG_SETTINGS;
  return {
    guestAiMonthlyCapMicroUsd: row.guest_ai_monthly_cap_micro_usd,
    translationMonthlyCharCap: row.translation_monthly_char_cap,
    recruitIngestEnabled: row.recruit_ingest_enabled,
    guestMessagesSendEnabled: row.guest_messages_send_enabled,
    beds24WebhookCaptureMessages: row.beds24_webhook_capture_messages,
    checkinKioskRequireMrz: row.checkin_kiosk_require_mrz,
    aiBusinessDescription: row.ai_business_description,
  };
}

/** env 는 플랫폼 비상 스위치 — `=1` 일 때만 켜짐. 실제 발송 = env AND 회사 칸. */
export function envAllowsSend(envValue: string | undefined, orgEnabled: boolean): boolean {
  return envValue?.trim() === "1" && orgEnabled;
}

/** 실제 웹훅 메시지 원문 기록 = env(`=1`) AND 회사 칸. */
export function envAllowsCapture(envValue: string | undefined, orgEnabled: boolean): boolean {
  return envValue?.trim() === "1" && orgEnabled;
}

/** 「DB 함수가 없다」 오류인가 — PostgREST PGRST202(스키마 캐시에 함수 없음) · Postgres 42883(undefined_function). */
export function isMissingRpcFunctionError(code: string | null | undefined): boolean {
  return code === "PGRST202" || code === "42883";
}

// ── AI 한도 두 겹 ──────────────────────────────────────────────────────────────
export type GuestAiCaps = { orgCapMicroUsd: number; platformCapMicroUsd: number };

/** 회사 한도 = (회사 칸 ?? 플랫폼 기본) 을 0 ~ 플랫폼 한도 사이로. */
export function resolveGuestAiCaps(orgCap: number | null, platformCap: number): GuestAiCaps {
  const platform = Math.max(0, platformCap);
  const org = orgCap == null ? platform : Math.min(Math.max(0, orgCap), platform);
  return { orgCapMicroUsd: org, platformCapMicroUsd: platform };
}

export function guestAiCapAllows(input: {
  orgSpent: number;
  platformSpent: number;
  reserve: number;
  caps: GuestAiCaps;
}): boolean {
  const { orgSpent, platformSpent, reserve, caps } = input;
  return orgSpent + reserve <= caps.orgCapMicroUsd && platformSpent + reserve <= caps.platformCapMicroUsd;
}

// ── 번역 한도 두 겹 ────────────────────────────────────────────────────────────
/** DeepL 무료 50만 자에 대한 안전 여유 — 모든 회사가 키 하나를 같이 쓴다. */
export const PLATFORM_TRANSLATION_MONTHLY_CHARS = 450_000;
/**
 * 칸이 비었을 때(새 회사 · 행 없음) 회사 몫(2026-12-07) — 한 회사가 공용 한도를 다 써서 다른 회사 번역을 멈추지 못하게.
 * 이미 있던 회사는 202612070005 가 450,000 을 적어 예전 그대로다.
 */
export const DEFAULT_ORG_TRANSLATION_MONTHLY_CHARS = 100_000;

export type TranslationCaps = { orgCap: number; platformCap: number };

export function resolveTranslationCaps(orgCap: number | null): TranslationCaps {
  const platform = PLATFORM_TRANSLATION_MONTHLY_CHARS;
  const org = Math.min(Math.max(0, orgCap ?? DEFAULT_ORG_TRANSLATION_MONTHLY_CHARS), platform);
  return { orgCap: org, platformCap: platform };
}

export type TranslationLimit = "organization" | "platform";

type TranslationBudgetInput = { globalUsed: number; orgUsed: number; add: number; caps: TranslationCaps };

/** 막은 한도 — 공용 바닥이 먼저(그 회사가 어쩔 수 없는 한도라서), 아니면 회사 한도. 통과면 null. */
export function translationBudgetBlockedBy(input: TranslationBudgetInput): TranslationLimit | null {
  const { globalUsed, orgUsed, add, caps } = input;
  if (globalUsed + add > caps.platformCap) return "platform";
  if (orgUsed + add > caps.orgCap) return "organization";
  return null;
}

export function translationBudgetAllows(input: TranslationBudgetInput): boolean {
  return translationBudgetBlockedBy(input) === null;
}

// ── 채용 지원서 대상 회사 · 프로젝트 ──────────────────────────────────────────────
export type RecruitTarget = { organizationId: string; projectId: string };

export type RecruitTargetPick =
  | { ok: true; target: RecruitTarget }
  | {
      ok: false;
      reason: "none_enabled" | "multiple_enabled" | "no_project" | "env_org_mismatch" | "env_project_mismatch";
    };

/**
 * 채용 지원서를 받을 회사 · Firestore 프로젝트(2026-12-03 채용 점검 — 회사 묶기).
 *
 * * 켜진 회사(recruit_ingest_enabled)가 **정확히 하나**여야 한다. 없으면 멈춤(예전 env · 유일 회사 대체 없음),
 *   둘 이상이면 멈춤(남의 회사로 새지 않게).
 * * 그 회사의 프로젝트 id(recruit_firestore_project_id)가 있어야 한다.
 * * env `RECRUIT_ORGANIZATION_ID` · `RECRUIT_FIRESTORE_PROJECT_ID` 는 있으면 **같아야** 한다(다르면 멈춤) —
 *   env 의 서비스 계정 · API 키가 다른 회사 프로젝트를 가리키는데 이 회사로 넣는 일을 막는다.
 */
export function pickRecruitTarget(input: {
  enabled: { organizationId: string; projectId: string | null }[];
  envOrgId: string | null | undefined;
  envProjectId: string | null | undefined;
}): RecruitTargetPick {
  const byOrg = new Map(input.enabled.map((row) => [row.organizationId, row]));
  if (byOrg.size === 0) return { ok: false, reason: "none_enabled" };
  if (byOrg.size > 1) return { ok: false, reason: "multiple_enabled" };
  const [row] = [...byOrg.values()];
  const projectId = row.projectId?.trim();
  if (!projectId) return { ok: false, reason: "no_project" };
  const envOrg = input.envOrgId?.trim();
  if (envOrg && envOrg !== row.organizationId) return { ok: false, reason: "env_org_mismatch" };
  const envProject = input.envProjectId?.trim();
  if (envProject && envProject !== projectId) return { ok: false, reason: "env_project_mismatch" };
  return { ok: true, target: { organizationId: row.organizationId, projectId } };
}

/** 콘솔 「사이트」 단추 주소 — https 만, 아니면 null(= 연결 안 됨). */
export function safeRecruitSiteUrl(raw: string | null | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}
